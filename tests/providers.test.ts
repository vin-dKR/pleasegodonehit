import {test, type TestContext} from "node:test";
import assert from "node:assert/strict";
import {authorize, discover, exchange, refresh, revoke, step, canResume, ProviderError,
  type Checkpoint, type Grant, type PostInput, type Destination} from "../src/lib/providers";

const env = {
  APP_ORIGIN: "https://app.example.test", YOUTUBE_CLIENT_ID: "google", YOUTUBE_CLIENT_SECRET: "example",
  META_CLIENT_ID: "meta", META_CLIENT_SECRET: "example", X_CLIENT_ID: "x", X_CLIENT_SECRET: "example",
  TIKTOK_CLIENT_ID: "tiktok", TIKTOK_CLIENT_SECRET: "example", TIKTOK_MODE: "both", TIKTOK_DOMAIN_VERIFIED: "true",
  MEDIA: {get: async (_: string, opts: {range: {offset: number; length:number}}) => ({
    size: 10, arrayBuffer: async () => new Uint8Array(opts.range.length).fill(opts.range.offset).buffer,
  })},
  R2_ACCOUNT_ID: "fixture", R2_BUCKET: "private", R2_ACCESS_KEY_ID: "example-id", R2_SECRET_ACCESS_KEY: "example-key",
} as unknown as Env;
const grant: Grant = { access: "fake-access" };
const channel: Destination = {externalId: "UC123", handle: "@test"};
const clip: PostInput = {
  objectKey: "workspaces/a/fixture.mp4", bytes: 10, media: {width: 720, height: 1280, duration: 20},
  options: {caption: "Test", privacy: "private", title: "A clip", madeForKids: false, synthetic: true, paidPromotion: false},
};
const yt = {items: [{id: "UC123", snippet: {customUrl: "@test"}, status: {longUploadsStatus: "allowed"}}]};
const pages = {data: [{id: "120", name: "Example", access_token: "page-key", tasks: ["CREATE_CONTENT"],
  instagram_business_account: {id: "999", username: "test"}}]};
const dest = {externalId: "120", pageId: "120", pageAccess: "page-key", handle: "Example"};
const ig = {...dest, externalId: "999"};
const reel = {...clip, options: {caption: "Ready", privacy: "public"}};
const tik = {access: "tik", openId: "user", scopes: ["video.upload", "video.publish", "user.info.basic"]};
const creator = {data: {creator_username: "test", max_video_post_duration_sec: 60, privacy_level_options: ["SELF_ONLY", "PUBLIC_TO_EVERYONE"],
  comment_disabled: true, stitch_disabled: false, duet_disabled: false}, error: {code: "ok"}};
const verifier = "v".repeat(64);

type Call = {url: string; init: RequestInit};
function fixture(t: TestContext, ...responses: (object | Error)[]) {
  const calls: Call[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push({url, init});
    const response = responses.shift();
    if (!response) throw new Error("Unexpected request.");
    if (response instanceof Error) throw response;
    return response instanceof Response ? response : Response.json(response);
  });
  t.after(() => assert.equal(responses.length, 0, "unused fixture responses"));
  return calls;
}
const parse = (call: Call) => JSON.parse(String(call.init.body));

test("OAuth uses provider-specific callback, state, authorizations and PKCE", async () => {
  for (const p of ["youtube","instagram","facebook","x","tiktok"] as const) {
    const url = new URL(await authorize(env, p, "state", verifier));
    const q = url.searchParams;
    assert.equal(q.get("redirect_uri"), env.APP_ORIGIN + "/oauth/" + p + "/callback");
    assert.equal(q.get("state"), "state");
    assert(!url.href.includes(verifier) && !q.has("client_secret"));
    if (p === "youtube" || p === "x") {
      assert.equal(q.get("code_challenge_method"), "S256");
      assert.equal(q.get("code_challenge")?.length, 43);
    }
    if (p === "youtube") assert.equal(q.get("prompt"), "select_account consent");
    if (p === "instagram") assert(!q.get("scope")?.includes("pages_manage_posts"));
    if (p === "facebook") assert(!q.get("scope")?.includes("instagram_basic"));
    if (p === "x") assert(q.get("scope")?.split(" ").includes("media"));
  }
});

