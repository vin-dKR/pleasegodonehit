import { sqliteTable, text, integer, uniqueIndex, index } from "drizzle-orm/sqlite-core";

// Domain model for "upload once, distribute everywhere". Enums are stored as
// string unions and documented inline; consumers narrow with the exported types.

// A connected social account the creator can distribute to.
export const accounts = sqliteTable("accounts", {
  id: text("id").primaryKey(),
  platform: text("platform").notNull(), // 'youtube' | 'instagram' | 'tiktok' | 'x' | 'facebook'
  handle: text("handle").notNull(), // display handle, e.g. '@rahul.creates'
  followers: integer("followers").notNull().default(0),
  status: text("status").notNull().default("connected"), // 'connected' | 'needs_reauth'
  groupName: text("group_name").notNull().default("main"), // 'main' | 'boost' | 'clients'
  createdAt: integer("created_at").notNull(), // epoch ms
});

// A master video uploaded once, then remixed + distributed per platform.
export const videos = sqliteTable("videos", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  durationSeconds: integer("duration_seconds").notNull().default(0),
  status: text("status").notNull().default("draft"), // 'draft' | 'scheduled' | 'distributed'
  views: integer("views").notNull().default(0), // aggregate across all posts
  postedCount: integer("posted_count").notNull().default(0), // # of accounts posted to
  tint: text("tint").notNull().default("#7A7A88"), // thumbnail accent, hex
  createdAt: integer("created_at").notNull(), // epoch ms
});

// One post of a video to a platform. Feeds the calendar + analytics.
export const distributions = sqliteTable("distributions", {
  id: text("id").primaryKey(),
  videoId: text("video_id").notNull(),
  platform: text("platform").notNull(), // same union as accounts.platform
  accountCount: integer("account_count").notNull().default(0), // accounts posted for this platform
  timing: text("timing").notNull().default("peak"), // 'now' | 'peak'
  scheduledFor: integer("scheduled_for"), // epoch ms; null = published immediately
  status: text("status").notNull().default("queued"), // 'queued' | 'published' | 'failed'
  views: integer("views").notNull().default(0),
  createdAt: integer("created_at").notNull(), // epoch ms
});

// Single-row, config-style app settings (id is always 'app'). Upserted, never inserted twice.
export const settings = sqliteTable("settings", {
  id: text("id").primaryKey(), // always 'app'
  theme: text("theme").notNull().default("dark"), // 'dark' | 'light'
  plan: text("plan").notNull().default("starter"), // 'starter' | 'pro'
  blastsUsed: integer("blasts_used").notNull().default(0),
  blastsLimit: integer("blasts_limit").notNull().default(10),
});

// Row types inferred from the schema, re-exported for lib + edge consumers.
export type AccountRow = typeof accounts.$inferSelect;
export type VideoRow = typeof videos.$inferSelect;
export type DistributionRow = typeof distributions.$inferSelect;
export type SettingsRow = typeof settings.$inferSelect;

// The four legacy tables above remain isolated and untouched by the application.
import { sql } from "drizzle-orm";
const id = () => text("id").primaryKey();
const createdAt = () => integer("created_at").notNull();
const updatedAt = () => integer("updated_at").notNull();

export const workspaces = sqliteTable("workspaces", {
  id: id(),
  workosId: text("workos_id").unique().notNull(),
  theme: text("theme").notNull().default("dark"),
  createdAt: createdAt(),
  deleting: integer("deleting").notNull().default(0),
});
const owner = () =>
  text("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" });
