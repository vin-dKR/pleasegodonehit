import { and, eq, gte, isNotNull, lte } from "drizzle-orm";
import type { DB } from "./db";
import { distributions, videos } from "./schema";
import { getPlatform } from "./platforms";

// A week of scheduled posts, one column per day, for the Calendar screen.
export type CalendarDay = {
  day: string; // 'MON'
  date: string; // '29'
  isToday: boolean;
  posts: CalendarPost[];
};

export type CalendarPost = {
  time: string; // '5:00 PM'
  count: number; // accounts
  title: string;
  color: string; // left-border hex
};

const DAY_MS = 86_400_000;
const WEEKDAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"] as const;

// Current week (Mon–Sun) of scheduled distributions, joined to video titles.
export async function getCalendar(db: DB): Promise<CalendarDay[]> {
  const { start, end } = currentWeekBounds();

  // 1. Only scheduled posts within this week's window.
  const rows = await db
    .select({
      title: videos.title,
      platform: distributions.platform,
      accountCount: distributions.accountCount,
      scheduledFor: distributions.scheduledFor,
    })
    .from(distributions)
    .innerJoin(videos, eq(distributions.videoId, videos.id))
    .where(
      and(
        isNotNull(distributions.scheduledFor),
        gte(distributions.scheduledFor, start),
        lte(distributions.scheduledFor, end),
      ),
    );

  // 2. Bucket rows into their weekday column.
  const byDay = new Map<number, CalendarPost[]>();
  for (const r of rows) {
    if (r.scheduledFor == null) continue;
    const idx = Math.floor((r.scheduledFor - start) / DAY_MS);
    const list = byDay.get(idx) ?? [];
    list.push({
      time: formatTime(r.scheduledFor),
      count: r.accountCount,
      title: r.title,
      color: getPlatform(r.platform)?.color ?? "#55555F",
    });
    byDay.set(idx, list);
  }

  // 3. Emit 7 columns Mon..Sun regardless of whether they hold posts.
  const today = startOfDay(Date.now());
  return Array.from({ length: 7 }, (_, i) => {
    const dayStart = start + i * DAY_MS;
    const d = new Date(dayStart);
    return {
      day: WEEKDAYS[d.getUTCDay()]!,
      date: pad(d.getUTCDate()),
      isToday: dayStart === today,
      posts: byDay.get(i) ?? [],
    };
  });
}

// --- helpers ---

function currentWeekBounds(): { start: number; end: number } {
  const now = new Date();
  const day = now.getUTCDay(); // 0=Sun
  const mondayOffset = (day + 6) % 7; // days since Monday
  const start = startOfDay(now.getTime()) - mondayOffset * DAY_MS;
  return { start, end: start + 7 * DAY_MS - 1 };
}

function startOfDay(ms: number): number {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

function formatTime(ms: number): string {
  const d = new Date(ms);
  let h = d.getUTCHours();
  const m = d.getUTCMinutes();
  const ampm = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${h}:${pad(m)} ${ampm}`;
}

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}