test("TikTok rotates refresh token, validates scopes and supports revocation", async t => {
  const auth = {access_token: "tok", expires_in: 7200, scope: tik.scopes.join(","), open_id:"user", refresh_token:"r1"};
  const calls = fixture(t, auth, {...auth, refresh_token:"r2"}, {}, {...auth, scope:"user.info.basic"});
  const original = await exchange(env, "tiktok", "code", verifier);
  assert.equal(original.refresh, "r1");
  const rotated = await refresh(env, "tiktok", original);
  assert.equal(rotated.refresh, "r2");
  assert.equal((calls[1]!.init.body as URLSearchParams).get("refresh_token"), "r1");
  await revoke(env, "tiktok", rotated);
  assert(calls[2]?.url.endsWith("oauth/revoke/"));
  await assert.rejects(exchange(env, "tiktok", "code", verifier), {kind: "reconnect"});
  await assert.rejects(refresh(env, "facebook", grant), {kind: "reconnect"});
});

test("YouTube checks the exact channel before attempting insert and never picks a first channel", async t => {
  const calls = fixture(t, {items: [...yt.items,...yt.items]}, yt, {items:[{id:"UC123"}]});
  await assert.rejects(discover(env, "youtube", grant), {kind: "reconnect"});
  let callsCharged = 0;
  const reserve = async () => {callsCharged++};
  await assert.rejects(step(env, "youtube", grant, {...channel, externalId:"UC124"}, clip, {}, false, reserve), {kind:"reconnect"});
  await assert.rejects(step(env, "youtube", grant, channel, {...clip, media:{...clip.media,duration:901}}, {}, false, reserve), {kind:"failed"});
  assert.equal(calls.length, 3);
  assert.equal(callsCharged, 0);
});

test("YouTube resumes from its own offset, reconciles a lost final response and verifies privacy", async t => {
  const session = "https://youtube.googleapis.com/upload/youtube/v3/videos?upload_id=fixture";
  const video = {id:"abc", snippet: {channelId:"UC123"}, status:{uploadStatus:"processed", privacyStatus:"private"}};
  const calls = fixture(t, yt, new Response(null,{headers:{Location:session}}),
    new Response(null,{status:308, headers:{Range:"bytes=0-3"}}), new Error("lost response"),
    {id:"abc"}, {items:[{...video, status:{uploadStatus:"uploaded"}}]}, {items:[video]});
  let charged = 0;
  const next = (cp: Checkpoint = {}, recovery = false) =>
    step(env, "youtube", grant, channel, clip, cp, recovery, async () => {charged++});
  const s = await next();
  assert.equal(s.status, "processing");
  assert.equal(parse(calls[1]!).status.containsSyntheticMedia, true);
  assert.equal(parse(calls[1]!).status.privacyStatus, "private");
  await assert.rejects(next(s.checkpoint), {kind:"retry"});
  assert.equal(new Headers(calls[3]!.init.headers).get("content-range"), "bytes 4-9/10");
  assert.deepEqual([...new Uint8Array(calls[3]!.init.body as ArrayBuffer)], [4,4,4,4,4,4]);
  const accepted = await next(s.checkpoint, true);
  assert.equal(new Headers(calls[4]!.init.headers).get("content-range"), "bytes */10");
  assert.equal(accepted.status, "processing");
  const waiting = await next(accepted.checkpoint);
  assert.equal(waiting.status, "processing");
  const confirmed = await next(waiting.checkpoint);
  assert.equal(confirmed.status, "published");
  assert.equal(confirmed.providerId, "abc");
  assert.equal(charged, 1);
});

