import { endpoint } from "../../lib/http";
import { dispatch, updateJob } from "../../lib/outbox";
export const POST = endpoint(async ({ request, locals }, env, ws) => {
  const result = await updateJob(env, ws, await request.json());
  locals.runtime.ctx.waitUntil(dispatch(env));
  return result;
});
