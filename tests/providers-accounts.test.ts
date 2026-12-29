import assert from "node:assert/strict";
import { test } from "node:test";
import type { APIContext } from "astro";
import { authorization, connect, disconnect, listAccounts } from "../src/lib/accounts";
import { logout } from "../src/lib/auth";
import { refreshProfiles } from "../src/lib/providers/freshness";
import { consumeState, issueState } from "../src/lib/security";
import { workspace } from "../src/lib/workspace";
import { GET as callback } from "../src/pages/oauth/[provider]/callback";
import { database } from "./d1";

const owner: Principal = {
  id: "workos-1", workspaceId: "ws-1", sessionId: "session-1", sessionKey: "state-key-1", email: "a@example.test",
};
const other: Principal = {
  id: "workos-2", workspaceId: "ws-2", sessionId: "session-2", sessionKey: "state-key-2", email: "b@example.test",
};
const grant = {access: "fixture-grant-secret", refresh: "fixture-refresh-secret"};
const ws = owner.workspaceId;

async function setup() {
  const DB = database();
  for (const p of [owner,other]) {
    await DB.prepare("INSERT INTO workspaces(id,workos_id,created_at) VALUES (?,?,?)")
      .bind(p.workspaceId,p.id,Date.now()).run();
  }
  return {
    DB, APP_ORIGIN:"https://app.example.test", GRANT_KEY:btoa("g".repeat(32)),
    YOUTUBE_CLIENT_ID:"google", YOUTUBE_CLIENT_SECRET:"example", YOUTUBE_PROJECT:"project",
    META_CLIENT_ID:"meta", META_CLIENT_SECRET:"example", FACEBOOK_ENABLED:"true", INSTAGRAM_ENABLED:"true",
    X_CLIENT_ID:"x", X_CLIENT_SECRET:"example", X_WRITE_COST:"fixture",
    TIKTOK_CLIENT_ID:"tiktok", TIKTOK_CLIENT_SECRET:"example", TIKTOK_MODE:"both", TIKTOK_DOMAIN_VERIFIED:"true",
    WORKOS_API_KEY:"sk_test_fixture", WORKOS_CLIENT_ID:"client_fixture",
  } as unknown as Env;
}

test("100 individual YouTube grants reconnect by channel ID with stable workspace identities", async () => {
  const env = await setup();
  for (let i=1; i<=100; i++) {
    await connect(env,ws,"youtube",{...grant,access:grant.access+i},[{externalId:"UC"+i,handle:"@creator"+i}]);
  }
  const before = await listAccounts(env,ws);
  assert.equal(before.length,100);
  const last = before.find(a=>a.handle==="@creator100")!;
  assert(last);
  await env.DB.prepare("UPDATE destinations SET group_name='Clients' WHERE id=?").bind(last.id).run();
  await connect(env,ws,"youtube",{access:"replacement"},[{externalId:"UC100",handle:"@last"}]);
  const after = await listAccounts(env,ws);
  assert.equal(after.length,100);
  assert.equal(after.find(a=>a.handle==="@last")?.id,last.id);
  assert.equal(after.find(a=>a.id===last.id)?.group,"Clients");
  assert.equal((await authorization(env,ws,last.id)).grant.access,"replacement");
  assert.equal(await env.DB.prepare("SELECT count(*) n FROM grants").first("n"),100);
  assert.equal(await env.DB.prepare("SELECT count(*) n FROM upload_quota").first("n"),0);
  const fresh = await workspace(env, other, new URLSearchParams());
  assert.deepEqual(fresh.accounts,[]);
  assert.deepEqual(fresh.jobs,[]);
  assert.deepEqual(fresh.drafts,[]);
  assert.deepEqual(fresh.usage,{published:0,pending:0,drafts:0,bytes:0});
  await assert.rejects(authorization(env,other.workspaceId,last.id), {kind:"reconnect"});
  await assert.rejects(disconnect(env,other.workspaceId,last.id), {status:404});
  await connect(env,other.workspaceId,"youtube",{access:"other-owner"},[{externalId:"UC100",handle:"@last"}]);
  const otherAccount = (await listAccounts(env,other.workspaceId))[0]!;
  assert.notEqual(otherAccount.id,last.id);
  assert.equal((await authorization(env,other.workspaceId,otherAccount.id)).grant.access,"other-owner");
  assert.equal((await authorization(env,ws,last.id)).grant.access,"replacement");
});

