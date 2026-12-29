import type { PlatformKey } from "./platforms";
import type { Account } from "./contracts";
import { ProviderError, refresh, revoke, type Grant, type Destination } from "./providers";
import { decrypt, encrypt } from "./security";
import { requireValue } from "./http";

export function availability(env: Env): Record<PlatformKey, boolean> {
  const key = !!env.GRANT_KEY?.match(/^[\w+/]{43}=$/);
  const meta = !!(
    key &&
    env.META_CLIENT_ID &&
    env.META_CLIENT_SECRET &&
    env.APP_ORIGIN.startsWith("https://")
  );
  return {
    youtube: !!(key && env.YOUTUBE_CLIENT_ID && env.YOUTUBE_CLIENT_SECRET && env.YOUTUBE_PROJECT),
    x: !!(key && env.X_CLIENT_ID && env.X_CLIENT_SECRET && env.X_WRITE_COST?.trim()),
    tiktok: !!(
      key &&
      env.TIKTOK_CLIENT_ID &&
      env.TIKTOK_CLIENT_SECRET &&
      ["direct", "draft", "both"].includes(env.TIKTOK_MODE) &&
      env.TIKTOK_DOMAIN_VERIFIED === "true" &&
      env.APP_ORIGIN.startsWith("https://")
    ),
    instagram: meta && env.INSTAGRAM_ENABLED === "true",
    facebook: meta && env.FACEBOOK_ENABLED === "true",
  };
}
// One page covers 100 destinations on each supported network. Fetch one
// extra row to detect the last page without an empty follow-up query.
const accountPageSize = 500;
export function accountPage(env: Env, ws: string, after = "") {
  return env.DB.prepare(
    `SELECT id,provider,handle,avatar,group_name AS "group",status FROM destinations
      WHERE workspace_id=? AND status!='disconnected' AND id>? ORDER BY id LIMIT ?`,
  ).bind(ws, after, accountPageSize + 1);
}

export async function listAccounts(env: Env, ws: string, firstPage?: Account[]) {
  const output: Account[] = [];
  let rows = firstPage ?? (await accountPage(env, ws).all<Account>()).results;
  for (;;) {
    output.push(...rows.slice(0, accountPageSize));
    if (rows.length <= accountPageSize) return output;
    rows = (await accountPage(env, ws, output[output.length - 1]!.id).all<Account>()).results;
  }
}

const prune = (env: Env, ws: string) =>
  env.DB.prepare(
    `DELETE FROM grants WHERE workspace_id=?
  AND NOT EXISTS (SELECT 1 FROM destinations WHERE grant_id=grants.id)`,
  ).bind(ws);

export async function connect(env: Env, ws: string, p: PlatformKey, g: Grant, items: Destination[]) {
  requireValue(items.length, "No eligible channels or Pages with publishing rights were returned.");
  const id = crypto.randomUUID();
  const commands = [
    env.DB.prepare("INSERT INTO grants (id,workspace_id,provider,secret) VALUES (?,?,?,?)").bind(
      id,
      ws,
      p,
      await encrypt(env, "grant:" + ws + ":" + id, g),
    ),
  ];
  // Bulk upserts preserve local destination IDs and groups across reauthorization.
  // Each command has five bindings, regardless of the number of Pages returned.
  for (let i = 0; i < items.length; i += 50) {
    const rows = await Promise.all(
      items.slice(i, i + 50).map(async (d) => {
        requireValue(d.externalId && d.handle, "Provider returned an incomplete account.");
        const avatar =
          d.avatar?.startsWith("https://") && !/[?&](?:access_token|token)=/i.test(d.avatar)
            ? d.avatar
            : null;
        return {
          id: crypto.randomUUID(),
          external: d.externalId,
          handle: d.handle,
          avatar,
          details: await encrypt(env, "destination:" + ws + ":" + p + ":" + d.externalId, d),
        };
      }),
    );
    commands.push(
      env.DB.prepare(
        `INSERT INTO destinations(id,workspace_id,provider,external_id,grant_id,handle,avatar,details,status,updated_at)
      SELECT value->>'id',?,?,value->>'external',?,value->>'handle',value->>'avatar',value->>'details','active',?
      FROM json_each(?) WHERE true
      ON CONFLICT(workspace_id,provider,external_id) DO UPDATE SET grant_id=excluded.grant_id,
      handle=excluded.handle,avatar=excluded.avatar,details=excluded.details,status='active',updated_at=excluded.updated_at`,
      ).bind(ws, p, id, Date.now(), JSON.stringify(rows)),
    );
  }
  await env.DB.batch([...commands, prune(env, ws)]);
}