test("YouTube distinguishes exhausted project quota, revoked grants, processing failure and unexpected visibility", async t => {
  const video = {id:"abc", snippet:{channelId:channel.externalId}};
  fixture(t, yt, Response.json({error:{errors:[{reason:"quotaExceeded"}]}},{status:403}),
    Response.json({error:"test"},{status:401}),
    {items:[{...video,status:{uploadStatus:"failed"}}]},
    {items:[{...video,status:{uploadStatus:"processed",privacyStatus:"public"}}]});
  const next = (cp: Checkpoint) => step(env, "youtube", grant, channel, clip, cp);
  await assert.rejects(next({}), {kind:"quota"});
  await assert.rejects(next({videoId:"abc"}), {kind:"reconnect"});
  await assert.rejects(next({videoId:"abc"}), {kind:"failed"});
  await assert.rejects(next({videoId:"abc"}), {kind:"ambiguous"});
  await assert.rejects(next({uploadUrl:"https://example.invalid/"}), {kind:"failed"});
});

test("Meta cursor pagination ignores ineligible Pages and never follows token-bearing next URLs", async t => {
  const first = Array.from({length:100}, (_, i) => ({...pages.data[0], id:String(i+1)}));
  const calls = fixture(t, {data:first,paging:{next:"https://example.invalid/?token=unsafe",cursors:{after:"next"}}},
    {data:[...pages.data,{id:"130",tasks:["ANALYZE"]}]}, pages);
  const found = await discover(env, "facebook", grant);
  assert.equal(found.length, 101);
  assert.equal(found.at(-1)?.externalId, "120");
  assert.equal(new URL(calls[1]!.url).searchParams.get("after"), "next");
  assert(calls.every(c => new URL(c.url).hostname === "graph.facebook.com"));
  const accounts = await discover(env, "instagram", grant);
  assert.equal(accounts[0]?.externalId, "999");
  assert.equal(accounts[0]?.pageId, "120");
});

test("Instagram polls its container after an ambiguous commit and never publishes twice", async t => {
  const calls = fixture(t, pages, {id:"600"}, {status_code:"IN_PROGRESS"}, {status_code:"FINISHED"},
    pages, {status_code:"FINISHED"}, new Error("lost response"), {status_code:"FINISHED"}, {status_code:"PUBLISHED"});
  let cp: Checkpoint = {};
  for (let i=0; i<5; i++) {
    const result = await step(env,"instagram",grant,ig,reel,cp);
    assert.equal(result.status,"processing");
    cp = result.checkpoint!;
  }
  assert(cp.verifyOnly);
  const published = await step(env,"instagram",grant,ig,reel,cp);
  assert.equal(published.status,"published");
  assert.equal(calls.filter(c=>c.url.endsWith("/media_publish")).length,1);
});

test("Facebook uses one Page Reel and checks final publication separately from upload success", async t => {
  const uploaded = {status:{uploading_phase:{status:"completed"}, publishing_phase:{status:"not_started"}}};
  const calls = fixture(t, pages, {video_id:"60",upload_url:"https://rupload.facebook.com/video-upload/v27.0/60"},
    {success:true}, uploaded, pages, uploaded, {success:true}, uploaded,
    {status:{publishing_phase:{publish_status:"published"}}});
  let cp: Checkpoint = {};
  for (let i=0; i<5; i++) {
    const result = await step(env,"facebook",grant,dest,reel,cp);
    assert.equal(result.status,"processing");
    cp = result.checkpoint!;
  }
  const result = await step(env,"facebook",grant,dest,reel,cp);
  assert.equal(result.status,"published");
  assert.equal(result.providerId,"60");
  assert.equal((calls[6]!.init.body as URLSearchParams).get("upload_phase"),"finish");
});

test("Facebook uses the crosspost API and never uploads another copy on rejection", async t => {
  const calls = fixture(t, pages, pages, Response.json({error:{code:200}},{status:400}));
  const start = {...reel, options:{...reel.options, crosspost:"987"}};
  const prepared = await step(env,"facebook",grant,dest,start,{});
  assert.equal(canResume("facebook",prepared.checkpoint!),false);
  await assert.rejects(step(env,"facebook",grant,dest,start,prepared.checkpoint!),{kind:"failed"});
  assert(calls[2]!.url.endsWith("/120/videos"));
  assert.equal((calls[2]!.init.body as URLSearchParams).get("crossposted_video_id"),"987");
});