export const sessions = sqliteTable("sessions", {
  id: id(),
  workspaceId: owner(),
  sealed: text("sealed").notNull(),
  expires: integer("expires").notNull(),
  refreshing: integer("refreshing").notNull().default(0),
});
export const states = sqliteTable("oauth_states", {
  id: id(),
  session: text("session").notNull(),
  provider: text("provider").notNull(),
  verifier: text("verifier").notNull(),
  draft: text("draft"),
  expires: integer("expires").notNull(),
});
export const grants = sqliteTable("grants", {
  id: id(),
  workspaceId: owner(),
  provider: text("provider").notNull(),
  secret: text("secret").notNull(),
  refreshing: integer("refreshing").notNull().default(0),
});
export const destinations = sqliteTable(
  "destinations",
  {
    id: id(),
    workspaceId: owner(),
    provider: text("provider").notNull(),
    externalId: text("external_id").notNull(),
    grantId: text("grant_id").references(() => grants.id),
    handle: text("handle").notNull(),
    avatar: text("avatar"),
    details: text("details"),
    group: text("group_name").notNull().default(""),
    status: text("status").notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("destination_identity").on(t.workspaceId, t.provider, t.externalId),
    index("grant_destinations").on(t.grantId),
  ],
);
export const drafts = sqliteTable(
  "drafts",
  {
    id: id(),
    workspaceId: owner(),
    objectKey: text("object_key").unique().notNull(),
    uploadId: text("upload_id"),
    name: text("name").notNull(),
    bytes: integer("bytes").notNull(),
    status: text("status").notNull(),
    media: text("media"),
    fingerprint: text("fingerprint"),
    revision: integer("revision").notNull().default(1),
    content: text("content").notNull().default("{}"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("library").on(t.workspaceId, t.createdAt, t.id),
    index("upload_cleanup")
      .on(t.updatedAt)
      .where(sql`status IN ('uploading','aborted')`),
  ],
);
export const batches = sqliteTable(
  "batches",
  {
    id: id(),
    workspaceId: owner(),
    key: text("request_key").notNull(),
    digest: text("digest").notNull(),
    draftId: text("draft_id")
      .notNull()
      .references(() => drafts.id, { onDelete: "cascade" }),
    revision: integer("revision").notNull(),
    snapshot: text("snapshot").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("idempotency").on(t.workspaceId, t.key),
    uniqueIndex("confirmed_revision").on(t.draftId, t.revision),
  ],
);
export const jobs = sqliteTable(
  "jobs",
  {
    id: id(),
    workspaceId: owner(),
    batchId: text("batch_id")
      .notNull()
      .references(() => batches.id, { onDelete: "cascade" }),
    destination: text("destination")
      .notNull()
      .references(() => destinations.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    fingerprint: text("fingerprint").notNull(),
    dedup: text("dedup").notNull(),
    status: text("status").notNull(),
    scheduledAt: integer("scheduled_at").notNull(),
    deadline: integer("deadline"),
    defer: integer("defer").notNull(),
    due: integer("due").notNull(),
    sent: integer("sent").notNull().default(0),
    lease: text("lease"),
    leaseUntil: integer("lease_until").notNull().default(0),
    checkpoint: text("checkpoint"),
    recovery: integer("recovery").notNull().default(0),
    attempts: integer("attempts").notNull().default(0),
    steps: integer("steps").notNull().default(0),
    message: text("message"),
    providerId: text("provider_id"),
    url: text("url"),
    released: integer("released").notNull().default(0),
    captionKey: text("caption_key"),
    retryable: integer("retryable").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("batch_destination").on(t.batchId, t.destination),
    uniqueIndex("active_clip")
      .on(t.workspaceId, t.provider, t.fingerprint, t.dedup)
      .where(sql`released=0`),
    uniqueIndex("x_caption")
      .on(t.workspaceId, t.captionKey)
      .where(sql`released=0 AND caption_key IS NOT NULL`),
    index("outbox").on(t.status, t.due, t.sent),
    index("account_order").on(t.destination, t.scheduledAt, t.status),
    index("workspace_jobs").on(t.workspaceId, t.createdAt, t.id),
  ],
);
export const quota = sqliteTable("upload_quota", {
  id: id(),
  used: integer("used").notNull(),
  reset: integer("reset").notNull(),
});

// Rolling submission caps. Actor keys are hashes, never bearer credentials.
export const activity = sqliteTable(
  "provider_activity",
  {
    id: id(),
    workspaceId: owner(),
    scope: text("scope").notNull(),
    actor: text("actor").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("rolling_cap").on(t.scope, t.createdAt, t.actor)],
);
