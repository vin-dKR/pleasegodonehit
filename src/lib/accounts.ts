import { desc } from "drizzle-orm";
import type { DB } from "./db";
import { accounts, type AccountRow } from "./schema";
import { getPlatform } from "./platforms";

export type AccountStatus = "connected" | "needs_reauth";

// An account joined with its platform presentation, ready for the UI.
export type AccountView = {
  id: string;
  initial: string;
  color: string;
  handle: string;
  followers: string; // pre-formatted, e.g. '48.2K'
  status: string; // display label
  statusColor: string; // css var reference
  group: string; // uppercased group label
};

export type AccountGroup = {
  key: string; // 'all' | group name
  label: string; // e.g. 'MAIN (5)'
  count: number;
};

// All connected accounts, newest first, shaped for the Accounts screen.
export async function listAccounts(db: DB): Promise<AccountView[]> {
  const rows = await db.select().from(accounts).orderBy(desc(accounts.createdAt));
  return rows.map(toView);
}

// Group chips ("ALL (50)", "MAIN (5)", ...) derived from the accounts table.
export async function listAccountGroups(db: DB): Promise<AccountGroup[]> {
  const rows = await db.select().from(accounts);
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.groupName, (counts.get(r.groupName) ?? 0) + 1);

  const groups: AccountGroup[] = [{ key: "all", label: `ALL (${rows.length})`, count: rows.length }];
  for (const [name, count] of counts) {
    groups.push({ key: name, label: `${name.toUpperCase()} (${count})`, count });
  }
  return groups;
}

// --- helpers ---

function toView(row: AccountRow): AccountView {
  const p = getPlatform(row.platform);
  const needsReauth = row.status === "needs_reauth";
  return {
    id: row.id,
    initial: p?.initial ?? "?",
    color: p?.color ?? "#55555F",
    handle: row.handle,
    followers: formatCount(row.followers),
    status: needsReauth ? "Needs reauth" : "Connected",
    statusColor: needsReauth ? "var(--warn)" : "var(--ok)",
    group: row.groupName.toUpperCase(),
  };
}

// 48200 -> '48.2K', 1_200_000 -> '1.2M'
function formatCount(n: number): string {
  if (n >= 1_000_000) return `${trim(n / 1_000_000)}M`;
  if (n >= 1_000) return `${trim(n / 1_000)}K`;
  return String(n);
}

function trim(n: number): string {
  return n.toFixed(1).replace(/\.0$/, "");
}