test("TikTok draft waits for creator action and uses signed HTTPS pull delivery", async t => {
  const calls = fixture(t, {data:{publish_id:"draft-01"},error:{code:"ok"}},
    {data:{status:"PROCESSING_DOWNLOAD"}}, {data:{status:"SEND_TO_USER_INBOX"}});
  const draft: PostInput = {...clip, options: {privacy:"draft",caption:"",consent:true,mode:"draft"}};
  const target = {externalId:"user",handle:"@test"};
  const start = await step(env,"tiktok",tik,target,draft,{});
  assert(calls[0]!.url.endsWith("/inbox/video/init/"));
  const payload = parse(calls[0]!);
  assert(!("post_info" in payload));
  assert.equal(payload.source_info.source,"PULL_FROM_URL");
  const signed = new URL(payload.source_info.video_url);
  assert.equal(signed.origin, env.APP_ORIGIN);
  assert.equal(signed.pathname, "/api/pull");
  assert(signed.searchParams.has("proof"));
  assert(!canResume("tiktok",{}));
  assert(canResume("tiktok",start.checkpoint!));
  const processing = await step(env,"tiktok",tik,target,draft,start.checkpoint!,true);
  assert.equal(processing.status,"processing");
  const result = await step(env,"tiktok",tik,target,draft,processing.checkpoint!);
  assert.equal(result.status,"awaiting_creator_action");
  assert.equal(result.providerId,"draft-01");
});

test("TikTok rechecks creator settings, audit state and declarations before Direct Post", async t => {
  const calls = fixture(t, creator, creator, creator, {data:{publish_id:"direct-1"}},
    new Response('{"data":{"status":"PUBLISH_COMPLETE","publicaly_available_post_id":[7812345678998765432]}}'));
  const target = {externalId:"user",handle:"@test"};
  const options: PostInput["options"] = {
    caption:"A clip", privacy:"PUBLIC_TO_EVERYONE", consent:true, mode:"direct", ownBrand:true, synthetic:true,
  };
  const direct = {...clip,options};
  await assert.rejects(step(env,"tiktok",tik,target,direct,{}), {kind:"failed"});
  const audited = {...env,TIKTOK_AUDITED:"true"};
  await assert.rejects(step(audited,"tiktok",tik,target,{...direct,options:{...options,comments:true}},{}), {kind:"failed"});
  const result = await step(audited,"tiktok",tik,target,direct,{});
  assert.equal(parse(calls[3]!).post_info.disable_comment,true);
  assert.equal(parse(calls[3]!).post_info.brand_organic_toggle,true);
  assert.equal(parse(calls[3]!).post_info.is_aigc,true);
  assert.equal(result.status,"processing");
  const done = await step(audited,"tiktok",tik,target,direct,result.checkpoint!);
  assert.equal(done.providerId,"7812345678998765432");
  assert.equal(done.status,"published");
});

test("X requires opt-in, completes upload and processing before a single Post", async t => {
  const owner = {data:{id:"123",username:"sample"}};
  const target = {externalId:"123",handle:"@sample"};
  const calls = fixture(t, owner,{data:{id:"12"}}, new Response(null,{status:204}),
    {data:{id:"12",processing_info:{state:"in_progress",check_after_secs:5}}},
    {data:{id:"12",processing_info:{state:"succeeded"}}},owner,{data:{id:"876"}});
  const post = {...clip,options:{caption:"Ready",privacy:"account",consent:true,paidPromotion:true}};
  await assert.rejects(step(env,"x",grant,target,clip,{}), {kind:"failed"});
  let cp: Checkpoint = {};
  for (let i=0; i<4; i++) {
    const result = await step(env,"x",grant,target,post,cp);
    assert.equal(result.status,"processing");
    cp = result.checkpoint!;
  }
  assert.equal((calls[2]!.init.body as FormData).get("segment_index"),"0");
  assert.equal(canResume("x",cp),false);
  const result = await step(env,"x",grant,target,post,cp);
  assert.equal(result.status,"published");
  assert.equal(parse(calls[6]!).paid_partnership,true);
  assert.equal(parse(calls[6]!).media.media_ids[0],"12");
  await assert.rejects(step(env,"x",grant,target,post,cp,true), {kind:"ambiguous"});
  assert.equal(calls.filter(c=>c.url.endsWith("/tweets")).length,1);
});

