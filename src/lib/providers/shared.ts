import type { Options } from "../contracts";

export interface Grant {
  access: string;
  refresh?: string;
  expires?: number;
  refreshExpires?: number;
  scopes?: string[];
  openId?: string;
}

export interface Destination {
  externalId: string;
  handle: string;
  avatar?: string;
  longUploads?: boolean;
  pageId?: string;
  pageAccess?: string;
}

export interface PostInput {
  objectKey: string;
  bytes: number;
  media: {width: number; height: number; duration: number; mime?: string};
  options: Options;
  deadline?: number | null;
  assertAuthorized?: () => Promise<void>;
}

// Only encrypted, worker-controlled state may be passed back into step.
// Includes upload capabilities. Never expose a checkpoint as public job data.
export type Checkpoint = Record<string, any>;

export interface Outcome {
  status: "processing" | "published" | "awaiting_creator_action";
  checkpoint?: Checkpoint;
  providerId?: string;
  url?: string;
  delay?: number;
}

type Kind = "retry" | "failed" | "reconnect" | "quota" | "ambiguous";

export class ProviderError extends Error {
  constructor(public readonly kind: Kind, message: string, public readonly revoked = false) {
    super(message);
    this.name = "ProviderError";
  }
}

export function fail(kind: Kind, message: string): never {
  throw new ProviderError(kind, message);
}

// A preliminary provider lookup can outlast a short campaign window. Recheck
// before the write, but never block a status probe for an accepted operation.
export async function checkWindow(input: PostInput) {
  await input.assertAuthorized?.();
  if (input.deadline != null && Date.now() >= input.deadline)
    fail("failed", "Campaign deadline passed. No further publishing attempts.");
}

export function processing(checkpoint: Checkpoint, delay = 1, providerId?: string): Outcome {
  return {status: "processing", checkpoint, delay, providerId};
}

export function bearer(access: string) {
  return { Authorization: "Bearer " + access };
}

export function postJSON(access: string, data: object): RequestInit {
  return {
    method: "POST", headers: { ...bearer(access), "Content-Type": "application/json" },
    body: JSON.stringify(data),
  };
}

// Only trust API response locations on the expected service. Never follow a
// redirect with an Authorization header or a body containing a user video.
export function serviceUrl(raw: unknown, hosts: string[]) {
  if (typeof raw === "string" && URL.canParse(raw)) {
    const url = new URL(raw);
    if (url.protocol === "https:" && !url.port && !url.username && !url.password && hosts.includes(url.hostname)) return raw;
  }
  return fail("failed", "Unexpected upload location. Check the provider configuration.");
}

export async function request(url: string, init: RequestInit = {}, commit = false) {
  try {
    return await fetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(60000) });
  } catch {
    return uncertain(commit);
  }
}

function uncertain(commit: boolean): never {
  if (commit) fail("ambiguous", "Publication was not confirmed. Check the account before any further action.");
  fail("retry", "The provider did not respond. Retry after a short delay.");
}

// Never forward provider error bodies or exception messages. Some APIs echo
// secrets, source URLs, or a fragment of submitted content in these fields.
export async function read(response: Response, commit = false, insert = false): Promise<Record<string, any>> {
  let body: Record<string, any> = {};
  try {
    // TikTok returns numeric 64-bit post IDs. Preserve the original digits.
    const raw = await response.text();
    if (raw) body = JSON.parse(raw, (_key: string, value: unknown, context?: {source?:string}) =>
      typeof value === "number" && !Number.isSafeInteger(value) && context?.source && /^\d+$/.test(context.source)
        ? context.source : value);
    if (!body || typeof body !== "object") uncertain(commit);
  } catch {
    if (response.ok) uncertain(commit);
    body = {};
  }
  const code = String(body.error?.errors?.[0]?.reason ?? body.error?.code ?? body.error ?? "");
  if (response.ok && (!code || code === "ok") && !body.errors?.length) return body;

  // A mixed success and error response may have applied a write. A structured
  // rejection without a result can still provide a useful corrective action.
  if (commit && response.ok && (body.id || body.data || body.success)) uncertain(true);
  if (response.status >= 500 || response.status === 408) uncertain(commit);
  if (["quotaExceeded", "dailyLimitExceeded", "dailyLimitExceededUnreg"].includes(code)) {
    if (insert) fail("quota", "YouTube reports that project upload quota is exhausted.");
    fail("retry", "YouTube API quota is exhausted. Wait for the daily reset.");
  }
  if (code === "uploadLimitExceeded") fail("failed", "The channel has reached its own upload limit. Check YouTube Studio.");
  if (response.status === 429 || ["4","17","32","613","rate_limit_exceeded","rateLimitExceeded","userRateLimitExceeded"].includes(code))
    fail("retry", "The provider is rate limiting requests. Please wait.");
  if (code === "invalid_grant" || code === "auth_removed" || (code==="190" && body.error?.error_subcode===458))
    throw new ProviderError("reconnect","Publishing access was withdrawn. Reconnect and review a new post.",true);
  if (response.status === 401 || ["190","102","invalid_token","access_token_invalid","scope_not_authorized","insufficientPermissions"].includes(code))
    fail("reconnect", "Authorization expired or required permissions are missing. Reconnect this account.");
  if (code === "unaudited_client_can_only_post_to_private_accounts")
    fail("failed", "TikTok requires a private test account and Only me visibility before audit.");
  if (code === "url_ownership_unverified")
    fail("failed", "Verify the media domain in the TikTok developer console.");
  if (code === "privacy_level_option_mismatch")
    fail("failed", "Reopen the draft and select a current TikTok visibility setting.");
  if (response.status === 402) fail("failed", "X requires available API credits. Check your developer account.");
  if (["10", "200", "294"].includes(code))
    fail("failed", "Meta denied access. Check Page permissions, app review and publishing authorization.");
  if (response.status === 403) fail("failed", "Posting was denied. Check app approval, account eligibility and duplicate content.");
  if (response.status >= 300 && response.status < 400) uncertain(commit);
  fail("failed", "The provider rejected this request. Check media, publishing permissions and account limits.");
}

export async function api(url: string, init?: RequestInit, commit = false) {
  return read(await request(url, init, commit), commit);
}

export async function chunk(env: Env, input: PostInput, offset: number, length: number) {
  const object = await env.MEDIA.get(input.objectKey, {range: {offset, length}});
  if (!object || object.size !== input.bytes) fail("failed", "Source video is unavailable or has changed.");
  const data = await object.arrayBuffer();
  if (data.byteLength !== length) fail("retry", "Incomplete read from video storage.");
  return data;
}
