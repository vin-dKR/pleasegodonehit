import type { APIContext, APIRoute } from "astro";
import { ZodError } from "zod";
import { ProviderError } from "./providers/shared";

export class Problem extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
export function requireValue(condition: unknown, message: string, status = 400): asserts condition {
  if (!condition) throw new Problem(message, status);
}
export function jsonError(error: string, status: number) {
  return Response.json({ error }, { status });
}
export function endpoint(fn: (ctx: APIContext, env: Env, workspace: string) => Promise<unknown>): APIRoute {
  return async (ctx) => {
    try {
      return Response.json(await fn(ctx, ctx.locals.runtime.env, ctx.locals.user.workspaceId));
    } catch (e) {
      if (e instanceof Problem) return jsonError(e.message, e.status);
      if (e instanceof ProviderError) return jsonError(e.message, 409);
      if (e instanceof ZodError || e instanceof SyntaxError)
        return jsonError("Check the submitted fields.", 400);
      return jsonError("Could not finish this request. Check the dashboard before retrying.", 503);
    }
  };
}
