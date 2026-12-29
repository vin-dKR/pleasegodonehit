import { z } from "zod";
import { endpoint, requireValue } from "../../lib/http";
import { availability } from "../../lib/accounts";
import { authorize } from "../../lib/providers";
import { isPlatformKey } from "../../lib/platforms";
import { issueState } from "../../lib/security";
export const POST = endpoint(async ({ request, locals }, env, ws) => {
  const { provider, draft } = z
    .object({ provider: z.string(), draft: z.string().uuid().optional() })
    .parse(await request.json());
  requireValue(
    isPlatformKey(provider) && availability(env)[provider],
    "This provider is not configured.",
    409,
  );
  if (draft)
    requireValue(
      await env.DB.prepare("SELECT id FROM drafts WHERE workspace_id=? AND id=? AND status='ready'")
        .bind(ws, draft)
        .first(),
      "Draft unavailable.",
      404,
    );
  const { state, verifier } = await issueState(env, locals.user.sessionKey, provider, draft);
  return { url: await authorize(env, provider, state, verifier) };
});
