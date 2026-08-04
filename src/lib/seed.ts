import type { DB } from "./db";
import { accounts, distributions, settings, videos } from "./schema";
import { toMessage } from "./errors";

// Report from the seed job (structured, not void) so the edge can surface it.
export type SeedReport = {
  seeded: boolean;
  counts: { accounts: number; videos: number; distributions: number };
  errors: string[];
};

const DAY_MS = 86_400_000;
// D1 caps a single query at 100 bound parameters, so bulk inserts are chunked to
// stay well under that (widest row here is 9 columns → 10 rows = 90 params).
const CHUNK_ROWS = 10;

// Idempotent seed of the demo dataset. IDs are deterministic and every insert
// uses onConflictDoNothing, so a partial run can be re-run to fill the gaps.
// Each table is its own unit of work; failures are collected, not thrown.
// Guarded at the edge by ADMIN_SECRET.
export async function seedDatabase(db: DB): Promise<SeedReport> {
  const report: SeedReport = { seeded: false, counts: { accounts: 0, videos: 0, distributions: 0 }, errors: [] };
  const now = Date.now();

  // 1. Settings (single upserted config row).
  try {
    await db
      .insert(settings)
      .values({ id: "app", theme: "dark", plan: "starter", blastsUsed: 7, blastsLimit: 10 })
      .onConflictDoUpdate({ target: settings.id, set: { blastsUsed: 7, blastsLimit: 10 } });
  } catch (e) {
    report.errors.push(`settings: ${toMessage(e)}`);
  }

  // 2. Connected accounts (the creator's distribution army).
  try {
    const rows = ACCOUNT_SEED.map((a, i) => ({ id: `acct_${i + 1}`, createdAt: now - i * 60_000, ...a }));
    await chunk(rows, (batch) => db.insert(accounts).values(batch).onConflictDoNothing());
    report.counts.accounts = rows.length;
  } catch (e) {
    report.errors.push(`accounts: ${toMessage(e)}`);
  }

  // 3. Video library.
  try {
    const rows = VIDEO_SEED.map((v, i) => ({ id: `vid_${i + 1}`, createdAt: now - i * DAY_MS, ...v }));
    await chunk(rows, (batch) => db.insert(videos).values(batch).onConflictDoNothing());
    report.counts.videos = rows.length;
  } catch (e) {
    report.errors.push(`videos: ${toMessage(e)}`);
  }

  // 4. Distributions feeding analytics + this week's calendar.
  try {
    const rows = buildDistributions(now);
    await chunk(rows, (batch) => db.insert(distributions).values(batch).onConflictDoNothing());
    report.counts.distributions = rows.length;
  } catch (e) {
    report.errors.push(`distributions: ${toMessage(e)}`);
  }

  report.seeded = report.errors.length === 0;
  return report;
}

// Run `insert` over CHUNK_ROWS-sized slices so each query stays under D1's limit.
async function chunk<T>(rows: T[], insert: (batch: T[]) => PromiseLike<unknown>): Promise<void> {
  for (let i = 0; i < rows.length; i += CHUNK_ROWS) {
    await insert(rows.slice(i, i + CHUNK_ROWS));
  }
}

// --- seed data ---

const ACCOUNT_SEED = [
  { platform: "youtube", handle: "Rahul Creates", followers: 48200, status: "connected", groupName: "main" },
  { platform: "instagram", handle: "@rahul.creates", followers: 31500, status: "connected", groupName: "main" },
  { platform: "tiktok", handle: "@rahulcreates", followers: 22800, status: "connected", groupName: "main" },
  { platform: "x", handle: "@rahul_creates", followers: 9100, status: "needs_reauth", groupName: "main" },
  { platform: "facebook", handle: "Rahul Creates Page", followers: 12400, status: "connected", groupName: "main" },
  { platform: "youtube", handle: "Rahul Clips", followers: 4600, status: "connected", groupName: "boost" },
  { platform: "instagram", handle: "@rahul.shorts", followers: 2300, status: "connected", groupName: "boost" },
  { platform: "tiktok", handle: "@rahul.viral", followers: 1800, status: "connected", groupName: "boost" },
  { platform: "youtube", handle: "RC Motivation", followers: 890, status: "connected", groupName: "boost" },
  { platform: "instagram", handle: "@rc.memes", followers: 650, status: "connected", groupName: "boost" },
  { platform: "x", handle: "@rc_daily", followers: 412, status: "connected", groupName: "boost" },
  { platform: "tiktok", handle: "@rc.edits", followers: 1100, status: "needs_reauth", groupName: "boost" },
] as const;

