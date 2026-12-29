import type { PlatformKey } from "./platforms";
import type { Options } from "./contracts";
import { hash } from "./security";
import { ProviderError } from "./providers/shared";

// A conservative local guard in addition to limits enforced by providers.
// Count the first submission attempt for each job in a rolling 24-hour window.
export async function checkActivity(
  env: Env,
  ws: string,
  provider: PlatformKey,
  externalId: string,
  options: Options,
  jobId?: string,
) {
  const unaudited = provider === "tiktok" && options.mode === "direct" && env.TIKTOK_AUDITED !== "true";
  if (!unaudited && provider !== "instagram" && !(provider === "facebook" && !options.crosspost)) return;
  const scope =
    provider === "tiktok" ? "tiktok:" + env.TIKTOK_CLIENT_ID : provider + ":" + env.META_CLIENT_ID;
  const actor = await hash(scope + ":" + externalId);
  const now = Date.now();
  const since = now - 86400000;
  const filter = unaudited
    ? "SELECT count(DISTINCT actor)<5 OR coalesce(max(actor=?),0) FROM provider_activity WHERE scope=? AND created_at>?"
    : "SELECT count(*)<" +
      (provider === "facebook" ? 30 : 100) +
      " FROM provider_activity WHERE actor=? AND scope=? AND created_at>?";
  const ok = jobId
    ? await env.DB.prepare(
        `INSERT INTO provider_activity(id,workspace_id,scope,actor,created_at)
      SELECT ?,?,?,?,? WHERE (${filter}) OR EXISTS(SELECT id FROM provider_activity WHERE id=?)
      ON CONFLICT(id) DO UPDATE SET created_at=excluded.created_at RETURNING id`,
      )
        .bind(jobId, ws, scope, actor, now, actor, scope, since, jobId)
        .first()
    : await env.DB.prepare("SELECT (" + filter + ") AS ok")
        .bind(actor, scope, since)
        .first("ok");
  if (!ok)
    throw new ProviderError(
      "failed",
      unaudited
        ? "The unaudited TikTok app has reached its five-creator limit. Try again after the rolling 24-hour window."
        : "This account has reached the daily Reel submission limit. Try again later.",
    );
}
