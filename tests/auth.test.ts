import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, {type TestContext} from "node:test";
import { parseEnv } from "node:util";
import type { APIContext } from "astro";
import { authkit, configured, finishLogin, identify, logout, startLogin } from "../src/lib/auth";
import { hash, issueState } from "../src/lib/security";
import { database } from "./d1";

test("the shared environment template contains no credentials", () => {
  const template = new URL("../.dev.vars.example", import.meta.url);
  const entries = parseEnv(readFileSync(template, "utf8"));
  for (const [name, value] of Object.entries(entries)) {
    if (/_(ID|KEY|SECRET|PASSWORD|TOKEN)$/.test(name)) {
      assert.ok(!value, `Keep ${name} in the ignored .dev.vars file only.`);
    }
  }
});

function fixture() {
  const env = {
    APP_ORIGIN: "https://app.example.test",
    WORKOS_CLIENT_ID: "client_fixture",
    WORKOS_API_KEY: "fixture",
    SESSION_PASSWORD: crypto.randomUUID(),
    DB: database(),
  } as Env;
  const values = new Map<string,string>();
  const cookies = {
    get(name: string) { return values.has(name) ? {value:values.get(name)} : undefined; },
    delete(name: string) { values.delete(name); },
    set(name:string, value:string, attrs:Record<string,unknown>) {
      assert.ok(name.startsWith("__Host-"));
      assert.equal(attrs.httpOnly, true);
      assert.equal(attrs.secure, true);
      assert.equal(attrs.sameSite, "lax");
      assert.equal(attrs.path, "/");
      assert.equal(attrs.domain, undefined);
      values.set(name,value);
    },
  };
  const ctx = {
    cookies, locals:{runtime:{env}},
    url:new URL("/auth/login",env.APP_ORIGIN),
    redirect(url:string,status:number) { return new Response(null,{status, headers:{location:url}}); },
  } as unknown as APIContext;
  return {ctx, values, env};
}

async function authorize(ctx:APIContext, signup=false) {
  const reply = await startLogin(ctx,signup);
  assert.equal(reply.status,303);
  const url = new URL(reply.headers.get("location")!);
  const search = url.searchParams;
  assert.equal(search.get("provider"),"authkit");
  assert.equal(search.get("screen_hint"),signup?"sign-up":"sign-in");
  assert.equal(search.get("code_challenge_method"),"S256");
  assert.equal(search.get("redirect_uri"),"https://app.example.test/auth/callback");
  assert.ok(search.get("code_challenge"));
  assert.ok(search.get("state"));
  ctx.url = new URL(search.get("redirect_uri")!);
  ctx.url.searchParams.set("state",search.get("state")!);
  ctx.url.searchParams.set("code","test-code");
  return search.get("code_challenge");
}

// Exercise the Worker SDK's real PKCE, login and logout URLs. Only the
// provider exchange and authenticated user/refresh responses are fixtures.
function fakeWorkOS(t:TestContext, env:Env) {
  t.mock.method(globalThis, "fetch", () => { throw new Error("Live requests are disabled in auth tests."); });
  const prototype = Object.getPrototypeOf(authkit(env));
  const user = {id:"user_fixture",email:"creator@example.test"};
  const state = {challenge:"",refreshes:0,expired:false,deny:false};
  t.mock.method(prototype,"authenticateWithCode",async (request: {
    code:string; codeVerifier:string; session:{cookiePassword:string;sealSession:boolean}
  }) => {
    assert.equal(request.code,"test-code");
    assert.equal(request.session.sealSession,true);
    assert.equal(request.session.cookiePassword,env.SESSION_PASSWORD);
    assert.equal((await hash(request.codeVerifier)).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,""),state.challenge);
    return {user,sealedSession:"initial-seal"};
  });
  t.mock.method(prototype,"loadSealedSession",({sessionData,cookiePassword}:{sessionData:string;cookiePassword:string}) => {
    assert.equal(cookiePassword,env.SESSION_PASSWORD);
    assert.ok(["initial-seal","rotated-seal"].includes(sessionData));
    return {
      async authenticate() {
        if (state.expired && sessionData === "initial-seal") return {authenticated:false};
        return {authenticated:true,user,sessionId:"session_fixture"};
      },
      async refresh() {
        state.refreshes++;
        if (state.deny) return {authenticated:false};
        return {authenticated:true,user,sealedSession:"rotated-seal"};
      },
    };
  });
  return state;
}