test("multiple destinations on every other network stay isolated, even with reused external IDs", async () => {
  const env = await setup();
  for (const provider of ["facebook","instagram","tiktok","x"] as const) {
    for (let i=0;i<2;i++) {
      await connect(env,ws,provider,grant,[{externalId:String(i),handle:"@"+provider+i}]);
    }
  }
  const accounts = await listAccounts(env,ws);
  assert.equal(accounts.length,8);
  for (const account of accounts) {
    const accountGrant = await authorization(env,ws,account.id);
    assert.equal(accountGrant.destination.handle,account.handle);
    assert.equal(accountGrant.provider,account.provider);
    await assert.rejects(authorization(env,other.workspaceId,account.id), {kind:"reconnect"});
  }
});

test("shared Page grant stays encrypted and usable after sibling disconnect, which cancels its pending jobs", async t => {
  const env = await setup();
  const network = t.mock.method(globalThis, "fetch", async () => { throw new Error("unexpected request"); });
  const items = Array.from({length:201}, (_,i) => ({
    externalId:String(i),handle:"Page "+i,pageId:String(i),pageAccess:"page-secret-"+i,
    avatar:"https://example.test/private?access_token=token",
  }));
  await connect(env,ws,"facebook",grant,items);
  const result = await workspace(env,owner,new URLSearchParams());
  assert.equal(result.accounts.length,201);
  assert(result.accounts.every(a=>a.avatar===null));
  const [first,second] = result.accounts;
  assert(first && second);
  const rows = await env.DB.prepare("SELECT secret,details FROM grants JOIN destinations ON grants.id=grant_id").all();
  assert(!JSON.stringify(rows.results).includes("page-secret-"));
  assert(!JSON.stringify(rows.results).includes(grant.access));
  assert(!JSON.stringify(result).includes(grant.refresh));
  assert(!JSON.stringify(result).includes("page-secret-"));
  await env.DB.prepare(`INSERT INTO drafts(id,workspace_id,object_key,name,bytes,status,created_at,updated_at)
    VALUES ('draft',?,'key','clip',5,'ready',1,1)`).bind(ws).run();
  await env.DB.prepare(`INSERT INTO batches(id,workspace_id,request_key,digest,draft_id,revision,snapshot,created_at)
    VALUES ('batch',?,'request','hash','draft',1,'{}',1)`).bind(ws).run();
  for (const account of [first,second]) {
    await env.DB.prepare(`INSERT INTO jobs(id,workspace_id,batch_id,destination,provider,fingerprint,dedup,status,
      scheduled_at,defer,due,created_at,updated_at) VALUES (?,?,'batch',?,'facebook','clip',?,'scheduled',5,0,5,1,1)`)
      .bind(account.id,ws,account.id,account.id).run();
  }
  await disconnect(env,ws,first.id);
  assert.equal(network.mock.callCount(),0);
  assert.equal((await listAccounts(env,ws)).length,200);
  assert.equal(await env.DB.prepare("SELECT status FROM jobs WHERE destination=?").bind(first.id).first("status"),"cancelled");
  assert.equal(await env.DB.prepare("SELECT status FROM jobs WHERE destination=?").bind(second.id).first("status"),"scheduled");
  assert.equal((await authorization(env,ws,second.id)).grant.access,grant.access);
  await assert.rejects(authorization(env,ws,first.id), {kind:"reconnect"});
});

test("expired Meta access requires reconnect, while a revoked refresh grant marks the account", async t => {
  const env = await setup();
  await connect(env,ws,"facebook",{...grant,expires:1},[{externalId:"12",handle:"Page"}]);
  await connect(env,ws,"youtube",{...grant,expires:1},[{externalId:"abc",handle:"Channel"}]);
  const requests = t.mock.method(globalThis,"fetch",async () => Response.json({error:"invalid_grant"},{status:400}));
  for (const item of await listAccounts(env,ws)) {
    await assert.rejects(authorization(env,ws,item.id),{kind:"reconnect"});
  }
  assert.equal(requests.mock.callCount(),1);
  assert((await listAccounts(env,ws)).every(item=>item.status==="needs_reconnect"));
});

test("OAuth callback rejects provider or session mismatches, expiry, cancellation and replay", async t => {
  const env = await setup();
  const requests = t.mock.method(globalThis,"fetch",async () => {throw new Error("unexpected request")});
  const auth = await issueState(env,owner.sessionKey,"youtube","draft");
  const receive = async (user: Principal,provider: string,query: string) => callback({
    locals: {runtime:{env},user}, params:{provider},
    url:new URL(env.APP_ORIGIN+"/oauth/"+provider+"/callback?state="+auth.state+"&"+query),
    redirect:(url:string,status:number)=>new Response(null,{status,headers:{Location:url}}),
  } as unknown as APIContext);
  assert.equal((await receive(other,"youtube","code=fake")).status,400);
  assert.equal((await receive(owner,"x","code=fake")).status,400);
  const cancelled = await receive(owner,"youtube","error=access_denied");
  assert.equal(cancelled.status,303);
  const location = new URL(cancelled.headers.get("Location")!,env.APP_ORIGIN);
  assert.match(location.searchParams.get("notice")!,/cancelled/i);
  assert.equal(location.searchParams.get("draft"),"draft");
  assert.equal((await receive(owner,"youtube","code=fake")).status,400);
  await issueState(env,owner.sessionKey,"youtube",undefined,auth.state);
  await env.DB.prepare("UPDATE oauth_states SET expires=1").run();
  assert.equal((await receive(owner,"youtube","code=fake")).status,400);
  assert.equal(requests.mock.callCount(),0);
  assert.deepEqual(await listAccounts(env,ws),[]);
});

