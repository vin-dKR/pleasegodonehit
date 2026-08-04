/// <reference types="astro/client" />
/// <reference types="@cloudflare/workers-types" />

// Cloudflare bindings available at the edge via `Astro.locals.runtime.env`.
type Env = {
  DB: D1Database;
  ADMIN_SECRET: string;
};

type Runtime = import("@astrojs/cloudflare").Runtime<Env>;

declare namespace App {
  interface Locals extends Runtime {}
}
