import { endpoint, requireValue } from "../../lib/http";
import { clips, results, workspace } from "../../lib/workspace";

export const GET = endpoint(({ locals, url }, env, ws) => {
  const scope = url.searchParams.get("scope");
  if (scope === "results") return results(env, ws, url.searchParams);
  if (scope === "clips") return clips(env, ws, url.searchParams);
  requireValue(scope === null, "Unknown workspace section.");
  return workspace(env, locals.user, url.searchParams);
});
