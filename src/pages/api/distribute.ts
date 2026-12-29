import { runDistribution } from "../../lib/distribute";
import { endpoint } from "../../lib/http";
import { dispatch } from "../../lib/outbox";
export const POST = endpoint(async ({ request, locals }, env, ws) => {
  const result = await runDistribution(env, ws, await request.json());
  if ("batchId" in result) locals.runtime.ctx.waitUntil(dispatch(env));
  return result;
});
