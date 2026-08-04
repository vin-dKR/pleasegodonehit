import { desc } from "drizzle-orm";
import type { DB } from "./db";
import { videos, type VideoRow } from "./schema";

export type VideoStatus = "draft" | "scheduled" | "distributed";

// A library video shaped for the grid card.
export type VideoView = {
  id: string;
  title: string;
  dur: string; // mm:ss
  posted: number; // # accounts posted to
  views: string; // '284K' or '—'
  status: string; // display label
  badgeColor: string; // css var reference
  badgeBg: string; // css color-mix expression
  tint: string; // thumbnail hex
};

// All videos, newest first, shaped for the Library screen.
export async function listVideos(db: DB): Promise<VideoView[]> {
  const rows = await db.select().from(videos).orderBy(desc(videos.createdAt));
  return rows.map(toView);
}

// --- helpers ---

function toView(row: VideoRow): VideoView {
  const status = normalizeStatus(row.status);
  const badge = BADGES[status];
  return {
    id: row.id,
    title: row.title,
    dur: formatDuration(row.durationSeconds),
    posted: row.postedCount,
    views: row.views > 0 ? formatCount(row.views) : "—",
    status: badge.label,
    badgeColor: badge.color,
    badgeBg: badge.bg,
    tint: row.tint,
  };
}

const BADGES: Record<VideoStatus, { label: string; color: string; bg: string }> = {
  distributed: {
    label: "Distributed",
    color: "var(--ok)",
    bg: "color-mix(in oklch, var(--ok) 18%, var(--card))",
  },
  scheduled: {
    label: "Scheduled",
    color: "var(--warn)",
    bg: "color-mix(in oklch, var(--warn) 18%, var(--card))",
  },
  draft: { label: "Draft", color: "var(--muted)", bg: "var(--surface)" },
};

function normalizeStatus(s: string): VideoStatus {
  return s === "distributed" || s === "scheduled" ? s : "draft";
}

function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.trunc(seconds));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${pad(mm)}:${pad(ss)}`;
}

function formatCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(n);
}

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}
