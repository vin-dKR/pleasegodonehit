import { eq, sql } from "drizzle-orm";
import type { DB } from "./db";
import { settings, type SettingsRow } from "./schema";

const SETTINGS_ID = "app"; // single-row config

export type Theme = "dark" | "light";
export type Plan = "starter" | "pro";

export type AppSettings = {
  theme: Theme;
  plan: Plan;
  blastsUsed: number;
  blastsLimit: number;
};

// Read the single settings row, falling back to sane defaults if unseeded.
export async function getSettings(db: DB): Promise<AppSettings> {
  const row = await db.query.settings.findFirst({
    where: eq(settings.id, SETTINGS_ID),
  });
  return row ? normalize(row) : { theme: "dark", plan: "starter", blastsUsed: 0, blastsLimit: 10 };
}

// Upsert (config-style single row) with a partial patch.
export async function saveSettings(db: DB, patch: Partial<AppSettings>): Promise<void> {
  const current = await getSettings(db);
  const next = { ...current, ...patch };
  await db
    .insert(settings)
    .values({ id: SETTINGS_ID, ...next })
    .onConflictDoUpdate({ target: settings.id, set: next });
}

// Atomically bump the used-blasts counter after a distribution.
export async function incrementBlastsUsed(db: DB, by: number): Promise<void> {
  await db
    .update(settings)
    .set({ blastsUsed: sql`${settings.blastsUsed} + ${by}` })
    .where(eq(settings.id, SETTINGS_ID));
}

// --- helpers ---

function normalize(row: SettingsRow): AppSettings {
  return {
    theme: row.theme === "light" ? "light" : "dark",
    plan: row.plan === "pro" ? "pro" : "starter",
    blastsUsed: clampInt(row.blastsUsed, 0),
    blastsLimit: clampInt(row.blastsLimit, 1),
  };
}

function clampInt(n: number, min: number): number {
  return Number.isFinite(n) ? Math.max(min, Math.trunc(n)) : min;
}
