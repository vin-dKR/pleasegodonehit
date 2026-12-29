import { z } from "zod";
import { endpoint, requireValue } from "../../lib/http";
import { disconnect } from "../../lib/accounts";
export const POST = endpoint(async ({ request }, env, ws) => {
  const { id, action, group } = z
    .object({
      id: z.string().uuid(),
      action: z.enum(["group", "disconnect"]),
      group: z.string().trim().max(64).optional(),
    })
    .parse(await request.json());
  if (action === "disconnect") return disconnect(env, ws, id);
  const result = await env.DB.prepare(
    "UPDATE destinations SET group_name=? WHERE id=? AND workspace_id=? AND status!='disconnected'",
  )
    .bind(group || "", id, ws)
    .run();
  requireValue(result.meta.changes, "Account unavailable.", 404);
  return { ok: true };
});
