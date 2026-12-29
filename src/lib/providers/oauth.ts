import type { PlatformKey } from "../platforms";
import { api, bearer, fail, type Grant } from "./shared";

const googleScopes = ["youtube.readonly", "youtube.upload"].map(scope => "https://www.googleapis.com/auth/" + scope);
const pageScopes = ["pages_show_list", "pages_read_engagement"];
const xRoot = "https://api.x.com/2/oauth2/";
const tikRoot = "https://open.tiktokapis.com/v2/oauth/";
const googleRoot = "https://oauth2.googleapis.com/";

function metaVersion(env: Env) {
  return env.META_VERSION || "v27.0";
}

export function graph(env: Env) {
  return "https://graph.facebook.com/" + metaVersion(env) + "/";
}

export function tikScopes(env: Env) {
  const scopes = ["user.info.basic"];
  if (env.TIKTOK_MODE === "both" || env.TIKTOK_MODE === "direct") scopes.push("video.publish");
  if (env.TIKTOK_MODE === "both" || env.TIKTOK_MODE === "draft") scopes.push("video.upload");
  if (scopes.length === 1) fail("failed", "Enable a reviewed TikTok publishing mode first.");
  return scopes;
}

function settings(env: Env, p: PlatformKey) {
  switch (p) {
    case "youtube":
      return {
        id: env.YOUTUBE_CLIENT_ID, secret: env.YOUTUBE_CLIENT_SECRET, scopes: googleScopes,
        authorize: "https://accounts.google.com/o/oauth2/v2/auth", token: googleRoot + "token",
      };
    case "x":
      return {
        id: env.X_CLIENT_ID, secret: env.X_CLIENT_SECRET,
        scopes: ["users.read", "tweet.read", "media", "tweet.write", "offline.access"],
        authorize: "https://x.com/i/oauth2/authorize", token: xRoot + "token",
      };
    case "tiktok":
      return {
        id: env.TIKTOK_CLIENT_ID, secret: env.TIKTOK_CLIENT_SECRET, scopes: tikScopes(env),
        authorize: "https://www.tiktok.com/v2/auth/authorize/", token: tikRoot + "token/",
      };
    case "facebook":
    case "instagram":
      return {
        id: env.META_CLIENT_ID, secret: env.META_CLIENT_SECRET,
        scopes: p === "facebook" ? [...pageScopes, "pages_manage_posts"] : [...pageScopes, "instagram_basic", "instagram_content_publish"],
        authorize: "https://www.facebook.com/" + metaVersion(env) + "/dialog/oauth",
        token: graph(env) + "oauth/access_token",
      };
  }
}

function config(env: Env, p: PlatformKey) {
  const {id, secret, ...rest} = settings(env, p);
  if (!id || !secret || !env.APP_ORIGIN) fail("failed", "Publishing credentials have not been configured.");
  return {...rest, id, secret, redirect_uri: env.APP_ORIGIN + "/oauth/" + p + "/callback"};
}

async function pkce(verifier: string) {
  if (!/^[a-zA-Z0-9._~-]{43,128}$/.test(verifier)) fail("failed", "Invalid OAuth verifier.");
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(hash))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function authorize(env: Env, p: PlatformKey, state: string, verifier: string) {
  const {id, authorize, scopes, redirect_uri} = config(env, p);
  const params = new URLSearchParams({
    [p === "tiktok" ? "client_key" : "client_id"]: id, state, redirect_uri, response_type: "code",
    scope: scopes.join(p === "tiktok" || p === "instagram" || p === "facebook" ? "," : " "),
  });
  if (p === "youtube" || p === "x") {
    params.set("code_challenge_method", "S256");
    params.set("code_challenge", await pkce(verifier));
  }
  if (p === "youtube") {
    params.set("access_type", "offline");
    params.set("prompt", "select_account consent");
  }
  if (p === "facebook" || p === "instagram") params.set("auth_type", "rerequest");
  return authorize + "?" + params.toString().replaceAll("+", "%20");
}

function basic(id: string, secret: string) {
  return { Authorization: "Basic " + btoa(id + ":" + secret) };
}