test("logout invalidates only its own session and in-progress connections", async () => {
  const env = await setup();
  const state = await issueState(env,owner.sessionKey,"youtube");
  const otherState = await issueState(env,other.sessionKey,"youtube");
  for (const p of [owner,other]) {
    await env.DB.prepare("INSERT INTO sessions(id,workspace_id,sealed,expires) VALUES (?,?,?,?)")
      .bind(p.sessionKey,p.workspaceId,"test-session",Date.now()+60000).run();
  }
  let cleared = "";
  const result = await logout({locals:{user:owner,runtime:{env}},cookies:{delete:(name:string)=>{cleared=name;}}} as unknown as APIContext);
  assert.equal(cleared,"__Host-pgoh");
  assert.equal(new URL(result).searchParams.get("return_to"),env.APP_ORIGIN+"/");
  assert.equal(await consumeState(env,owner.sessionKey,"youtube",state.state),null);
  assert(await consumeState(env,other.sessionKey,"youtube",otherState.state));
  assert.equal(await env.DB.prepare("SELECT id FROM sessions").first("id"),other.sessionKey);
});

const day = 86_400_000;
const ytProfile = {externalId:"UC100",handle:"@original", avatar:"https://example.test/avatar"};

test("scheduled YouTube data refresh checks the true channel without spending upload quota", async t => {
  const env = await setup();
  await connect(env,ws,"youtube",grant,[ytProfile]);
  const start = Date.now(), now = start+26*day;
  const requests = t.mock.method(globalThis,"fetch",async () => Response.json({items:[{
    id:"UC100",snippet:{customUrl:"@renamed",thumbnails:{default:{url:"https://example.test/new"}}},
    status:{longUploadsStatus:"allowed"},
  }]}));
  await refreshProfiles(env,start+24*day);
  assert.equal(requests.mock.callCount(),0);
  await refreshProfiles(env,now);
  await refreshProfiles(env,now+day);
  assert.equal(requests.mock.callCount(),1);
  const account = (await listAccounts(env,ws))[0]!;
  assert.equal(account.handle,"@renamed");
  assert.equal(account.avatar,"https://example.test/new");
  assert.equal((await authorization(env,ws,account.id)).destination.longUploads,true);
  assert.equal(await env.DB.prepare("SELECT count(*) n FROM upload_quota").first("n"),0);
});

test("YouTube revocation clears cached details and result links without deleting history", async t => {
  const env = await setup();
  await connect(env,ws,"youtube",grant,[ytProfile]);
  const account = (await listAccounts(env,ws))[0]!;
  await env.DB.prepare(`INSERT INTO drafts(id,workspace_id,object_key,name,bytes,status,created_at,updated_at)
    VALUES ('draft',?,'key','clip',5,'ready',1,1)`).bind(ws).run();
  await env.DB.prepare(`INSERT INTO batches(id,workspace_id,request_key,digest,draft_id,revision,snapshot,created_at)
    VALUES ('batch',?,'request','hash','draft',1,'{}',1)`).bind(ws).run();
  const now = Date.now()+26*day;
  await env.DB.prepare(`INSERT INTO jobs(id,workspace_id,batch_id,destination,provider,fingerprint,dedup,status,
      scheduled_at,defer,due,created_at,updated_at,provider_id,url)
      VALUES ('job',?,'batch',?,'youtube','clip','original','published',5,0,5,1,?,'video','https://example.test/watch')`)
    .bind(ws,account.id,now).run();
  t.mock.method(globalThis,"fetch",async () => Response.json({error:"invalid_grant"},{status:401}));
  await refreshProfiles(env,now);
  const expired = (await listAccounts(env,ws))[0]!;
  assert.equal(expired.status,"needs_reconnect");
  assert.notEqual(expired.handle,"@original");
  assert.equal(expired.avatar,null);
  assert.equal(await env.DB.prepare("SELECT details FROM destinations").first("details"),null);
  assert.deepEqual(await env.DB.prepare("SELECT status,provider_id,url FROM jobs").first(),
    {status:"published",provider_id:null,url:null});
  await connect(env,ws,"youtube",grant,[ytProfile]);
  assert.equal((await listAccounts(env,ws))[0]?.id,account.id);
});

