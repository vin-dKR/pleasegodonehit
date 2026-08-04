import type { APIRoute } from "astro";
import { getDb } from "../../lib/db";
import { seedDatabase } from "../../lib/seed";
import { assertAuthorized, json, jsonError, UnauthorizedError } from "../../lib/http";
import { toMessage } from "../../lib/errors";

// POST /api/seed?secret=... — protected, idempotent demo-data loader.
// Single guarded entry point for the long-ish seed job (checked against ADMIN_SECRET).
export const POST: APIRoute = async ({ request, locals }) => {
  const env = locals.runtime.env;
  try {
    assertAuthorized(request, env.ADMIN_SECRET);
    const report = await seedDatabase(getDb(env.DB));
    return json(report, 200);
  } catch (e) {
    if (e instanceof UnauthorizedError) return jsonError("unauthorized", 401);
    return jsonError(toMessage(e), 500);
  }
};
