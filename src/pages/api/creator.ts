import { endpoint, requireValue } from "../../lib/http";
import { authorization } from "../../lib/accounts";
import { creator } from "../../lib/providers";
export const GET = endpoint(async ({ url }, env, ws) => {
  const account = await authorization(env, ws, url.searchParams.get("id") || "");
  requireValue(account.provider === "tiktok", "Choose a TikTok creator.");
  return creator(account.grant);
});
