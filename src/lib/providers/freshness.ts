import { authorization, needsReconnect } from "../accounts";
import { encrypt } from "../security";
import { ProviderError } from "./shared";
import { channel } from "./youtube";

const day = 86_400_000;
interface Profile {
  id: string;
  workspace_id: string;
  external_id: string;
  grant_id: string;
  updated_at: number;
}

// This cron uses channels.list only. It never requests upload capacity.
// Begin on day 25 to allow time for transient failures before the 30-day
// refresh deadline. Limit background usage to four lookups per minute.
export async function refreshProfiles(env: Env, now = Date.now()) {
  const db = env.DB;
  const cutoff = now - 29 * day;
  const {results} = await db.prepare(`SELECT d.id,d.workspace_id,d.external_id,d.grant_id,d.updated_at
    FROM destinations d JOIN workspaces w ON d.workspace_id=w.id
    WHERE d.provider='youtube' AND d.status='active' AND w.deleting=0 AND d.updated_at<=?
    ORDER BY (d.updated_at<=?) DESC,random() LIMIT 4`)
    .bind(now-25*day,cutoff).all<Profile>();

  await Promise.all(results.map(async row => {
    const ws = row.workspace_id;
    try {
      const auth = await authorization(env,ws,row.id);
      if (auth.grantId !== row.grant_id) return;
      const current = await channel(auth.grant);
      if (current.externalId !== row.external_id) throw new ProviderError("reconnect", "Channel ownership changed.");
      const details = await encrypt(env, "destination:" + ws + ":youtube:" + row.external_id, current);
      const avatar = current.avatar?.startsWith("https://") && !/[?&](?:access_token|token)=/i.test(current.avatar)
        ? current.avatar : null;
      // A pending network request must never undo a disconnect or reconnect.
      await db.prepare(`UPDATE destinations SET handle=?,avatar=?,details=?,updated_at=?
        WHERE id=? AND workspace_id=? AND grant_id=? AND status='active' AND updated_at=?`)
        .bind(current.handle,avatar,details,now,row.id,ws,row.grant_id,row.updated_at).run();
    } catch (error) {
      if (row.updated_at > cutoff && !(error instanceof ProviderError && error.kind === "reconnect")) return;
      const changed = await db.prepare(`UPDATE destinations SET status='needs_reconnect'
        WHERE id=? AND workspace_id=? AND grant_id=? AND status='active' AND updated_at=?`)
        .bind(row.id,ws,row.grant_id,row.updated_at).run();
      if (changed.meta.changes) await needsReconnect(env,ws,row.grant_id,error instanceof ProviderError && error.revoked);
    }
  }));

  // A large backlog or an extended outage must not leave profiles older than
  // the deadline visible. Retain local identity and history for reauthorization.
  await db.batch([
    db.prepare(`UPDATE destinations SET status='needs_reconnect'
      WHERE provider='youtube' AND status='active' AND updated_at<=?`).bind(cutoff),
    db.prepare(`UPDATE jobs SET status='needs_reconnect',retryable=1,message='Reconnect this account and retry.'
      WHERE provider='youtube' AND lease IS NULL AND status IN ('queued','scheduled','waiting_for_quota','processing')
      AND EXISTS (SELECT 1 FROM destinations d WHERE d.id=jobs.destination
        AND d.workspace_id=jobs.workspace_id AND d.status='needs_reconnect')`),
    db.prepare(`UPDATE destinations SET handle='YouTube channel · '||substr(id,1,8),avatar=NULL,details=NULL
      WHERE provider='youtube' AND status!='active'
      AND (details IS NOT NULL OR avatar IS NOT NULL OR handle!='YouTube channel · '||substr(id,1,8))`),
    db.prepare(`UPDATE jobs SET provider_id=NULL,url=NULL
      WHERE provider='youtube' AND (provider_id IS NOT NULL OR url IS NOT NULL)
        AND (updated_at<=? OR EXISTS (SELECT 1 FROM destinations d WHERE d.id=jobs.destination
          AND d.workspace_id=jobs.workspace_id AND d.status!='active'))`).bind(cutoff),
  ]);
}