test("AuthKit signup and sign-in use PKCE, preserve the workspace and invalidate local access on logout", async t => {
  const {ctx,env,values} = fixture();
  const state = fakeWorkOS(t,env);
  assert.ok(configured(env));
  assert.equal(configured({...env,SESSION_PASSWORD:""}),false);
  assert.equal(await identify(ctx),null);
  state.challenge = (await authorize(ctx,true))!;
  const callback = await finishLogin(ctx);
  assert.equal(callback.headers.get("location"),"/dashboard");
  assert.equal(values.has("__Host-login"),false);
  const handle = values.get("__Host-pgoh")!;
  assert.ok(handle);
  assert.notEqual(handle,"initial-seal");
  const first = await identify(ctx);
  assert.ok(first);
  ctx.locals.user = first;
  await issueState(env,first.sessionKey,"youtube");
  const url = new URL(await logout(ctx));
  assert.equal(url.searchParams.get("return_to"),env.APP_ORIGIN+"/");
  assert.equal(url.searchParams.get("session_id"),"session_fixture");
  assert.equal(values.size,0);
  assert.equal(await env.DB.prepare("SELECT count(*) AS n FROM oauth_states").first("n"),0);
  values.set("__Host-pgoh",handle);
  assert.equal(await identify(ctx),null);
  state.challenge = (await authorize(ctx))!;
  await finishLogin(ctx);
  assert.equal((await identify(ctx))?.workspaceId,first.workspaceId);
  assert.notEqual(values.get("__Host-pgoh"),handle);
});

test("cancelled, expired and replayed AuthKit callbacks cannot create sessions", async t => {
  const {ctx,env,values} = fixture();
  fakeWorkOS(t,env);
  await authorize(ctx);
  const cookie = values.get("__Host-login")!;
  ctx.url.searchParams.set("error","access_denied");
  assert.equal((await finishLogin(ctx)).status,400);
  values.set("__Host-login",cookie);
  ctx.url.searchParams.delete("error");
  assert.equal((await finishLogin(ctx)).status,400);
  await authorize(ctx);
  await env.DB.prepare("UPDATE oauth_states SET expires=0").run();
  assert.equal((await finishLogin(ctx)).status,400);
  assert.equal(await env.DB.prepare("SELECT count(*) AS n FROM sessions").first("n"),0);
});

test("concurrent AuthKit refreshes rotate once and retain the verified identity", async t => {
  const {ctx,env} = fixture();
  const state = fakeWorkOS(t,env);
  state.challenge = (await authorize(ctx))!;
  await finishLogin(ctx);
  state.expired = true;
  const [first,second] = await Promise.all([identify(ctx),identify(ctx)]);
  assert.ok(first?.workspaceId);
  assert.deepEqual(first,second);
  assert.equal(state.refreshes,1);
  assert.equal(await env.DB.prepare("SELECT sealed FROM sessions").first("sealed"),"rotated-seal");
});

test("a denied refresh removes the local session", async t => {
  const {ctx,env} = fixture();
  const state = fakeWorkOS(t,env);
  state.challenge = (await authorize(ctx))!;
  await finishLogin(ctx);
  state.expired = state.deny = true;
  assert.equal(await identify(ctx),null);
  assert.equal(await identify(ctx),null);
  assert.equal(state.refreshes,1);
  assert.equal(await env.DB.prepare("SELECT count(*) AS n FROM sessions").first("n"),0);
});

test("account deletion invalidates all local sessions before durable cleanup of only that workspace", async t => {
  const {ctx,env} = fixture();
  const {requestDeletion,purge} = await import("../src/lib/deletion");
  const state = fakeWorkOS(t,env);
  state.challenge = (await authorize(ctx))!;
  await finishLogin(ctx);
  const first = await identify(ctx);
  assert.ok(first);
  await issueState(env,first.sessionKey,"instagram");
  state.challenge = (await authorize(ctx))!;
  await finishLogin(ctx);
  const ws = first.workspaceId;
  const db = env.DB;
  await db.prepare("INSERT INTO workspaces(id,workos_id,created_at) VALUES ('other','other-user',0)").run();
  for (const id of [ws,"other"]) {
    await db.prepare("INSERT INTO drafts(id,workspace_id,object_key,name,bytes,status,created_at,updated_at) VALUES(?,?,?,?,1,'ready',0,0)")
      .bind(id,id,id+"/clip","demo.mp4").run();
  }
  assert.equal(await db.prepare("SELECT count(*) AS n FROM sessions").first("n"),2);
  await requestDeletion(env,ws);
  assert.equal(await identify(ctx),null);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM sessions").first("n"),0);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM oauth_states").first("n"),0);
  const removed: string[] = [];
  env.MEDIA = {delete: async (keys:string[]) => { removed.push(...keys); }} as R2Bucket;
  let unavailable = true;
  const deletedUsers: string[] = [];
  t.mock.method(Object.getPrototypeOf(authkit(env)), "deleteUser", async (id:string) => {
    if (unavailable) throw new Error("fixture unavailable");
    deletedUsers.push(id);
  });
  await purge(env);
  assert.equal(await db.prepare("SELECT deleting FROM workspaces WHERE id=?").bind(ws).first("deleting"),1);
  unavailable = false;
  await purge(env);
  assert.deepEqual(deletedUsers,["user_fixture"]);
  assert.deepEqual(removed,[ws+"/clip"]);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM workspaces").first("n"),1);
  assert.equal(await db.prepare("SELECT object_key FROM drafts").first("object_key"),"other/clip");
});
