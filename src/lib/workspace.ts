import { accountPage, availability, listAccounts } from "./accounts";
import { requireValue } from "./http";
import { storageConfigured } from "./storage";
import { capacityQuery } from "./quota";
import type { Workspace, Account, Draft, Job } from "./contracts";

const pageSize = 40;
function cursor(value: string | null) {
  const [at, id] = value?.split(":") || [];
  return at && id && Number.isSafeInteger(Number(at))
    ? ([Number(at), id] as const)
    : ([Number.MAX_SAFE_INTEGER, ""] as const);
}
function page<T extends { id: string; createdAt: number }>(items: T[]) {
  const last = items[pageSize - 1];
  return {
    rows: items.slice(0, pageSize),
    next: last && items.length > pageSize ? last.createdAt + ":" + last.id : null,
  };
}

type Clips = Pick<Workspace, "drafts" | "before">;
type Results = Pick<Workspace, "jobs" | "jobsBefore" | "usage" | "quota">;
interface DraftRow extends Omit<Draft, "content" | "media" | "summary"> {
  content: string;
  media: string;
  summary?: number;
  pinned?: number;
}

function decodeDraft(row: DraftRow): Draft {
  const { content, media, summary, pinned: _pinned, ...draft } = row;
  return {
    ...draft,
    media: JSON.parse(media),
    content: JSON.parse(content),
    ...(summary && { summary: true }),
  };
}

export async function getDraft(env: Env, ws: string, id: string | null): Promise<Draft> {
  const row = await env.DB.prepare(
    `SELECT id,name,bytes,media,content,revision,created_at AS createdAt FROM drafts
     WHERE workspace_id=? AND status='ready' AND id=?`,
  )
    .bind(ws, id)
    .first<DraftRow>();
  requireValue(row, "Draft not found.", 404);
  return decodeDraft(row);
}

// Only collect IDs in the page window. Add a requested draft outside that
// window without displacing a page row or changing the pagination cursor.
// Project large drafts down to a title in D1, before transferring any JSON.
function clipQuery(env: Env, ws: string, params: URLSearchParams) {
  const requested = params.get("draft") || "";
  return env.DB.prepare(
    `WITH library AS (
       SELECT id FROM drafts WHERE workspace_id=? AND status='ready'
         AND (created_at,id)<(?,?) ORDER BY created_at DESC,id DESC LIMIT ?
     ), wanted AS (
       SELECT id,0 AS pinned FROM library
       UNION ALL SELECT ?,1 WHERE NOT EXISTS (SELECT 1 FROM library WHERE id=?)
     )
     SELECT d.id,d.name,d.bytes,d.media,d.revision,d.created_at AS createdAt,w.pinned,
       d.id<>? AND length(CAST(d.content AS BLOB))>4096 AS summary,
       CASE WHEN d.id<>? AND length(CAST(d.content AS BLOB))>4096
         THEN json_object('title',d.content->>'title') ELSE d.content END AS content
     FROM wanted w JOIN drafts d ON d.id=w.id
     WHERE d.workspace_id=? AND d.status='ready'
     ORDER BY w.pinned,d.created_at DESC,d.id DESC`,
  ).bind(ws, ...cursor(params.get("before")), pageSize + 1, requested, requested, requested, requested, ws);
}

function readClips(items: DraftRow[], params: URLSearchParams): Clips {
  const { rows, next } = page(items.filter((draft) => !draft.pinned));
  // The explicitly requested draft might also be the look-ahead record.
  const selected = items.find((draft) => draft.id === params.get("draft"));
  if (selected && !rows.includes(selected)) rows.push(selected);
  return { drafts: rows.map(decodeDraft), before: next };
}

export async function clips(env: Env, ws: string, params: URLSearchParams): Promise<Clips> {
  return readClips((await clipQuery(env, ws, params).all<DraftRow>()).results, params);
}

function resultQueries(env: Env, ws: string, params: URLSearchParams) {
  return [
    env.DB.prepare(
      `SELECT j.id,b.draft_id AS draftId,j.provider,d.handle,b.snapshot->>'title' AS title,j.status,j.message,
        j.provider_id AS providerId,j.url,j.scheduled_at AS scheduledAt,j.updated_at AS updatedAt,j.retryable,j.created_at AS createdAt
        FROM jobs j JOIN batches b ON j.batch_id=b.id AND j.workspace_id=b.workspace_id
        JOIN destinations d ON d.id=j.destination AND d.workspace_id=j.workspace_id
        WHERE j.workspace_id=? AND (j.created_at,j.id)<(?,?) ORDER BY j.created_at DESC,j.id DESC LIMIT ?`,
    ).bind(ws, ...cursor(params.get("jobsBefore")), pageSize + 1),
    env.DB.prepare(
      `SELECT published,pending,drafts,bytes FROM
        (SELECT count(*) FILTER(WHERE status='published') AS published,
          count(*) FILTER(WHERE status NOT IN ('published','failed','cancelled')) AS pending
          FROM jobs WHERE workspace_id=?)
        CROSS JOIN
        (SELECT count(*) AS drafts,coalesce(sum(bytes),0) AS bytes FROM drafts WHERE workspace_id=? AND status='ready')`,
    ).bind(ws, ws),
    capacityQuery(env),
  ];
}

type JobRow = Omit<Job, "retryable"> & { retryable: number; createdAt: number };

function readResults([jobs, usage, quota]: D1Result[]): Results {
  const { rows, next } = page(jobs!.results as JobRow[]);
  return {
    jobs: rows.map(({ createdAt: _createdAt, ...job }) => ({ ...job, retryable: Boolean(job.retryable) })),
    jobsBefore: next,
    usage: usage!.results[0] as Workspace["usage"],
    quota: quota!.results[0] as Workspace["quota"],
  };
}

export async function results(env: Env, ws: string, params: URLSearchParams): Promise<Results> {
  return readResults(await env.DB.batch(resultQueries(env, ws, params)));
}

export async function workspace(env: Env, user: Principal, params: URLSearchParams): Promise<Workspace> {
  const ws = user.workspaceId;
  const [settings, destinations, library, ...activity] = await env.DB.batch([
    env.DB.prepare("SELECT theme FROM workspaces WHERE id=?").bind(ws),
    accountPage(env, ws),
    clipQuery(env, ws, params),
    ...resultQueries(env, ws, params),
  ]);
  return {
    ...readClips(library!.results as DraftRow[], params),
    ...readResults(activity),
    theme: (settings!.results[0] as { theme: string } | undefined)?.theme || "dark",
    email: user.email,
    accounts: await listAccounts(env, ws, destinations!.results as Account[]),
    previewOnly: env.PREVIEW_ONLY === "true",
    localYouTubeLive: env.LOCAL_YOUTUBE_LIVE === "true" && env.PREVIEW_ONLY !== "true",
    storage: storageConfigured(env),
    providers: availability(env),
    xCost: env.X_WRITE_COST || "",
    youtubePrivate: env.YOUTUBE_PRIVATE_ONLY === "true",
    tiktokPrivate: env.TIKTOK_AUDITED !== "true",
    tiktokDraft: ["both", "draft"].includes(env.TIKTOK_MODE),
    tiktokDirect: ["both", "direct"].includes(env.TIKTOK_MODE),
  };
}
