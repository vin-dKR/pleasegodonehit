import type { APIRoute } from "astro";
import { discover, exchange, ProviderError } from "../../../lib/providers";
import { availability, connect } from "../../../lib/accounts";
import { isPlatformKey } from "../../../lib/platforms";
import { consumeState } from "../../../lib/security";
import { Problem, jsonError } from "../../../lib/http";
export const GET: APIRoute = async ({ params, url, locals, redirect }) => {
  const p = params.provider,
    env = locals.runtime.env;
  if (!p || !isPlatformKey(p) || !availability(env)[p]) return jsonError("Provider unavailable.", 404);
  const state = await consumeState(env, locals.user.sessionKey, p, url.searchParams.get("state") || "");
  if (!state) return jsonError("Authorization expired or already used. Start again.", 400);
  const back = (notice: string) => {
    const query = new URLSearchParams({ notice });
    if (state.draft) query.set("draft", state.draft);
    return redirect("/dashboard?" + query + (state.draft ? "#upload" : "#accounts"), 303);
  };
  const code = url.searchParams.get("code");
  if (!code || url.searchParams.has("error"))
    return back("Connection cancelled. Your saved selections are unchanged.");
  try {
    const g = await exchange(env, p, code, state.verifier);
    const items = await discover(env, p, g);
    await connect(env, locals.user.workspaceId, p, g, items);
    return back(
      "Connected " + items.length + " account(s). Review and select each destination before publishing.",
    );
  } catch (e) {
    return back(
      e instanceof ProviderError || e instanceof Problem
        ? e.message
        : "Connection failed. Check app approval and retry.",
    );
  }
};
