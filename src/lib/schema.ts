import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";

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
