import { authkit } from "./auth";

export async function requestDeletion(env: Env, ws: string) {
  const db = env.DB;
  await db.batch([
    db.prepare("UPDATE workspaces SET deleting=1 WHERE id=?").bind(ws),
    db
      .prepare("DELETE FROM oauth_states WHERE session IN (SELECT id FROM sessions WHERE workspace_id=?)")
      .bind(ws),
    db.prepare("DELETE FROM sessions WHERE workspace_id=?").bind(ws),
    db.prepare("DELETE FROM jobs WHERE workspace_id=?").bind(ws),
    db.prepare("DELETE FROM batches WHERE workspace_id=?").bind(ws),
    db.prepare("DELETE FROM destinations WHERE workspace_id=?").bind(ws),
    db.prepare("DELETE FROM grants WHERE workspace_id=?").bind(ws),
    db
      .prepare(
        "UPDATE drafts SET status='aborted',content='{}' WHERE workspace_id=? AND upload_id IS NOT NULL",
      )
      .bind(ws),
  ]);
}

// The deletion marker blocks login immediately. Cron removes clips in bounded
// batches, then deletes the identity from the dedicated WorkOS environment.
// Errors leave a durable marker, including missing permissions in staging.
export async function purge(env: Env) {
  const { results } = await env.DB.prepare(
    "SELECT id,workos_id FROM workspaces WHERE deleting=1 ORDER BY random() LIMIT 4",
  ).all<{ id: string; workos_id: string }>();
  for (const { id, workos_id } of results) {
    const clips = await env.DB.prepare(
      "SELECT object_key FROM drafts WHERE workspace_id=? AND upload_id IS NULL LIMIT 100",
    )
      .bind(id)
      .all<{ object_key: string }>();
    if (clips.results.length) {
      const keys = clips.results.map((r) => r.object_key);
      await env.MEDIA.delete(keys);
      await env.DB.prepare(
        "DELETE FROM drafts WHERE workspace_id=? AND object_key IN (SELECT value FROM json_each(?))",
      )
        .bind(id, JSON.stringify(keys))
        .run();
    }
    if (await env.DB.prepare("SELECT 1 FROM drafts WHERE workspace_id=? LIMIT 1").bind(id).first()) continue;
    try {
      await authkit(env).deleteUser(workos_id);
    } catch (e) {
      if ((e as { status?: number }).status !== 404) continue;
    }
    await env.DB.prepare("DELETE FROM workspaces WHERE id=? AND deleting=1").bind(id).run();
  }
}
