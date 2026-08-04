import { eq } from "drizzle-orm";
import type { DB } from "./db";
import { distributions, videos } from "./schema";
import { getPlatform, isPlatformKey, type PlatformKey } from "./platforms";
import { incrementBlastsUsed } from "./settings";
import { toMessage } from "./errors";

// Input for a "blast": which video, which platforms, and when.
export type DistributeInput = {
  videoId: string;
  platforms: PlatformKey[];
  timing: "now" | "peak";
};

// Per-platform outcome, collected so one failure never kills the batch.
export type PlatformResult = {
  platform: PlatformKey;
  accountCount: number;
  scheduledFor: number | null;
  status: "published" | "queued";
};

// Structured report returned from the job (not void) — counts + errors[].
export type DistributeReport = {
  videoId: string;
  timing: "now" | "peak";
  requested: number;
  succeeded: number;
  failed: number;
  totalAccounts: number;
  results: PlatformResult[];
  errors: string[];
};

const DAY_MS = 86_400_000;

// Core pipeline: fan one video out to the selected platforms, writing a
// distribution row per platform and advancing the video's status. Each
// platform is its own unit of work wrapped in try/catch.
export async function runDistribution(db: DB, raw: DistributeInput): Promise<DistributeReport> {
  const input = validateInput(raw);
  const report: DistributeReport = {
    videoId: input.videoId,
    timing: input.timing,
    requested: input.platforms.length,
    succeeded: 0,
    failed: 0,
    totalAccounts: 0,
    results: [],
    errors: [],
  };

  // 1. Verify the video exists before doing any work.
  const video = await db.query.videos.findFirst({ where: eq(videos.id, input.videoId) });
  if (!video) {
    report.errors.push(`video not found: ${input.videoId}`);
    report.failed = input.platforms.length;
    return report;
  }

  // 2. Fan out. Count real connected accounts per platform from the DB.
  const now = Date.now();
  for (const platform of input.platforms) {
    try {
      const accountCount = await countAccounts(db, platform);
      const scheduledFor = input.timing === "peak" ? peakSlot(platform, now) : null;
      const status = input.timing === "peak" ? "queued" : "published";

      await db.insert(distributions).values({
        id: crypto.randomUUID(),
        videoId: input.videoId,
        platform,
        accountCount,
        timing: input.timing,
        scheduledFor,
        status,
        views: 0,
        createdAt: now,
      });

      report.results.push({ platform, accountCount, scheduledFor, status });
      report.totalAccounts += accountCount;
      report.succeeded += 1;
    } catch (e) {
      // Collect and continue — a failing platform must not abort the batch.
      report.errors.push(`${platform}: ${toMessage(e)}`);
      report.failed += 1;
    }
  }

  // 3. Advance video status + usage, but never fail the report over bookkeeping.
  try {
    const newStatus = input.timing === "peak" ? "scheduled" : "distributed";
    await db
      .update(videos)
      .set({ status: newStatus, postedCount: video.postedCount + report.totalAccounts })
      .where(eq(videos.id, input.videoId));
    await incrementBlastsUsed(db, 1);
  } catch (e) {
    report.errors.push(`post-update: ${toMessage(e)}`);
  }

  return report;
}

// --- helpers ---

function validateInput(raw: DistributeInput): DistributeInput {
  const videoId = raw.videoId.trim();
  if (!videoId) throw new Error("videoId is required");
  const platforms = [...new Set(raw.platforms)].filter(isPlatformKey);
  if (platforms.length === 0) throw new Error("at least one valid platform is required");
  const timing = raw.timing === "now" ? "now" : "peak";
  return { videoId, platforms, timing };
}

async function countAccounts(db: DB, platform: PlatformKey): Promise<number> {
  const rows = await db.query.accounts.findMany({
    columns: { id: true },
    where: (a, { eq: e }) => e(a.platform, platform),
  });
  return rows.length;
}

// Next occurrence of the platform's peak hour (UTC), today or tomorrow.
function peakSlot(platform: PlatformKey, now: number): number {
  const hour = peakHour24(platform);
  const d = new Date(now);
  const todaySlot = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour, 0, 0);
  return todaySlot > now ? todaySlot : todaySlot + DAY_MS;
}

function peakHour24(platform: PlatformKey): number {
  const label = getPlatform(platform)?.peakHour ?? "6pm";
  const m = /^(\d{1,2})(am|pm)$/.exec(label);
  if (!m) return 18;
  let h = Number(m[1]) % 12;
  if (m[2] === "pm") h += 12;
  return h;
}
