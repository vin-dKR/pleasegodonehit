import type { APIRoute } from "astro";
import { getDb } from "../../lib/db";
import { saveSettings } from "../../lib/settings";
import { json, jsonError } from "../../lib/http";
import { toMessage } from "../../lib/errors";

// POST /api/theme — persist the theme preference. Body: { theme: 'dark' | 'light' }.
export const POST: APIRoute = async ({ request, locals }) => {
  try {
    const body = (await request.json()) as unknown;
    const theme = narrowTheme(body);
    await saveSettings(getDb(locals.runtime.env.DB), { theme });
    return json({ theme }, 200);
  } catch (e) {
    return jsonError(toMessage(e), 400);
  }
};

function narrowTheme(body: unknown): "dark" | "light" {
  const value = typeof body === "object" && body !== null ? (body as Record<string, unknown>).theme : undefined;
  return value === "light" ? "light" : "dark";
}
