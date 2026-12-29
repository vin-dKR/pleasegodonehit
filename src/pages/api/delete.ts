import { endpoint, requireValue } from "../../lib/http";
import { logout } from "../../lib/auth";
import { requestDeletion } from "../../lib/deletion";
export const POST = endpoint(async (ctx, env, ws) => {
  const body = (await ctx.request.json()) as { confirm?: string };
  requireValue(body?.confirm === "DELETE", "Type DELETE to confirm.");
  await requestDeletion(env, ws);
  return { url: await logout(ctx) };
});
