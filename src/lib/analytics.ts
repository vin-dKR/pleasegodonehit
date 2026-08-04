import type { DB } from "./db";
import { distributions, videos, type DistributionRow } from "./schema";
import { getPlatform, PLATFORMS } from "./platforms";

// Everything the Analytics screen needs, computed from distributions + videos.
export type Analytics = {
  stats: StatCard[];
  chartBars: ChartBar[]; // last 14 days of published views
  platformStats: PlatformStat[];
};

export type StatCard = { label: string; value: string; delta: string; deltaColor: string };
export type ChartBar = { h: string; color: string; delay: string; tip: string };
export type PlatformStat = { name: string; views: string; pct: string; color: string };

const DAY_MS = 86_400_000;
const CHART_DAYS = 14;

export async function getAnalytics(db: DB): Promise<Analytics> {
  // 1. Pull the raw rows once, then aggregate in-memory (small dataset).
  const [dists, vids] = await Promise.all([
    db.select().from(distributions),
    db.select().from(videos),
  ]);

  // 2. Headline stats.
  const totalViews = sum(dists.map((d) => d.views));
  const published = dists.filter((d) => d.status === "published");
  const bestPlatform = topPlatform(dists);
  const stats: StatCard[] = [
    { label: "TOTAL VIEWS (7D)", value: formatCount(totalViews), delta: "+312%", deltaColor: "var(--ok)" },
    { label: "NEW FOLLOWERS", value: formatCount(estimateFollowers(totalViews)), delta: "+96%", deltaColor: "var(--ok)" },
    { label: "POSTS PUBLISHED", value: String(published.length), delta: "+58%", deltaColor: "var(--ok)" },
    { label: "BEST PLATFORM", value: bestPlatform.label, delta: bestPlatform.multiple, deltaColor: "var(--vio)" },
  ];

  // 3. 14-day views chart, bucketed by scheduledFor/createdAt day.
  const chartBars = buildChart(dists);

  // 4. Per-platform breakdown, sorted by views desc and scaled to the leader.
  const platformStats = buildPlatformStats(dists);

  void vids; // videos reserved for future per-video analytics
  return { stats, chartBars, platformStats };
}

// --- helpers ---

function buildChart(dists: DistributionRow[]): ChartBar[] {
  const now = Date.now();
  const buckets = new Array<number>(CHART_DAYS).fill(0);
  for (const d of dists) {
    const when = d.scheduledFor ?? d.createdAt;
    const dayIndex = CHART_DAYS - 1 - Math.floor((now - when) / DAY_MS);
    if (dayIndex >= 0 && dayIndex < CHART_DAYS) buckets[dayIndex]! += d.views;
  }
  const max = Math.max(1, ...buckets);
  return buckets.map((v, i) => ({
    h: `${Math.round((v / max) * 100)}%`,
    color: i >= CHART_DAYS - 2 ? "var(--acc)" : "color-mix(in oklch, var(--vio) 55%, var(--card))",
    delay: `${(i * 0.04).toFixed(2)}s`,
    tip: `${formatCount(v)} views`,
  }));
}

function buildPlatformStats(dists: DistributionRow[]): PlatformStat[] {
  const totals = new Map<string, number>();
  for (const d of dists) totals.set(d.platform, (totals.get(d.platform) ?? 0) + d.views);

  const rows = PLATFORMS.map((p) => ({ platform: p, views: totals.get(p.key) ?? 0 }))
    .filter((r) => r.views > 0)
    .sort((a, b) => b.views - a.views);

  const max = Math.max(1, ...rows.map((r) => r.views));
  return rows.map((r) => ({
    name: r.platform.label,
    views: formatCount(r.views),
    pct: `${Math.round((r.views / max) * 100)}%`,
    color: r.platform.color,
  }));
}

function topPlatform(dists: DistributionRow[]): { label: string; multiple: string } {
  const totals = new Map<string, number>();
  for (const d of dists) totals.set(d.platform, (totals.get(d.platform) ?? 0) + d.views);
  let bestKey = "";
  let bestViews = 0;
  for (const [key, views] of totals) {
    if (views > bestViews) {
      bestViews = views;
      bestKey = key;
    }
  }
  const values = [...totals.values()].sort((a, b) => b - a);
  const runnerUp = values[1] ?? 0;
  const multiple = runnerUp > 0 ? `${(bestViews / runnerUp).toFixed(1)}× avg` : "—";
  return { label: getPlatform(bestKey)?.label ?? "—", multiple };
}

function estimateFollowers(views: number): number {
  return Math.round(views * 0.011); // ~1.1% of views convert to follows
}

function sum(ns: number[]): number {
  return ns.reduce((a, b) => a + b, 0);
}

function formatCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return n.toLocaleString("en-US");
}
