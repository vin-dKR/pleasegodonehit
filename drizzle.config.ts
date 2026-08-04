import { defineConfig } from "drizzle-kit";

// Generates SQL migrations from the schema into ./migrations, which are then
// applied to D1 via `wrangler d1 migrations apply` (see package.json scripts).
export default defineConfig({
  schema: "./src/lib/schema.ts",
  out: "./migrations",
  dialect: "sqlite",
});
