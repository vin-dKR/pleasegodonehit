import type { APIRoute } from "astro";
import { startLogin, finishLogin, logout } from "../../lib/auth";
export const GET: APIRoute = (ctx) => {
  switch (ctx.params.action) {
    case "login":
    case "signup":
      return startLogin(ctx, ctx.params.action === "signup");
    case "callback":
      return finishLogin(ctx);
    default:
      return new Response(null, { status: 404 });
  }
};
export const POST: APIRoute = async (ctx) =>
  ctx.params.action === "logout" ? ctx.redirect(await logout(ctx), 303) : new Response(null, { status: 404 });