const VIDEO_SEED = [
  { title: "I tried posting to 50 accounts at once…", durationSeconds: 58, status: "distributed", views: 284000, postedCount: 47, tint: "#A78BFA" },
  { title: "The editing trick nobody talks about", durationSeconds: 72, status: "distributed", views: 96000, postedCount: 50, tint: "#D6F44A" },
  { title: "Day 30 of posting every single day", durationSeconds: 44, status: "scheduled", views: 0, postedCount: 12, tint: "#F4B14A" },
  { title: "How I script videos in 10 minutes", durationSeconds: 125, status: "draft", views: 0, postedCount: 0, tint: "#7A7A88" },
  { title: "Reacting to my first video ever 💀", durationSeconds: 93, status: "distributed", views: 61000, postedCount: 45, tint: "#C13584" },
  { title: "The camera setup that changed everything", durationSeconds: 51, status: "distributed", views: 44000, postedCount: 48, tint: "#1877F2" },
] as const;

// Published distributions (analytics) + this-week scheduled ones (calendar).
function buildDistributions(now: number): {
  id: string;
  videoId: string;
  platform: string;
  accountCount: number;
  timing: string;
  scheduledFor: number | null;
  status: string;
  views: number;
  createdAt: number;
}[] {
  const rows: ReturnType<typeof buildDistributions> = [];
  let n = 0;

  // Published views spread over the last 14 days, weighted toward recent + TikTok.
  const published: Array<[string, string, number, number]> = [
    // [videoId, platform, viewsK, daysAgo]
    ["vid_1", "tiktok", 118, 1], ["vid_1", "youtube", 86, 1], ["vid_1", "instagram", 52, 2],
    ["vid_1", "x", 18, 2], ["vid_1", "facebook", 10, 3], ["vid_2", "tiktok", 40, 5],
    ["vid_2", "youtube", 30, 6], ["vid_2", "instagram", 16, 7], ["vid_5", "tiktok", 28, 9],
    ["vid_5", "youtube", 20, 10], ["vid_6", "tiktok", 22, 12], ["vid_6", "instagram", 12, 13],
  ];
  for (const [videoId, platform, viewsK, daysAgo] of published) {
    rows.push({
      id: `dist_${++n}`, videoId, platform, accountCount: 10, timing: "now",
      scheduledFor: now - daysAgo * DAY_MS, status: "published", views: viewsK * 1000,
      createdAt: now - daysAgo * DAY_MS,
    });
  }

  // Scheduled posts for the current week's calendar (Mon..Sat).
  const weekStart = mondayStart(now);
  const scheduled: Array<[string, string, number, number, number]> = [
    // [videoId, platform, accounts, dayOffset(Mon=0), hourUTC]
    ["vid_2", "youtube", 12, 0, 17], ["vid_2", "instagram", 15, 1, 19], ["vid_3", "tiktok", 10, 3, 21],
    ["vid_3", "x", 8, 3, 12], ["vid_1", "youtube", 47, 4, 17], ["vid_6", "facebook", 5, 5, 18],
  ];
  for (const [videoId, platform, accountCount, dayOffset, hour] of scheduled) {
    rows.push({
      id: `dist_${++n}`, videoId, platform, accountCount, timing: "peak",
      scheduledFor: weekStart + dayOffset * DAY_MS + hour * 3_600_000, status: "queued", views: 0,
      createdAt: now,
    });
  }

  return rows;
}

function mondayStart(now: number): number {
  const d = new Date(now);
  const mondayOffset = (d.getUTCDay() + 6) % 7;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - mondayOffset * DAY_MS;
}