test("YouTube retries transient profile errors and requires reconnection before stale data reaches day 30", async t => {
  const env = await setup();
  await connect(env,ws,"youtube",grant,[ytProfile]);
  const start = Date.now();
  t.mock.method(globalThis,"fetch",async () => Response.json({error:"retry"},{status:503}));
  await refreshProfiles(env,start+26*day);
  assert.equal((await listAccounts(env,ws))[0]?.status,"active");
  await refreshProfiles(env,start+29*day);
  assert.equal((await listAccounts(env,ws))[0]?.status,"needs_reconnect");
});

test("overdue profiles are cleared even when a backlog exceeds the cron lookup limit", async t => {
  const env = await setup();
  for (let i=0;i<6;i++) await connect(env,ws,"youtube",grant,[{...ytProfile,externalId:"UC"+i}]);
  const requests = t.mock.method(globalThis,"fetch",async () => Response.json({error:"retry"},{status:503}));
  await refreshProfiles(env,Date.now()+30*day);
  assert.equal(requests.mock.callCount(),4);
  const profiles = await listAccounts(env,ws);
  assert(profiles.every(item=>item.status==="needs_reconnect" && !item.avatar && item.handle!==ytProfile.handle));
});

test("an in-flight channel check cannot undo a reconnect", async t => {
  const env = await setup();
  await connect(env,ws,"youtube",grant,[ytProfile]);
  t.mock.method(globalThis,"fetch",async () => {
    await connect(env,ws,"youtube",{access:"rotated"},[{...ytProfile,handle:"@new"}]);
    return Response.json({items:[{id:ytProfile.externalId,snippet:{customUrl:"@old"}}]});
  });
  await refreshProfiles(env,Date.now()+26*day);
  const [fresh] = await listAccounts(env,ws);
  assert.equal(fresh?.handle,"@new");
  assert.equal((await authorization(env,ws,fresh!.id)).grant.access,"rotated");
});

test("the Google publishing callback binds its own verified channel and consumes the code once", async t => {
  const env = await setup();
  const state = await issueState(env,owner.sessionKey,"youtube");
  const calls: {url:string,init:RequestInit}[] = [];
  t.mock.method(globalThis,"fetch",async (url:string,init:RequestInit) => {
    calls.push({url,init});
    return url.endsWith("/token")
      ? Response.json({access_token:grant.access,refresh_token:grant.refresh,expires_in:3600,
        scope:"https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly"})
      : Response.json({items:[{id:"UC-separate",snippet:{customUrl:"@different-google-user"}}]});
  });
  const receive = async () => callback({
    locals:{runtime:{env},user:owner},params:{provider:"youtube"},
    url:new URL(env.APP_ORIGIN+"/oauth/youtube/callback?state="+state.state+"&code=fixture"),
    redirect:(url:string,status:number)=>new Response(null,{status,headers:{Location:url}}),
  } as unknown as APIContext);
  const success = await receive();
  assert.equal(success.status,303);
  assert.equal((await receive()).status,400);
  assert.equal(calls.length,2);
  assert.equal((calls[0]!.init.body as URLSearchParams).get("code_verifier"),state.verifier);
  assert.equal(new URL(calls[1]!.url).searchParams.get("mine"),"true");
  const data = await workspace(env,owner,new URLSearchParams());
  assert.equal(data.email,owner.email);
  assert.equal(data.accounts[0]?.handle,"@different-google-user");
  assert.equal(data.jobs.length,0);
  assert.equal(data.quota.remaining,100);
  assert(!JSON.stringify(data).includes(grant.access));
  assert(!success.headers.get("Location")?.includes(grant.refresh));
  const auth = await authorization(env,ws,data.accounts[0]!.id);
  assert.equal(auth.destination.externalId,"UC-separate");
});

test("racing access requests rotate a TikTok grant exactly once and preserve the replacement", async t => {
  const env = await setup();
  const scopes = ["user.info.basic","video.upload","video.publish"];
  await connect(env,ws,"tiktok",{...grant,openId:"creator",scopes,expires:1},[{externalId:"creator",handle:"@name"}]);
  const account = (await listAccounts(env,ws))[0]!;
  const calls = t.mock.method(globalThis,"fetch",async () => Response.json({
    access_token:"replacement", refresh_token:"new-refresh", expires_in:3600, open_id:"creator", scope:scopes.join(","),
  }));
  const race = await Promise.allSettled([authorization(env,ws,account.id),authorization(env,ws,account.id)]);
  assert(race.some(r => r.status==="fulfilled"));
  assert(race.every(r=>r.status==="fulfilled" || r.reason.kind==="retry"));
  assert.equal((await authorization(env,ws,account.id)).grant.refresh,"new-refresh");
  assert.equal(calls.mock.callCount(),1);
});
