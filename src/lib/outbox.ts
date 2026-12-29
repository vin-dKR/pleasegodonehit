import { z } from "zod";
import { requireValue } from "./http";
import { capacity } from "./quota";

// D1 is the source of truth. A queue message is only a wakeup, never a grant
// or a command to publish. Recover missing or expired wakeups from cron.
export const runnable = `('scheduled','queued','processing','waiting_for_quota')`;
export const ordering = `NOT EXISTS(
  SELECT 1 FROM jobs prev WHERE prev.destination=j.destination AND prev.id!=j.id
    AND (prev.lease_until>? OR (prev.status IN ('queued','scheduled','processing')
      AND (prev.scheduled_at,prev.created_at,prev.id)<(j.scheduled_at,j.created_at,j.id))))`;

export async function dispatch(env: Env, now = Date.now()) {
  if (env.PREVIEW_ONLY === "true" || !env.PUBLISH) return;
  const { results } = await env.DB.prepare(
    `WITH eligible AS (
    SELECT j.id,j.due,j.created_at,row_number() OVER
    (PARTITION BY j.workspace_id ORDER BY j.due,j.created_at,j.id) AS turn
    FROM jobs j JOIN workspaces w ON w.id=j.workspace_id
    WHERE w.deleting=0 AND j.status IN ${runnable} AND j.due<=? AND j.sent<? AND j.lease_until<?
    AND ${ordering})
    SELECT id FROM eligible ORDER BY turn,due,created_at,id LIMIT 100`,
  )
    .bind(now, now - 120000, now, now)
    .all<{ id: string }>();
  if (!results.length) return;
  const ids = JSON.stringify(results.map((r) => r.id));
  const claimed = await env.DB.prepare(
    `UPDATE jobs SET sent=? WHERE id IN (SELECT value FROM json_each(?))
    AND sent<? AND due<=? AND lease_until<? AND status IN ${runnable} RETURNING id`,
  )
    .bind(now, ids, now - 120000, now, now)
    .all<{ id: string }>();
  const won = new Set(claimed.results.map((r) => r.id));
  const batch = results.filter((item) => won.has(item.id)).map((body) => ({ body }));
  if (!batch.length) return;
  try {
    await env.PUBLISH.sendBatch(batch);
  } catch {
    // Even if this write fails the two-minute window above recovers it.
    await env.DB.prepare("UPDATE jobs SET sent=0 WHERE sent=? AND id IN (SELECT value FROM json_each(?))")
      .bind(now, ids)
      .run();
  }
}

export async function updateJob(env: Env, ws: string, body: unknown) {
  const { id, action } = z
    .object({ id: z.string().uuid(), action: z.enum(["cancel", "retry", "defer"]) })
    .parse(body);
  const now = Date.now();
  requireValue(action === "cancel" || env.PREVIEW_ONLY !== "true", "Publishing is disabled in this preview.", 403);
  const db = env.DB;
  const query =
    action === "cancel"
      ? db
          .prepare(
            `UPDATE jobs SET status='cancelled',released=(checkpoint IS NULL AND recovery=0),
      updated_at=?,message=CASE WHEN checkpoint IS NOT NULL THEN 'Check the network for work already submitted.' END,
      checkpoint=NULL,retryable=0
      WHERE id=? AND workspace_id=? AND lease IS NULL
      AND status IN ('scheduled','queued','needs_reconnect','waiting_for_quota')`,
          )
          .bind(now, id, ws)
      : action === "retry"
        ? db
            .prepare(
              `UPDATE jobs SET status=CASE WHEN scheduled_at>? THEN 'scheduled' ELSE 'queued' END,
      due=max(scheduled_at,?),updated_at=?,sent=0,attempts=0,retryable=0,message=NULL
      WHERE id=? AND workspace_id=? AND status IN ('failed','needs_reconnect') AND retryable=1 AND lease IS NULL
        AND (deadline IS NULL OR deadline>?) AND EXISTS(SELECT 1 FROM destinations d
          WHERE d.id=jobs.destination AND d.workspace_id=? AND d.status='active')`,
            )
            .bind(now, now, now, id, ws, now, ws)
        : await (async () => {
            const { reset, remaining } = await capacity(env, now);
            const at = remaining ? now : reset;
            return db
              .prepare(
                `UPDATE jobs SET due=?,defer=1,sent=0,updated_at=?,message='Deferral approved.'
        WHERE id=? AND workspace_id=? AND status='waiting_for_quota' AND defer=0 AND (deadline IS NULL OR deadline>?)`,
              )
              .bind(at, now, id, ws, at);
          })();
  const result = await query.run();
  requireValue(
    result.meta.changes,
    "Action unavailable. Check authorization, deadline and whether publishing has started.",
    409,
  );
  return { ok: true };
}
