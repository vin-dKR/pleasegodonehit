import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { createRuntime, localBindings } from "./youtube-runtime.mjs";

async function main() {
  const args = process.argv.slice(2);
  if (args.some(arg => arg !== "--private-only")) throw new Error("Unknown option");
  const bindings = localBindings(parseEnv(readFileSync(".dev.vars", "utf8")), args.includes("--private-only"));
  const { mf, tick } = await createRuntime({ bindings, port: 4321, state: ".wrangler/state/v3" });
  let timer;
  let stopping = false;
  async function close() {
    if (stopping) return;
    stopping = true;
    clearTimeout(timer);
    await mf.dispose();
  }
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
  try {
    const db = await mf.getD1Database("DB", "pages");
    const result = await db.prepare(
      "SELECT count(*) AS channels FROM destinations WHERE provider='youtube' AND status='active'"
    ).first();
    // A wrong persistence directory can leave the app looking healthy but
    // the publisher unable to read videos saved in the preview.
    const queueDb = await mf.getD1Database("DB", "publisher");
    const draft = await queueDb.prepare(
      "SELECT object_key,bytes,fingerprint FROM drafts WHERE status='ready' ORDER BY updated_at DESC LIMIT 1"
    ).first();
    if (draft) {
      const bucket = await mf.getR2Bucket("MEDIA", "publisher");
      const object = await bucket.head(draft.object_key);
      if (object?.size !== draft.bytes || object?.etag !== draft.fingerprint) {
        console.warn("The latest draft does not match local storage. Recheck it before publishing.");
      } else console.log("The publishing Worker can read the latest saved video.");
    }
    console.log("YouTube publishing is LIVE on http://localhost:4321/dashboard");
    console.log(result.channels + " connected channels. " +
      (bindings.YOUTUBE_PRIVATE_ONLY === "true" ? "Private uploads only." : "Private, Unlisted and Public are available."));
    console.log("Keep this server running for uploads and scheduled jobs. Press Ctrl+C to stop.");
    // Local Miniflare has no automatic Cron Triggers. Recover even when the
    // process stopped between a D1 commit and queue delivery.
    async function schedule() {
      try { await tick(); }
      catch { if (!stopping) console.error("Local scheduler failed. Retrying in one minute."); }
      if (!stopping) timer = setTimeout(schedule, 60000);
    }
    await schedule();
  } catch (error) {
    await close();
    throw error;
  }
}

main().catch(error => {
  // Avoid raw configuration, request bodies, grant details or signed URLs.
  const detail = /^(Missing \w+ in \.dev\.vars|Check SESSION_PASSWORD and GRANT_KEY in \.dev\.vars|Unknown option)$/.test(error.message)
    ? error.message : "Stop the preview on port 4321 and check the local build and D1 migrations.";
  console.error("Could not start live YouTube publishing. " + detail);
  process.exitCode = 1;
});
