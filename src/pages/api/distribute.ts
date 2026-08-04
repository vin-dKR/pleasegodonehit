import type { APIRoute } from "astro";
import { getDb } from "../../lib/db";
import { runDistribution, type DistributeInput } from "../../lib/distribute";
import { isPlatformKey, type PlatformKey } from "../../lib/platforms";
import { json, jsonError } from "../../lib/http";
import { toMessage } from "../../lib/errors";

// POST /api/distribute — fan one video out to selected platforms.
// Edge responsibility only: parse/narrow the body → call the lib → shape JSON.
export const POST: APIRoute = async ({ request, locals }) => {
  try {
    const db = getDb(locals.runtime.env.DB);
    const input = parseBody(await request.json());
    const report = await runDistribution(db, input);
    const status = report.failed > 0 && report.succeeded === 0 ? 500 : 200;
    return json(report, status);
  } catch (e) {
    return jsonError(toMessage(e), 400);
  }
};

// Narrow untrusted JSON into a DistributeInput at the boundary.
function parseBody(body: unknown): DistributeInput {
  if (typeof body !== "object" || body === null) throw new Error("expected a JSON object");
  const b = body as Record<string, unknown>;

  const videoId = typeof b.videoId === "string" ? b.videoId : "";
  const timing = b.timing === "now" ? "now" : "peak";
  const platforms: PlatformKey[] = Array.isArray(b.platforms)
    ? b.platforms.filter((p): p is string => typeof p === "string").filter(isPlatformKey)
    : [];

  return { videoId, platforms, timing };
}
