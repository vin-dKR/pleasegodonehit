import { appendFileSync, chmodSync, existsSync, readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

// Preserve existing settings. Never print or overwrite credentials.
const path = new URL("../.dev.vars", import.meta.url);
const current = existsSync(path) ? readFileSync(path, "utf8") : "";
const keys = new Set(current.split(/\r?\n/).map((line) => line.split("=")[0].trim()));
const additions = Object.entries({
  APP_ORIGIN: "http://localhost:4321",
  SESSION_PASSWORD: randomBytes(48).toString("base64"),
  GRANT_KEY: randomBytes(32).toString("base64"),
}).filter(([key]) => !keys.has(key));
if (existsSync(path)) chmodSync(path, 0o600);
if (additions.length) {
  appendFileSync(path, "\n" + additions.map(([key, value]) => key + "=" + value).join("\n") + "\n", {
    mode: 0o600,
  });
}
console.log(
  "Local settings initialized. Existing values preserved. See .dev.vars.example for provider settings.",
);
