import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { resolve } from "node:path";

// Wrangler Pages resolves .dev.vars from the closest project. Keep its
// experimental local S3 credentials separate from all deployment configs.
const dir = resolve(".wrangler/media-preview");
mkdirSync(dir, { recursive: true, mode: 0o700 });
chmodSync(dir, 0o700);
const secret = randomBytes(32).toString("hex");
const config = readFileSync("wrangler.toml", "utf8")
  .replace('pages_build_output_dir = "./dist"', 'pages_build_output_dir = "../../dist"')
  .replace(
    "[[queues.producers]]",
    `[r2_buckets.local_dev.experimental_s3_credentials]
accessKeyId = "local"
secretAccessKey = "${secret}"

[[queues.producers]]`,
  );
const auth = readFileSync(".dev.vars", "utf8")
  .split(/\r?\n/)
  .filter((l) => /^(?:WORKOS_CLIENT_ID|WORKOS_API_KEY|SESSION_PASSWORD|GRANT_KEY|YOUTUBE_PROJECT|YOUTUBE_CLIENT_ID|YOUTUBE_CLIENT_SECRET)=/.test(l));
const vars = [
  ...auth,
  "APP_ORIGIN=http://localhost:4321",
  "PREVIEW_ONLY=true",
  "YOUTUBE_PRIVATE_ONLY=true",
  "R2_ACCOUNT_ID=local",
  "R2_BUCKET=pleasegodonehit-staging-media",
  "R2_ACCESS_KEY_ID=local",
  "R2_SECRET_ACCESS_KEY=" + secret,
];
for (const [name, data] of [
  ["wrangler.toml", config],
  ["package.json", '{"private":true}'],
  [".dev.vars", vars.join("\n") + "\n"],
]) {
  writeFileSync(resolve(dir, name), data, { mode: 0o600 });
}
console.log("Open http://localhost:4321/dashboard · Local upload and account preview. Publishing is disabled.");
const wrangler = spawn(
  resolve("node_modules/.bin/wrangler"),
  [
    "pages",
    "dev",
    "../../dist",
    "--cwd",
    dir,
    "--persist-to",
    resolve(".wrangler/state"),
    "--port",
    "4321",
    "--ip",
    "127.0.0.1",
  ],
  { stdio: "inherit" },
);
wrangler.on("exit", (code) => {
  process.exitCode = code ?? 1;
});
