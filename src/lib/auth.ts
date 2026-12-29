import { WorkOS } from "@workos-inc/node/worker";
import type { APIContext } from "astro";
import { hash, nonce, issueState, consumeState } from "./security";
import { jsonError } from "./http";

export const cookie = { path: "/", httpOnly: true, secure: true, sameSite: "lax" } as const;
const sessionName = "__Host-pgoh";
const loginName = "__Host-login";
const lifetime = 7 * 86400;

export function configured(env: Env) {
  const u = URL.canParse(env.APP_ORIGIN) ? new URL(env.APP_ORIGIN) : null;
  return !!(
    u &&
    u.origin === env.APP_ORIGIN &&
    (u.protocol === "https:" || u.hostname === "localhost") &&
    env.WORKOS_API_KEY &&
    env.WORKOS_CLIENT_ID &&
    env.SESSION_PASSWORD?.length >= 32
  );
}
// Reuse the SDK's public signing-key cache within a Worker isolate. Each
// request still loads its own session from D1 and verifies it independently.
let sdk: { clientId: string; apiKey: string; client: WorkOS } | undefined;
export function authkit(env: Env) {
  if (!sdk || sdk.clientId !== env.WORKOS_CLIENT_ID || sdk.apiKey !== env.WORKOS_API_KEY) {
    sdk = {
      clientId: env.WORKOS_CLIENT_ID,
      apiKey: env.WORKOS_API_KEY,
      client: new WorkOS(env.WORKOS_API_KEY, { clientId: env.WORKOS_CLIENT_ID }),
    };
  }
  return sdk.client.userManagement;
}

export async function startLogin(ctx: APIContext, signup: boolean) {
  const env = ctx.locals.runtime.env;
  const { url, state, codeVerifier } = await authkit(env).getAuthorizationUrlWithPKCE({
    provider: "authkit",
    screenHint: signup ? "sign-up" : "sign-in",
    redirectUri: env.APP_ORIGIN + "/auth/callback",
  });
  const token = nonce();
  await issueState(env, await hash(token), "authkit", undefined, state, codeVerifier);
  ctx.cookies.set(loginName, token, { ...cookie, maxAge: 600 });
  return ctx.redirect(url, 303);
}
export async function finishLogin(ctx: APIContext) {
  const env = ctx.locals.runtime.env;
  const token = ctx.cookies.get(loginName)?.value;
  const params = ctx.url.searchParams;
  ctx.cookies.delete(loginName, cookie);
  const state = token && (await consumeState(env, await hash(token), "authkit", params.get("state") || ""));
  const code = params.get("code");
  if (!state || params.has("error") || !code)
    return jsonError("Sign-in cancelled or expired. Start again.", 400);
  const sdk = authkit(env);
  const { sealedSession, user } = await sdk.authenticateWithCode({
    code,
    codeVerifier: state.verifier,
    session: { sealSession: true, cookiePassword: env.SESSION_PASSWORD },
  });
  if (!sealedSession) return jsonError("Session unavailable.", 503);
  const session = nonce();
  await env.DB.prepare(
    "INSERT INTO workspaces(id,workos_id,created_at) VALUES (?,?,?) ON CONFLICT(workos_id) DO NOTHING",
  )
    .bind(crypto.randomUUID(), user.id, Date.now())
    .run();
  const result = await env.DB.prepare(
    `INSERT INTO sessions(id,workspace_id,sealed,expires)
    SELECT ?,id,?,? FROM workspaces WHERE workos_id=? AND deleting=0`,
  )
    .bind(await hash(session), sealedSession, Date.now() + lifetime * 1000, user.id)
    .run();
  if (!result.meta.changes) return jsonError("Account deletion in progress.", 409);
  ctx.cookies.set(sessionName, session, { ...cookie, maxAge: lifetime });
  return ctx.redirect("/dashboard", 303);
}

// The browser holds only a random handle. WorkOS verifies the sealed JWT on
// every private request. D1 makes local logout immediate even on other isolates.
export async function identify(ctx: APIContext): Promise<Principal | null> {
  const token = ctx.cookies.get(sessionName)?.value;
  if (!token) return null;
  const env = ctx.locals.runtime.env;
  const sessionKey = await hash(token);
  for (let tries = 0; tries < 5; tries++) {
    const row = await env.DB.prepare(
      `SELECT w.id,w.workos_id,s.sealed FROM sessions s JOIN workspaces w
      ON w.id=s.workspace_id WHERE s.id=? AND s.expires>? AND w.deleting=0`,
    )
      .bind(sessionKey, Date.now())
      .first<{ id: string; workos_id: string; sealed: string }>();
    if (!row) return null;
    const session = authkit(env).loadSealedSession({
      sessionData: row.sealed,
      cookiePassword: env.SESSION_PASSWORD,
    });
    const info = await session.authenticate();
    if (info.authenticated && info.user.id === row.workos_id)
      return {
        id: info.user.id,
        email: info.user.email,
        sessionId: info.sessionId,
        sessionKey,
        workspaceId: row.id,
      };
    const lock = await env.DB.prepare(
      "UPDATE sessions SET refreshing=? WHERE id=? AND sealed=? AND refreshing<?",
    )
      .bind(Date.now() + 30000, sessionKey, row.sealed, Date.now())
      .run();
    if (!lock.meta.changes) {
      await new Promise((r) => setTimeout(r, 200 * (tries + 1)));
      continue;
    }
    let refreshed;
    try {
      refreshed = await session.refresh();
    } catch (error) {
      await env.DB.prepare("UPDATE sessions SET refreshing=0 WHERE id=? AND sealed=?")
        .bind(sessionKey, row.sealed)
        .run();
      throw error;
    }
    if (!refreshed.authenticated || !refreshed.sealedSession || refreshed.user.id !== row.workos_id) {
      await env.DB.prepare("DELETE FROM sessions WHERE id=? AND sealed=?").bind(sessionKey, row.sealed).run();
      return null;
    }
    await env.DB.prepare("UPDATE sessions SET sealed=?, refreshing=0 WHERE id=? AND sealed=?")
      .bind(refreshed.sealedSession, sessionKey, row.sealed)
      .run();
  }
  throw new Error("Session refresh pending");
}

export async function logout(ctx: APIContext) {
  const env = ctx.locals.runtime.env;
  const { sessionKey, sessionId } = ctx.locals.user;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE id=?").bind(sessionKey),
    env.DB.prepare("DELETE FROM oauth_states WHERE session=?").bind(sessionKey),
  ]);
  ctx.cookies.delete(sessionName, cookie);
  return authkit(env).getLogoutUrl({ sessionId, returnTo: env.APP_ORIGIN + "/" });
}
