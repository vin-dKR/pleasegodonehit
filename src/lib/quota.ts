const pacific = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Los_Angeles",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
// Pacific midnight is at 07:00 or 08:00 UTC. Check the calendar day at
// 07:00 instead of adding 24 hours across a DST transition.
export function pacificDay(now: number) {
  const parts = pacific.formatToParts(now);
  const get = (name: string) => Number(parts.find((p) => p.type === name)?.value);
  const midnight = Date.UTC(get("year"), get("month") - 1, get("day"));
  const candidate = midnight + 31 * 3600000;
  const reset = pacific.format(candidate) === pacific.format(now) ? candidate + 3600000 : candidate;
  return { day: new Date(midnight).toISOString().slice(0, 10), reset };
}
function limits(env: Env, now: number) {
  const { day, reset } = pacificDay(now);
  const configured = Number(env.YOUTUBE_DAILY_LIMIT || 100);
  const limit = Number.isSafeInteger(configured) && configured >= 0 ? configured : 0;
  const minute = Math.floor(now / 60000);
  return {
    id: env.YOUTUBE_PROJECT + ":" + day,
    reset,
    limit,
    minute: env.YOUTUBE_PROJECT + ":minute:" + minute,
    nextMinute: (minute + 1) * 60000,
  };
}
export function capacityQuery(env: Env, now = Date.now()) {
  const { id, reset, limit } = limits(env, now);
  return env.DB.prepare(
    "SELECT max(0, ? - coalesce((SELECT used FROM upload_quota WHERE id=?), 0)) AS remaining, ? AS reset",
  ).bind(limit, id, reset);
}

export async function capacity(env: Env, now = Date.now()) {
  // The scalar expression returns one row, including before the first upload.
  return (await capacityQuery(env, now).first<{ remaining: number; reset: number }>())!;
}

export class QuotaWait extends Error {
  constructor(
    readonly reset: number,
    readonly short = false,
  ) {
    super("Shared upload limit reached");
  }
}
// D1 executes this batch as one transaction. changes() prevents counting
// the minute if the daily reservation failed. Never refund an attempted call.
export async function reserveUpload(env: Env, now = Date.now()) {
  const { id, reset, limit, minute, nextMinute } = limits(env, now);
  if (!limit) throw new QuotaWait(reset);
  const [day] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO upload_quota(id,used,reset)
      SELECT ?,1,? WHERE COALESCE((SELECT used FROM upload_quota WHERE id=?),0)<100
      ON CONFLICT(id) DO UPDATE SET used=used+1 WHERE used<?`,
    ).bind(id, reset, minute, limit),
    env.DB.prepare(
      `INSERT INTO upload_quota(id,used,reset) SELECT ?,1,? WHERE changes()=1
      ON CONFLICT(id) DO UPDATE SET used=used+1`,
    ).bind(minute, nextMinute),
  ]);
  if (!day?.meta.changes) {
    if ((await capacity(env, now)).remaining) throw new QuotaWait(nextMinute, true);
    throw new QuotaWait(reset);
  }
}
export async function exhaust(env: Env, now = Date.now()) {
  const { id, reset, limit } = limits(env, now);
  await env.DB.prepare(
    `INSERT INTO upload_quota(id,used,reset) VALUES(?,?,?)
    ON CONFLICT(id) DO UPDATE SET used=max(used,excluded.used)`,
  )
    .bind(id, limit, reset)
    .run();
  return reset;
}
