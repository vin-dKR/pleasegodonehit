import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import * as schema from "./schema";

export type DB = DrizzleD1Database<typeof schema>;

// One Drizzle client per underlying D1 binding, reused across calls within an
// isolate. The binding object is stable per Worker instance, so we memoize on
// it via a WeakMap rather than newing up a client per request.
const clients = new WeakMap<D1Database, DB>();

export function getDb(d1: D1Database): DB {
  const existing = clients.get(d1);
  if (existing) return existing;
  const db = drizzle(d1, { schema });
  clients.set(d1, db);
  return db;
}