function form(body: Record<string, string>, headers?: Record<string, string>): RequestInit {
  return {method: "POST", headers, body: new URLSearchParams(body)};
}

async function tokens(env: Env, p: PlatformKey, fields: Record<string, string>, current?: Grant): Promise<Grant> {
  const {id, secret, token, scopes} = config(env, p);
  const result = await api(token, p === "x" ? form(fields, basic(id, secret))
    : form({...fields, [p === "tiktok" ? "client_key" : "client_id"]: id, client_secret: secret}));
  if (!result.access_token) fail("reconnect", "Reconnect to restore publishing access.");
  let granted: string[] | undefined = result.scope?.split(/[ ,]+/) ?? current?.scopes;
  let access = result.access_token;
  let lifetime = result.expires_in;
  if (p === "facebook" || p === "instagram") {
    // Exchange the short-lived code grant once. Long-lived user tokens require
    // a new interactive login on expiry. Never put client secrets in URLs.
    const extended = await api(token, form({
      client_id: id, client_secret: secret, grant_type: "fb_exchange_token", fb_exchange_token: access,
    }));
    if (!extended.access_token) fail("reconnect", "Meta did not grant extended access.");
    access = extended.access_token;
    lifetime = extended.expires_in;
    const info = await api(graph(env) + "me/permissions?limit=100", {headers: bearer(access)});
    granted = info.data?.filter((r: {status:string}) => r.status === "granted").map((r: {permission:string}) => r.permission);
  }
  if (!granted || !scopes.every(s => granted.includes(s))) {
    fail("reconnect", "Required permissions were declined. Reconnect and grant access for this publishing mode.");
  }
  const refresh = result.refresh_token || current?.refresh;
  if (p !== "facebook" && p !== "instagram" && !refresh)
    fail("reconnect", "Offline access was not granted. Reconnect and approve offline access.");
  if (!(Number(lifetime) > 0)) fail("reconnect", "Missing token lifetime. Reconnect the account.");
  const openId = result.open_id || current?.openId;
  if (p === "tiktok" && (!openId || (current?.openId && current.openId !== openId)))
    fail("reconnect", "TikTok did not confirm the same creator.");
  return {
    access, scopes: granted, refresh, openId, expires: Date.now() + Number(lifetime) * 1000,
    refreshExpires: result.refresh_expires_in ? Date.now() + Number(result.refresh_expires_in) * 1000 : current?.refreshExpires,
  };
}

export async function exchange(env: Env, p: PlatformKey, code: string, verifier: string) {
  const {redirect_uri} = config(env, p);
  const fields: Record<string, string> = {code, redirect_uri};
  if (p !== "facebook" && p !== "instagram") fields.grant_type = "authorization_code";
  if (p === "youtube" || p === "x") fields.code_verifier = verifier;
  return tokens(env, p, fields);
}

export async function refresh(env: Env, p: PlatformKey, current: Grant) {
  if (p === "facebook" || p === "instagram" || !current.refresh || (current.refreshExpires && current.refreshExpires <= Date.now()))
    fail("reconnect", "Publishing authorization expired. Please reconnect.");
  return tokens(env, p, {grant_type: "refresh_token", refresh_token: current.refresh}, current);
}

// Remote revocation can affect multiple authorizations. Only call when the
// owning app grant can be released, never for a single Page of a shared grant.
export async function revoke(env: Env, p: PlatformKey, grant: Grant): Promise<void> {
  const {id, secret} = config(env, p);
  switch (p) {
    case "youtube":
      await api(googleRoot + "revoke", form({token: grant.refresh || grant.access}));
      return;
    case "x":
      await api(xRoot + "revoke", form({token: grant.refresh || grant.access,
        token_type_hint: grant.refresh ? "refresh_token" : "access_token"}, basic(id, secret)));
      return;
    case "tiktok":
      await api(tikRoot + "revoke/", form({client_key: id, client_secret: secret, token: grant.access}));
      return;
    default:
      await api(graph(env) + "me/permissions", {method: "DELETE", headers: bearer(grant.access)});
  }
}