interface GrantRow {
  id: string;
  provider: PlatformKey;
  external_id: string;
  secret: string;
  details: string;
  grant_id: string;
}
export async function needsReconnect(env: Env, ws: string, grantId: string, revoked = false) {
  if (revoked) {
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE jobs SET status='cancelled',message='Permission revoked. Reconnect and review a new post.',
        released=(checkpoint IS NULL AND lease IS NULL AND recovery=0),retryable=0,checkpoint=NULL,lease=NULL,lease_until=0,updated_at=?
        WHERE workspace_id=? AND status IN ('scheduled','queued','processing','waiting_for_quota','needs_reconnect')
        AND destination IN (SELECT id FROM destinations WHERE workspace_id=? AND grant_id=?)`,
      ).bind(Date.now(), ws, ws, grantId),
      env.DB.prepare(
        `UPDATE destinations SET status='needs_reconnect',details=NULL,avatar=NULL,grant_id=NULL
        WHERE workspace_id=? AND grant_id=?`,
      ).bind(ws, grantId),
      prune(env, ws),
    ]);
    return;
  }
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE destinations SET status='needs_reconnect' WHERE workspace_id=? AND grant_id=?",
    ).bind(ws, grantId),
    env.DB.prepare(
      `UPDATE jobs SET status='needs_reconnect',retryable=1,message='Reconnect this account and retry.'
      WHERE workspace_id=? AND destination IN (SELECT id FROM destinations WHERE workspace_id=? AND grant_id=?)
      AND lease IS NULL AND status IN ('queued','scheduled','waiting_for_quota','processing')`,
    ).bind(ws, ws, grantId),
  ]);
}
// Meta uses interactive renewal. Check each distinct grant once in a bulk
// read, even if a crosspost involves hundreds of independently linked Pages.
// The worker additionally verifies each Page's current rights before writing.
export async function verifyMetaGrants(env: Env, ws: string, handles: Map<string, string>) {
  if (!handles.size) return;
  const { results } = await env.DB.prepare(
    `SELECT id,secret FROM grants WHERE workspace_id=? AND provider IN ('facebook','instagram')
      AND id IN (SELECT value FROM json_each(?))`,
  )
    .bind(ws, JSON.stringify([...handles.keys()]))
    .all<{ id: string; secret: string }>();
  requireValue(results.length === handles.size, "Page authorization changed. Review again.", 409);
  for (const { id, secret } of results) {
    const grant = await decrypt<Grant>(env, "grant:" + ws + ":" + id, secret);
    if (grant.expires && grant.expires < Date.now() + 120000) {
      await needsReconnect(env, ws, id);
      throw new ProviderError("reconnect", handles.get(id) + " needs renewed Meta authorization.");
    }
  }
}
export async function authorization(env: Env, ws: string, id: string) {
  const db = env.DB;
  const row = await db
    .prepare(
      `SELECT d.id,d.provider,d.external_id,d.details,d.grant_id,g.secret FROM destinations d
    JOIN grants g ON d.grant_id=g.id AND d.workspace_id=g.workspace_id AND d.provider=g.provider
    JOIN workspaces w ON w.id=d.workspace_id WHERE d.id=? AND w.id=? AND d.status='active' AND w.deleting=0`,
    )
    .bind(id, ws)
    .first<GrantRow>();
  if (!row) throw new ProviderError("reconnect", "Select an active account or reconnect first.");
  requireValue(availability(env)[row.provider], "Publishing is not configured for this destination.", 409);
  const context = "grant:" + ws + ":" + row.grant_id;
  const destination = await decrypt<Destination>(
    env,
    "destination:" + ws + ":" + row.provider + ":" + row.external_id,
    row.details,
  );
  let grant = await decrypt<Grant>(env, context, row.secret);
  if (grant.expires && grant.expires < Date.now() + 120000) {
    const lock = Date.now() + 90000;
    const acquired = await db
      .prepare("UPDATE grants SET refreshing=? WHERE workspace_id=? AND id=? AND refreshing<? AND secret=?")
      .bind(lock, ws, row.grant_id, Date.now(), row.secret)
      .run();
    if (!acquired.meta.changes)
      throw new ProviderError("retry", "This account is refreshing. Try again shortly.");
    try {
      grant = await refresh(env, row.provider, grant);
      const result = await db
        .prepare("UPDATE grants SET secret=?,refreshing=0 WHERE workspace_id=? AND id=? AND refreshing=?")
        .bind(await encrypt(env, context, grant), ws, row.grant_id, lock)
        .run();
      if (!result.meta.changes)
        throw new ProviderError("retry", "Account changed. Check authorization again.");
    } catch (e) {
      if (e instanceof ProviderError && e.kind === "reconnect")
        await needsReconnect(env, ws, row.grant_id, e.revoked);
      await db
        .prepare("UPDATE grants SET refreshing=0 WHERE id=? AND workspace_id=? AND refreshing=?")
        .bind(row.grant_id, ws, lock)
        .run();
      throw e;
    }
  }
  return { grant, destination, provider: row.provider, grantId: row.grant_id };
}

export async function disconnect(env: Env, ws: string, id: string) {
  const db = env.DB;
  const row = await db
    .prepare(
      `SELECT g.id,g.secret,g.provider FROM grants g JOIN destinations d ON d.grant_id=g.id
    WHERE d.workspace_id=? AND g.workspace_id=? AND d.id=?`,
    )
    .bind(ws, ws, id)
    .first<{ id: string; secret: string; provider: PlatformKey }>();
  if (!row) {
    const changed = await db
      .prepare(
        "UPDATE destinations SET status='disconnected' WHERE id=? AND workspace_id=? AND status='needs_reconnect' AND grant_id IS NULL",
      )
      .bind(id, ws)
      .run();
    requireValue(changed.meta.changes, "Account not found.", 404);
    return { ok: true, revoked: true };
  }
  const now = Date.now();
  const [changed] = await db.batch([
    db
      .prepare(
        `UPDATE destinations SET status='disconnected',grant_id=NULL,details=NULL,avatar=NULL,updated_at=?
      WHERE id=? AND workspace_id=? AND grant_id=?`,
      )
      .bind(now, id, ws, row.id),
    db
      .prepare(
        `UPDATE jobs SET status='cancelled',released=(checkpoint IS NULL AND recovery=0 AND lease IS NULL),message='Disconnected. Check the provider for any work already submitted.',
      updated_at=?,checkpoint=NULL,lease=NULL,lease_until=0,retryable=0 WHERE workspace_id=? AND destination=?
      AND status IN ('scheduled','queued','processing','waiting_for_quota','needs_reconnect')
      AND EXISTS(SELECT 1 FROM destinations WHERE id=? AND status='disconnected')`,
      )
      .bind(now, ws, id, id),
    prune(env, ws),
  ]);
  requireValue(changed?.meta.changes, "Account changed. Refresh first.", 409);
  // Google and Meta can revoke other tokens for the same app and user.
  // Never issue a broad revocation with related active destinations.
  const related = ["instagram", "facebook"].includes(row.provider)
    ? ["instagram", "facebook"]
    : [row.provider];
  const sibling = await db
    .prepare(
      `SELECT 1 FROM destinations WHERE status!='disconnected' AND provider IN
    (SELECT value FROM json_each(?)) AND (workspace_id=? OR grant_id=?) LIMIT 1`,
    )
    .bind(JSON.stringify(related), ws, row.id)
    .first();
  if (!sibling) {
    try {
      await revoke(env, row.provider, await decrypt<Grant>(env, "grant:" + ws + ":" + row.id, row.secret));
    } catch {
      return { ok: true, revoked: false };
    }
  }
  return { ok: true, revoked: !sibling };
}
