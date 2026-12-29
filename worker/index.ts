import { refreshProfiles } from "../src/lib/providers/freshness";
import { dispatch } from "../src/lib/outbox";
import { cleanupUploads } from "../src/lib/storage";
import { purge } from "../src/lib/deletion";
import { consume } from "./consume";

export default {
  async queue(batch, env) {
    await Promise.all(
      batch.messages.map(async (message) => {
        try {
          if (typeof message.body?.id === "string") await consume(env, message.body.id);
          message.ack();
        } catch {
          // Retry storage failures without exposing an exception containing a URL.
          message.retry({ delaySeconds: 60 });
        }
      }),
    );
  },
  async scheduled(_event, env) {
    const now = Date.now();
    const db = env.DB;
    await db.batch([
      db.prepare("DELETE FROM oauth_states WHERE expires<=?").bind(now),
      db.prepare("DELETE FROM sessions WHERE expires<=?").bind(now),
      db.prepare("DELETE FROM provider_activity WHERE created_at<?").bind(now - 86400000),
      db.prepare("DELETE FROM upload_quota WHERE reset<?").bind(now - 86400000),
      db
        .prepare(
          `UPDATE jobs SET status='failed',released=(recovery=0),retryable=0,updated_at=?,message='Campaign deadline passed.'
        WHERE deadline<=? AND status IN ('scheduled','queued','waiting_for_quota','needs_reconnect') AND checkpoint IS NULL`,
        )
        .bind(now, now),
    ]);
    await dispatch(env);
    await cleanupUploads(env);
    await purge(env);
    await refreshProfiles(env);
  },
} satisfies ExportedHandler<Env, { id: string }>;