test("Provider errors never include an echoed token or fetch URL", async t => {
  fixture(t, Response.json({error:{message: "sensitive",code:190}},{status:400}),
    {data:{id:"123",username:"sample"}}, new Error("unavailable: sensitive"));
  const isSafe = (kind: string) => (e: unknown) =>
    e instanceof ProviderError && e.kind === kind && !e.message.includes("sensitive");
  await assert.rejects(discover(env,"instagram",grant), isSafe("reconnect"));
  await assert.rejects(step(env,"x",grant,{externalId:"123",handle:"@sample"},
    {...clip,options:{caption:"Text",privacy:"account",consent:true}}, {mediaId:"12",commit:true}), isSafe("ambiguous"));
});

test("an expired YouTube deadline permits reconciliation of a lost final PUT but never another chunk", async t => {
  const calls = fixture(t, {id:"confirmed"}, new Response(null,{status:308}));
  const cp = {uploadUrl:"https://youtube.googleapis.com/session",verifyOnly:true};
  const past = {...clip,deadline:Date.now()-1};
  const result = await step(env,"youtube",grant,channel,past,cp,true);
  assert.equal(result.providerId,"confirmed");
  await assert.rejects(step(env,"youtube",grant,channel,past,cp,true), /deadline/i);
  assert.equal(calls.length,2);
  assert(calls.every(c=>new Headers(c.init.headers).get("Content-Range")==="bytes */10"));
});

test("the campaign window is checked before irreversible writes", async t => {
  const calls = fixture(t, yt, {data:{id:"123",username:"example"}}, pages, {status_code:"FINISHED"}, pages, {status:{video_status:"ready"}});
  const past = Date.now()-1;
  await assert.rejects(step(env,"youtube",grant,channel,{...clip,deadline:past},{}), /deadline/i);
  const xPost = {...clip,options:{caption:"test",privacy:"account",consent:true},deadline:past};
  await assert.rejects(step(env,"x",grant,{externalId:"123",handle:"@example"},xPost,{commit:true,mediaId:"1"}), /deadline/i);
  await assert.rejects(step(env,"instagram",grant,ig,{...reel,deadline:past},{container:"1",commit:true}), /deadline/i);
  await assert.rejects(step(env,"facebook",grant,dest,{...reel,deadline:past},{videoId:"1",commit:true}), /deadline/i);
  assert(calls.every(c=>!c.init.method || c.init.method==="GET"));
});

test("a missing or malformed result cannot authorize replay of X, Facebook crossposts or TikTok", async t => {
  const owner = {data:{id:"123",username:"example"}};
  const cases = [new Response(null),{},new Response("not JSON"),new Response(null,{status:502}),{data:{},errors:[{}]}];
  const calls = fixture(t,...cases.flatMap(response=>[owner,response]),pages,{},new Response(null));
  const xPost = {...clip,options:{caption:"test",privacy:"account",consent:true}};
  for (const _ of cases) {
    await assert.rejects(step(env,"x",grant,{externalId:"123",handle:"@example"},xPost,{commit:true,mediaId:"1"}),{kind:"ambiguous"});
  }
  await assert.rejects(step(env,"facebook",grant,dest,{...reel,options:{...reel.options,crosspost:"987"}},{crosspost:true}),{kind:"ambiguous"});
  await assert.rejects(step(env,"tiktok",tik,{externalId:"user",handle:"@example"},{...clip,
    options:{mode:"draft",privacy:"draft",consent:true,caption:""}},{}),{kind:"ambiguous"});
  assert.equal(calls.filter(c=>c.url.endsWith("/tweets")).length,cases.length);
});
