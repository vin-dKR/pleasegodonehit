import { defineMiddleware } from "astro:middleware";
import { configured, identify } from "./lib/auth";
import { jsonError } from "./lib/http";
import { workspace } from "./lib/workspace";

export const onRequest = defineMiddleware(async (ctx, next) => {
  const { request, url, locals } = ctx;
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const env = locals.runtime.env;
  const read = request.method === "GET" || request.method === "HEAD";
  const publicRead = read && ["/", "/privacy", "/setup", "/api/pull"].includes(path);
  const signIn = read && ["/auth/login", "/auth/signup", "/auth/callback"].includes(path);
  try {
    // Wrangler advertises a numeric loopback URL. Start navigation on the
    // configured cookie host before issuing state. Never forward callbacks or writes.
    if (
      read && ["/", "/dashboard", "/auth/login", "/auth/signup", "/setup", "/privacy"].includes(path) &&
      ["127.0.0.1", "[::1]"].includes(url.hostname) &&
      env.APP_ORIGIN === url.protocol + "//localhost" + (url.port ? ":" + url.port : "")
    ) {
      return new Response(null, {status:303, headers:{
        location: env.APP_ORIGIN + path + url.search,
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
      }});
    }
    if (!read && Number(request.headers.get("content-length")) > 1_000_000)
      return jsonError("Request too large. Send video parts directly to storage.", 413);
    if (!publicRead) {
      if (path === "/api/seed") return jsonError("Not found", 404);
      if (!configured(env) && read && (signIn || path === "/dashboard")) return ctx.redirect("/setup", 303);
      if (!configured(env))
        return jsonError("Sign-in is not configured. Set up the WorkOS staging application.", 503);
      if (
        url.origin !== env.APP_ORIGIN ||
        (!read &&
          (request.method !== "POST" ||
            request.headers.get("origin") !== env.APP_ORIGIN ||
            (path.startsWith("/api/") &&
              request.headers.get("content-type")?.split(";")[0] !== "application/json")))
      )
        return jsonError("Request origin or content type rejected.", 403);
      if (!signIn) {
        const user = await identify(ctx);
        if (!user)
          return read && path === "/dashboard"
            ? ctx.redirect("/auth/login", 303)
            : jsonError("Sign in to continue.", 401);
        locals.user = user;
        if (path === "/dashboard" && request.method === "GET") {
          const params = new URLSearchParams();
          const draft = url.searchParams.get("draft");
          if (draft) params.set("draft", draft);
          locals.initialWorkspace = await workspace(env, user, params);
        }
      }
    }
    const result = await next();
    const headers = new Headers(result.headers);
    if (path !== "/") headers.set("cache-control", "private, no-store");
    headers.set("referrer-policy", "no-referrer");
    headers.set("x-content-type-options", "nosniff");
    headers.set("content-security-policy", "frame-ancestors 'none'; base-uri 'self'; object-src 'none'");
    return new Response(result.body, { status: result.status, statusText: result.statusText, headers });
  } catch {
    return jsonError("Service unavailable. Check configuration and try again.", 503);
  }
});
