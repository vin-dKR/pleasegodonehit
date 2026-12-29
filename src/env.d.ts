/// <reference types="astro/client" />
/// <reference types="@cloudflare/workers-types" />

type Env = {
  DB: D1Database;
  MEDIA: R2Bucket;
  PUBLISH: Queue<{id:string}>;
  APP_ORIGIN: string;
  PREVIEW_ONLY?: string;
  LOCAL_YOUTUBE_LIVE?: string;
  WORKOS_CLIENT_ID: string;
  WORKOS_API_KEY: string;
  SESSION_PASSWORD: string;
  GRANT_KEY: string;
  R2_ACCOUNT_ID: string;
  R2_BUCKET: string;
  R2_ACCESS_KEY_ID: string;
  R2_SECRET_ACCESS_KEY: string;
  YOUTUBE_CLIENT_ID: string;
  YOUTUBE_CLIENT_SECRET: string;
  YOUTUBE_PROJECT: string;
  YOUTUBE_DAILY_LIMIT?: string;
  YOUTUBE_PRIVATE_ONLY?: string;
  META_CLIENT_ID: string;
  META_CLIENT_SECRET: string;
  META_VERSION?: string;
  FACEBOOK_ENABLED?: string;
  INSTAGRAM_ENABLED?: string;
  TIKTOK_CLIENT_ID: string;
  TIKTOK_CLIENT_SECRET: string;
  TIKTOK_MODE: string;
  TIKTOK_AUDITED?: string;
  TIKTOK_DOMAIN_VERIFIED?: string;
  X_CLIENT_ID: string;
  X_CLIENT_SECRET: string;
  X_WRITE_COST: string;
};
type Principal = { id: string; workspaceId: string; email: string; sessionId: string; sessionKey: string };
type Runtime = import("@astrojs/cloudflare").Runtime<Env>;
declare namespace App {
  interface Locals extends Runtime {
    user: Principal;
    initialWorkspace?: import("./lib/contracts").Workspace;
  }
}
