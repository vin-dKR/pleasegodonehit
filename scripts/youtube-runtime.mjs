import { randomBytes } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "esbuild";
import { Log, LogLevel, Miniflare, Response } from "miniflare";
import { unstable_readConfig } from "wrangler";

// Use a fixed allowlist. No staging bucket, other provider credentials or
// deployment settings from the developer's shell reach these Workers.
export function localBindings(vars, privateOnly) {
  const bindings = {
    APP_ORIGIN: "http://localhost:4321",
    PREVIEW_ONLY: "false",
    LOCAL_YOUTUBE_LIVE: "true",
    YOUTUBE_PRIVATE_ONLY: privateOnly ? "true" : "false",
    YOUTUBE_DAILY_LIMIT: vars.YOUTUBE_DAILY_LIMIT || "100",
  };
  for (const name of [
    "WORKOS_CLIENT_ID", "WORKOS_API_KEY", "SESSION_PASSWORD", "GRANT_KEY",
    "YOUTUBE_PROJECT", "YOUTUBE_CLIENT_ID", "YOUTUBE_CLIENT_SECRET",
  ]) {
    if (!vars[name]?.trim()) throw new Error("Missing " + name + " in .dev.vars");
    bindings[name] = vars[name];
  }
  if (bindings.SESSION_PASSWORD.length < 32 || !/^[\w+/]{43}=$/.test(bindings.GRANT_KEY))
    throw new Error("Check SESSION_PASSWORD and GRANT_KEY in .dev.vars");
  return bindings;
}

// Astro asks ASSETS for unmatched paths. Never serve the server bundle,
// Wrangler state, source maps or arbitrary filesystem paths.
async function assetService() {
  const contentTypes = {
    js: "text/javascript", css: "text/css", svg: "image/svg+xml", woff2: "font/woff2", webp: "image/webp", png: "image/png",
  };
  const assets = new Map();
  for (const file of ["favicon.svg", "apple-touch-icon.png", ...(await readdir("dist/_astro")).map(name => "_astro/" + name)]) {
    const type = contentTypes[file.split(".").pop()];
    if (type) assets.set("/" + file, { type, body: await readFile("dist/" + file) });
  }
  return request => {
    const asset = assets.get(new URL(request.url).pathname);
    if (!asset || !["GET", "HEAD"].includes(request.method)) return new Response(null, { status: 404 });
    return new Response(request.method === "HEAD" ? null : asset.body, {
      headers: { "content-type": asset.type, "x-content-type-options": "nosniff" },
    });
  };
}

async function bundle(entry) {
  const result = await build({
    entryPoints: [entry], write: false, bundle: true, format: "esm", platform: "browser",
    external: ["node:*", "cloudflare:*", "sharp"],
  });
  return result.outputFiles[0].text;
}

// Both Workers need the same in-process queue broker and the same local
// D1 and R2 objects. A separate wrangler dev process cannot deliver these messages.
export async function createRuntime({ bindings, port, state, outboundService, pagesScript }) {
  const config = unstable_readConfig({config: "wrangler.toml"});
  const database = config.d1_databases.find(d => d.binding === "DB").database_id;
  const bucket = config.r2_buckets.find(b => b.binding === "MEDIA").bucket_name;
  const queue = config.queues.producers.find(p => p.binding === "PUBLISH").queue;
  const s3 = { accessKeyId: "local", secretAccessKey: randomBytes(32).toString("hex") };
  const [pages, consumer, assets] = await Promise.all([
    pagesScript ?? bundle("dist/_worker.js/index.js"), bundle("worker/index.ts"), assetService(),
  ]);
  const common = {
    compatibilityDate: config.compatibility_date,
    compatibilityFlags: config.compatibility_flags,
    modules: true,
    d1Databases: { DB: database },
    r2Buckets: { MEDIA: { id: bucket, s3Credentials: s3 } },
    queueProducers: { PUBLISH: queue },
    bindings: {
      ...bindings, R2_ACCOUNT_ID: "local", R2_BUCKET: bucket,
      R2_ACCESS_KEY_ID: s3.accessKeyId, R2_SECRET_ACCESS_KEY: s3.secretAccessKey,
    },
    ...(outboundService && { outboundService }),
  };
  const mf = new Miniflare({
    host: "127.0.0.1", port, cf: false, log: new Log(LogLevel.NONE),
    ...(state && { resourcePersistencePath: resolve(state) }),
    workers: [
      { ...common, name: "pages", serviceBindings: { ASSETS: assets },
        modules: [{ type: "ESModule", path: "pages.mjs", contents: pages }] },
      { ...common, name: "publisher", script: consumer,
        queueConsumers: { [queue]: { maxBatchSize: 2, maxBatchTimeout: 1, maxRetries: 4 } } },
    ],
  });
  try {
    await mf.ready;
    const publisher = await mf.getWorker("publisher");
    const tick = async () => {
      const event = await publisher.scheduled({ cron: "* * * * *" });
      if (event.outcome !== "ok") throw new Error("Scheduled event did not finish");
    };
    return { mf, tick };
  } catch (error) {
    await mf.dispose();
    throw error;
  }
}
