import test from "node:test";
import assert from "node:assert/strict";
import { connect, listAccounts, disconnect } from "../src/lib/accounts";
import { runDistribution, saveDraft } from "../src/lib/distribute";
import { workspace } from "../src/lib/workspace";
import { dispatch, updateJob } from "../src/lib/outbox";
import { capacity, pacificDay, reserveUpload, QuotaWait } from "../src/lib/quota";
import { ProviderError } from "../src/lib/providers";
import { requestDeletion, purge } from "../src/lib/deletion";
import { authkit } from "../src/lib/auth";
import { consume } from "../worker/consume";
import { database } from "./d1";
import type { Content, Options } from "../src/lib/contracts";
import { YOUTUBE_CHANNELS_PER_CLIP, type PlatformKey } from "../src/lib/platforms";

const uuid = () => crypto.randomUUID();
const yt: Options = {
  caption: "Creator footage",
  title: "One take",
  privacy: "private",
  madeForKids: false,
  synthetic: false,
  paidPromotion: false,
};
const tw: Options = { caption: "My new clip", privacy: "account", consent: true, xCost: "fixture price" };
const meta: Options = { caption: "An original reel", privacy: "public" };
const media = {
  width: 720,
  height: 1280,
  fps: 30,
  duration: 22,
  videoBitrate: 2000000,
  audio: null,
  fastStart: true,
  mime: "video/mp4",
  codec: "h264",
};
const ws = uuid();
function fixture() {
  const sent: string[] = [];
  const objects = new Map<string, unknown>();
  const env = {
    APP_ORIGIN: "https://app.example.test",
    DB: database(),
    GRANT_KEY: btoa("a".repeat(32)),
    YOUTUBE_CLIENT_ID: "test",
    YOUTUBE_CLIENT_SECRET: "test",
    YOUTUBE_PROJECT: "one",
    X_CLIENT_ID: "test",
    X_CLIENT_SECRET: "test",
    X_WRITE_COST: "fixture price",
    META_CLIENT_ID: "test",
    META_CLIENT_SECRET: "test",
    FACEBOOK_ENABLED: "true",
    INSTAGRAM_ENABLED: "true",
    TIKTOK_CLIENT_ID: "test",
    TIKTOK_CLIENT_SECRET: "test",
    TIKTOK_MODE: "both",
    TIKTOK_DOMAIN_VERIFIED: "true",
    WORKOS_CLIENT_ID: "client_fixture",
    WORKOS_API_KEY: "fixture",
    MEDIA: {
      head: async (key: string) => objects.get(key),
      get: async () => ({ size: 10, arrayBuffer: async () => new ArrayBuffer(10) }),
      delete: async (keys: string[]) => keys.forEach((k) => objects.delete(k)),
    },
    PUBLISH: {
      sendBatch: async (items: { body: { id: string } }[]) => items.forEach((i) => sent.push(i.body.id)),
      send: async ({ id }: { id: string }) => sent.push(id),
    },
  } as unknown as Env;
  const db = env.DB;
  async function user(owner = ws) {
    await db
      .prepare("INSERT INTO workspaces(id,workos_id,created_at) VALUES(?,?,1)")
      .bind(owner, "user_" + owner)
      .run();
  }
  async function link(p: PlatformKey, external = uuid() as string, owner = ws) {
    await connect(
      env,
      owner,
      p,
      { access: "private", openId: external, scopes: ["video.upload", "video.publish"] },
      [{ externalId: external, handle: "@" + external }],
    );
    return (await listAccounts(env, owner)).find((a) => a.handle === "@" + external)!.id;
  }
  async function clip(
    targets: Content["targets"],
    params: Partial<Content> = {},
    owner = ws,
    fingerprint = uuid() as string,
  ) {
    const id = uuid(),
      name = "test.mp4",
      now = Date.now(),
      path = owner + "/" + id;
    objects.set(path, { etag: fingerprint, size: 10, customMetadata: { draft: id } });
    await db
      .prepare(
        `INSERT INTO drafts(id,workspace_id,object_key,name,bytes,status,media,fingerprint,created_at,updated_at)
      VALUES(?,?,?,?,10,'ready',?,?,?,?)`,
      )
      .bind(id, owner, path, name, JSON.stringify(media), fingerprint, now, now)
      .run();
    const content: Content = {
      title: "My clip",
      targets,
      scheduledAt: null,
      deadline: null,
      defer: false,
      rights: true,
      music: true,
      disclosures: true,
      ...params,
    };
    const { revision } = await saveDraft(env, owner, { id, content, revision: 1 });
    return { id, key: uuid(), content, revision };
  }
  const read = async (owner = ws) =>
    workspace(env, { workspaceId: owner, email: "fixture@example.test" } as Principal, new URLSearchParams());
  const due = async (id: string) => db.prepare("UPDATE jobs SET due=0,sent=0 WHERE id=?").bind(id).run();
  return { db, env, sent, objects, user, link, clip, read, due };
}

test("exact approval, double clicks and a lost final YouTube PUT are reconciled without a second insert", async (t) => {
  const { user, link, clip, db, env, read, sent, due } = fixture();
  await user();
  await link("youtube", "unselected");
  const id = await link("youtube", "chosen");
  const body = await clip([{ id, options: yt }]);
  await runDistribution(env, ws, { ...body, review: true });
  assert.equal((await read()).jobs.length, 0);
  const [a, b] = await Promise.all([runDistribution(env, ws, body), runDistribution(env, ws, body)]);
  assert.deepEqual(a, b);
  await assert.rejects(runDistribution(env, ws, { ...body, revision: 9 }), /key/);
  const jobs = (await read()).jobs;
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0]?.handle, "@chosen");
  await dispatch(env);
  await dispatch(env);
  assert.deepEqual(sent, [jobs[0]?.id]);
  const job = sent[0]!;
  let inserts = 0,
    puts = 0,
    probes = 0;
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    if (input.includes("/channels?")) return Response.json({ items: [{ id: "chosen" }] });
    if (input.includes("/upload/youtube/")) {
      inserts++;
      assert.equal(JSON.parse(String(init.body)).status.privacyStatus, "private");
      return new Response("", { headers: { Location: "https://youtube.googleapis.com/private-session" } });
    }
    if (input.includes("/private-session")) {
      if (new Headers(init.headers).get("content-range")?.startsWith("bytes *")) {
        probes++;
        return probes === 1 ? new Response(null, { status: 308 }) : Response.json({ id: "confirmed" });
      }
      puts++;
      throw Error("lost response");
    }
    if (input.includes("/videos?"))
      return Response.json({
        items: [
          {
            id: "confirmed",
            snippet: { channelId: "chosen" },
            status: { uploadStatus: "processed", privacyStatus: "private" },
          },
        ],
      });
    throw Error("Unexpected request");
  });
  await Promise.all([consume(env, job), consume(env, job)]);
  assert.equal(inserts, 1);
  assert.ok(!JSON.stringify(await db.prepare("SELECT * FROM jobs").all()).includes("private-session"));
  for (let i = 0; i < 3; i++) {
    await due(job);
    await consume(env, job);
  }
  await consume(env, job);
  const state = await read();
  assert.equal(state.jobs[0]?.status, "published");
  assert.equal(state.jobs[0]?.providerId, "confirmed");
  assert.equal(state.usage.published, 1);
  assert.deepEqual({ inserts, puts, probes }, { inserts: 1, puts: 1, probes: 2 });
  assert.equal(state.quota.remaining, 99);
  assert.ok(!JSON.stringify(state).includes("private-session"));
  await assert.rejects(updateJob(env, ws, { id: job, action: "retry" }));
});

test("denies foreign, empty, stale, unauthorized and repeated clips even with new filenames, drafts or keys", async () => {
  const { user, link, clip, env, read, objects } = fixture();
  const other = uuid();
  await user();
  await user(other);
  const id = await link("youtube"),
    second = await link("youtube");
  const a = { id, options: yt },
    b = { id: second, options: yt };
  await assert.rejects(clip([a], {}, other), /changed/);
  const body = await clip([a], {}, ws, "same");
  await assert.rejects(runDistribution(env, other, body), /Draft/);
  await assert.rejects(runDistribution(env, ws, { ...body, revision: 1 }), /Draft/);
  await assert.rejects(runDistribution(env, ws, await clip([])), /select/);
  await assert.rejects(runDistribution(env, ws, await clip([a], { music: false })), /music/);
  await assert.rejects(clip([a, a]), /only once/);
  const x1 = await link("x"),
    x2 = await link("x");
  await assert.rejects(
    runDistribution(
      env,
      ws,
      await clip([
        { id: x1, options: tw },
        { id: x2, options: tw },
      ]),
    ),
    /duplicate/,
  );
  await assert.rejects(
    runDistribution(env, ws, await clip([{ id, options: { ...yt, privacy: "" } }])),
    /visibility/,
  );
  await runDistribution(env, ws, body);
  await assert.rejects(runDistribution(env, ws, await clip([a, b], {}, ws, "same")), /already/);
  await assert.rejects(updateJob(env, other, { id: (await read()).jobs[0]?.id, action: "cancel" }));
  assert.equal((await read(other)).jobs.length, 0);
  assert.equal((await read()).jobs.length, 1);
  objects.clear();
  await assert.rejects(runDistribution(env, ws, { ...body, key: uuid() }), /Stored video/);
  await disconnect(env, ws, id);
  assert.equal((await read()).jobs[0]?.status, "cancelled");
});

test("three selected YouTube channels share a clip, with independent results and retry", async () => {
  const { user, link, clip, env, read, sent, due } = fixture();
  await user();
  const targets = [];
  for (const privacy of ["private", "unlisted", "public"]) {
    targets.push({ id: await link("youtube", privacy), options: { ...yt, privacy } });
  }
  await link("youtube", "unselected");
  const body = await clip(targets, {}, ws, "trailer");
  const preview = { ...env, PREVIEW_ONLY: "true", YOUTUBE_PRIVATE_ONLY: "true" };
  assert.deepEqual(await runDistribution(preview, ws, { ...body, review: true }), { ok: true });
  assert.equal((await read()).jobs.length, 0);
  const low = { ...env, YOUTUBE_DAILY_LIMIT: "2" };
  await assert.rejects(runDistribution(low, ws, body), /quota.*2.*3/i);
  const deferred = await clip(targets, { defer: true });
  assert.deepEqual(await runDistribution(low, ws, { ...deferred, review: true }), { ok: true });
  const [a, b] = await Promise.all([runDistribution(env, ws, body), runDistribution(env, ws, body)]);
  assert.deepEqual(a, b);
  await dispatch(env);
  assert.equal(sent.length, 3);
  const jobs = (await read()).jobs;
  assert.deepEqual(jobs.map((j) => j.handle).sort(), ["@private", "@public", "@unlisted"]);
  const retry = jobs.find((j) => j.handle === "@unlisted")!;
  const delivered: string[] = [];
  let failing = true;
  const execute: Parameters<typeof consume>[2] = async (
    _env,
    provider,
    _grant,
    channel,
    input,
    _cp,
    _r,
    reserve,
  ) => {
    assert.equal(provider, "youtube");
    assert.equal(input.options.privacy, channel.externalId);
    if (failing && channel.externalId === "unlisted") throw new ProviderError("retry", "Transient");
    await reserve!();
    delivered.push(channel.externalId);
    return { status: "published", providerId: channel.externalId };
  };
  for (const id of sent) await consume(env, id, execute);
  for (let i = 1; i < 5; i++) {
    await due(retry.id);
    await consume(env, retry.id, execute);
  }
  assert.equal((await read()).usage.published, 2);
  failing = false;
  await updateJob(env, ws, { id: retry.id, action: "retry" });
  for (const id of [...sent, ...sent]) await consume(env, id, execute);
  assert.deepEqual(delivered.sort(), ["private", "public", "unlisted"]);
  const done = await read();
  assert.equal(done.quota.remaining, 97);
  assert.equal(done.usage.published, 3);
  assert.equal(await link("youtube", "public"), targets[2]!.id);
  await assert.rejects(runDistribution(env, ws, await clip([targets[2]!], {}, ws, "trailer")), /@public/);
});

test("YouTube limits duplicate flooding across concurrent batches and counts legacy jobs", async () => {
  const { user, link, clip, env, read, db } = fixture();
  await user();
  const targets = [];
  for (let n = 0; n <= YOUTUBE_CHANNELS_PER_CLIP; n++) {
    targets.push({ id: await link("youtube", "ch" + n), options: yt });
  }
  const batch = (items: Content["targets"]) => clip(items, {}, ws, "repeat");
  await assert.rejects(runDistribution(env, ws, await batch(targets)), /channels per clip/);
  await runDistribution(env, ws, await batch(targets.slice(0, 1)));
  await db.prepare("UPDATE jobs SET dedup='original' WHERE workspace_id=?").bind(ws).run();
  await assert.rejects(runDistribution(env, ws, await batch(targets.slice(0, 1))), /@ch0/);
  await runDistribution(env, ws, await batch(targets.slice(1, -2)));
  const competing = await Promise.all(targets.slice(-2).map((t) => batch([t])));
  const outcomes = await Promise.allSettled(competing.map((body) => runDistribution(env, ws, body)));
  assert.equal(outcomes.filter((o) => o.status === "fulfilled").length, 1);
  const jobs = (await read()).jobs;
  assert.equal(jobs.length, YOUTUBE_CHANNELS_PER_CLIP);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM batches").first("n"), 3);
  await updateJob(env, ws, { id: jobs.find((j) => j.handle === "@ch0")!.id, action: "cancel" });
  const remaining = competing[outcomes.findIndex((o) => o.status === "rejected")]!;
  await runDistribution(env, ws, remaining);
  assert.equal((await read()).usage.pending, YOUTUBE_CHANNELS_PER_CLIP);
});

test("two destinations, queue outage recovery, isolated backoff, explicit retry and duplicate delivery", async () => {
  const { user, link, clip, env, read, due, sent } = fixture();
  await user();
  const one = await link("youtube"),
    two = await link("x");
  const body = await clip([
    { id: one, options: yt },
    { id: two, options: tw },
  ]);
  await runDistribution(env, ws, body);
  const send = env.PUBLISH.sendBatch;
  env.PUBLISH.sendBatch = async () => {
    throw Error("queue unavailable");
  };
  await dispatch(env);
  env.PUBLISH.sendBatch = send;
  await dispatch(env);
  assert.equal(sent.length, 2);
  let publishes = 0;
  const fail: Parameters<typeof consume>[2] = async (_env, p) => {
    if (p === "x") throw new ProviderError("retry", "Transient");
    publishes++;
    return { status: "published", providerId: "1" };
  };
  const y = "youtube",
    x = "x";
  const jobs = (await read()).jobs;
  const ytJob = jobs.find((j) => j.provider === y)!.id,
    xJob = jobs.find((j) => j.provider === x)!.id;
  await consume(env, ytJob, fail);
  for (let i = 0; i < 5; i++) {
    await due(xJob);
    await consume(env, xJob, fail);
  }
  assert.equal((await read()).jobs.find((j) => j.id === xJob)?.status, "failed");
  await updateJob(env, ws, { id: xJob, action: "retry" });
  for (const id of [xJob, ytJob, xJob])
    await consume(env, id, async () => {
      publishes++;
      return { status: "published", providerId: "2" };
    });
  assert.equal(publishes, 2);
  assert.equal((await read()).usage.published, 2);
});

test("scheduled jobs wait, cancel and respect campaign deadlines, including quota deferral", async () => {
  const { user, link, clip, env, read, sent, db } = fixture();
  await user();
  const id = await link("youtube"),
    targets = [{ id, options: yt }];
  await runDistribution(env, ws, await clip(targets, { scheduledAt: Date.now() + 100000 }));
  await dispatch(env);
  assert.equal(sent.length, 0);
  const scheduled = (await read()).jobs[0]!;
  assert.equal(scheduled.status, "scheduled");
  await updateJob(env, ws, { id: scheduled.id, action: "cancel" });
  await dispatch(env, Date.now() + 200000);
  assert.equal(sent.length, 0);
  await runDistribution(env, ws, await clip(targets));
  await dispatch(env);
  await consume(env, sent[0]!, async () => {
    throw new ProviderError("quota", "No capacity");
  });
  assert.equal((await read()).quota.remaining, 0);
  assert.equal((await read()).jobs.find((j) => j.id === sent[0])?.status, "waiting_for_quota");
  await updateJob(env, ws, { id: sent[0], action: "defer" });
  assert.equal(await db.prepare("SELECT defer FROM jobs WHERE id=?").bind(sent[0]).first("defer"), 1);
  await assert.rejects(
    runDistribution(env, ws, await clip(targets, { defer: true, deadline: Date.now() + 1000 })),
    /quota/,
  );
  await assert.rejects(runDistribution(env, ws, await clip(targets)), /quota/);
  await updateJob(env, ws, { id: sent[0], action: "cancel" });
});

test("revocation cancels only the affected grant and a scheduled sibling runs when due", async () => {
  const { env, user, link, clip, read, sent, db } = fixture();
  await user();
  const revoked = await link("youtube", "revoked");
  const sibling = await link("youtube", "sibling");
  const later = Date.now() + 60000;
  await runDistribution(env, ws, await clip([{ id: revoked, options: yt }]));
  for (const id of [revoked, sibling]) {
    await runDistribution(env, ws, await clip([{ id, options: yt }], { scheduledAt: later }));
  }
  await dispatch(env);
  assert.equal(sent.length, 1);
  await consume(env, sent[0]!, async () => {
    throw new ProviderError("reconnect", "Revoked", true);
  });
  const state = await read();
  assert.equal(state.jobs.filter((j) => j.handle === "@revoked" && j.status === "cancelled").length, 2);
  assert.equal(state.accounts.find((a) => a.id === revoked)?.status, "needs_reconnect");
  assert.equal(state.accounts.find((a) => a.id === sibling)?.status, "active");
  assert.equal(await db.prepare("SELECT count(*) n FROM grants").first("n"), 1);
  await dispatch(env, later - 1);
  assert.equal(sent.length, 1);
  await dispatch(env, later);
  assert.deepEqual(sent.slice(1), [state.jobs.find((j) => j.handle === "@sibling")!.id]);
});

test("quota is atomic under contention, configurable per project and correct on both Pacific DST changes", async () => {
  const { env } = fixture();
  const now = Date.parse("2026-03-08T08:01:00Z");
  const attempts = await Promise.allSettled(Array.from({ length: 200 }, () => reserveUpload(env, now)));
  assert.equal(attempts.filter((a) => a.status === "fulfilled").length, 100);
  assert.ok(attempts.every((a) => a.status === "fulfilled" || a.reason instanceof QuotaWait));
  assert.equal((await capacity(env, now)).remaining, 0);
  assert.equal((await capacity(env, now + 86400000)).remaining, 100);
  assert.equal(
    (await capacity({ ...env, YOUTUBE_PROJECT: "independent", YOUTUBE_DAILY_LIMIT: "14" }, now)).remaining,
    14,
  );
  assert.equal(new Date(pacificDay(now).reset).toISOString(), "2026-03-09T07:00:00.000Z");
  assert.equal(
    new Date(pacificDay(Date.parse("2026-11-01T07:01:00Z")).reset).toISOString(),
    "2026-11-02T08:00:00.000Z",
  );
  assert.equal(pacificDay(Date.parse("2026-11-02T07:59:59Z")).day, "2026-11-01");
});

test("100 customers have two eligible uploads each, fair dispatch starts 100 and visibly pauses 100", async () => {
  const { user, link, clip, env, sent, db } = fixture();
  for (let i = 0; i < 100; i++) {
    const who = uuid();
    await user(who);
    for (let j = 0; j < 2; j++) {
      const id = await link("youtube", uuid(), who);
      await runDistribution(env, who, await clip([{ id, options: yt }], { defer: true }, who));
    }
  }
  let calls = 0;
  const execute: Parameters<typeof consume>[2] = async (_e, _p, _g, _d, _i, _c, _r, reserve) => {
    await reserve!();
    calls++;
    return { status: "published", providerId: String(calls) };
  };
  await dispatch(env);
  assert.equal(sent.length, 100);
  await Promise.all(sent.splice(0).map((id) => consume(env, id, execute)));
  assert.equal(
    await db.prepare("SELECT count(DISTINCT workspace_id) n FROM jobs WHERE status='published'").first("n"),
    100,
  );
  await dispatch(env);
  await Promise.all(sent.splice(0).map((id) => consume(env, id, execute)));
  assert.equal(calls, 100);
  assert.equal(
    await db.prepare("SELECT count(*) n FROM jobs WHERE status='waiting_for_quota'").first("n"),
    100,
  );
});

test("TikTok draft delivery is not publication and an ambiguous X commit cannot be replayed", async () => {
  const { user, link, clip, env, read, due } = fixture();
  await user();
  const tik = await link("tiktok"),
    x = await link("x");
  await runDistribution(
    env,
    ws,
    await clip([
      { id: tik, options: { privacy: "draft", caption: "", mode: "draft", consent: true } },
      { id: x, options: tw },
    ]),
  );
  const jobs = (await read()).jobs;
  const tJob = jobs.find((j) => j.provider === "tiktok")!.id;
  const xJob = jobs.find((j) => j.provider === "x")!.id;
  await consume(env, tJob, async () => ({ status: "awaiting_creator_action", providerId: "delivered" }));
  await consume(env, xJob, async () => ({ status: "processing", checkpoint: { commit: true } }));
  await due(xJob);
  await consume(env, xJob, async () => {
    throw new ProviderError("ambiguous", "Check the provider.");
  });
  await assert.rejects(updateJob(env, ws, { id: xJob, action: "retry" }));
  const data = await read();
  assert.equal(data.usage.published, 0);
  assert.deepEqual(data.jobs.map((j) => j.status).sort(), ["awaiting_creator_action", "failed"]);
});

test("account removal isolates other workspaces, removes private files and cleans up the WorkOS identity", async (t) => {
  const { env, user, clip, db, objects } = fixture();
  await user();
  await user(uuid());
  await clip([]);
  const remove = t.mock.method(Object.getPrototypeOf(authkit(env)), "deleteUser", async () => {});
  await requestDeletion(env, ws);
  await purge(env);
  assert.equal(remove.mock.callCount(), 1);
  assert.equal(objects.size, 0);
  assert.equal(await db.prepare("SELECT count(*) n FROM workspaces").first("n"), 1);
});

test("only approved crossposts can reuse an original on multiple eligible Pages, with 100+ targets", async (t) => {
  const { env, user, link, clip, read, db } = fixture();
  await user();
  const first = await link("facebook", "101");
  const original = await clip([{ id: first, options: meta }]);
  await runDistribution(env, ws, original);
  const source = (await read()).jobs[0]!;
  await consume(env, source.id, async () => ({ status: "published", providerId: "888" }));
  await connect(
    env,
    ws,
    "facebook",
    { access: "shared" },
    Array.from({ length: 101 }, (_, i) => ({ externalId: String(200 + i), handle: "Page " + i })),
  );
  const targets = (await listAccounts(env, ws))
    .filter((a) => a.id !== first)
    .map((a) => ({ id: a.id, options: { ...meta, crosspost: "888" } }));
  const content = { ...original.content, targets };
  await assert.rejects(runDistribution(env, ws, await clip(targets)), /published Facebook/);
  const { revision } = await saveDraft(env, ws, { id: original.id, revision: original.revision, content });
  await runDistribution(env, ws, { ...original, revision, content, key: uuid(), review: true });
  // Reauthorize separately. Even with a different grant for each Page, the
  // approval must fit in one Pages invocation with a bounded query count.
  for (let i = 0; i < 101; i++) {
    await connect(env, ws, "facebook", { access: "separate-" + i }, [
      { externalId: String(200 + i), handle: "Page " + i },
    ]);
  }
  const calls = t.mock.method(db, "prepare");
  await runDistribution(env, ws, { ...original, revision, content, key: uuid() });
  assert.ok(calls.mock.callCount() < 12);
  assert.equal(await db.prepare("SELECT count(*) n FROM jobs WHERE status='queued'").first("n"), 101);
  const firstPage = await read();
  assert.equal(firstPage.jobs.length, 40);
  const next = await workspace(
    env,
    { workspaceId: ws } as Principal,
    new URLSearchParams({ jobsBefore: firstPage.jobsBefore! }),
  );
  assert.equal(new Set([...firstPage.jobs, ...next.jobs].map((j) => j.id)).size, 80);
});

test("expired Meta grants stop approval before jobs are created", async () => {
  const { env, user, clip, read } = fixture();
  await user();
  await connect(env, ws, "facebook", { access: "expired", expires: 1 }, [
    { externalId: "1000", handle: "Page" },
  ]);
  const id = (await read()).accounts[0]!.id;
  await assert.rejects(runDistribution(env, ws, await clip([{ id, options: meta }])), /renewed Meta/);
  const data = await read();
  assert.equal(data.accounts[0]?.status, "needs_reconnect");
  assert.equal(data.jobs.length, 0);
});

test("repeated X captions are blocked across batches and changed prices need new consent", async () => {
  const { env, user, link, clip, read } = fixture();
  await user();
  const id = await link("x"),
    other = await link("x");
  const body = await clip([{ id, options: tw }]);
  await runDistribution(env, ws, body);
  const same = await clip([{ id: other, options: { ...tw, caption: "MY NEW CLIP!" } }]);
  await assert.rejects(runDistribution(env, ws, same), /caption/);
  env.X_WRITE_COST = "changed price";
  await consume(env, (await read()).jobs[0]!.id, async () => {
    throw Error("must not submit");
  });
  assert.equal((await read()).jobs[0]?.status, "failed");
  const content = { ...body.content, targets: [{ id, options: { ...tw, xCost: env.X_WRITE_COST } }] };
  const { revision } = await saveDraft(env, ws, { id: body.id, revision: body.revision, content });
  await runDistribution(env, ws, { ...body, key: uuid(), content, revision });
  assert.equal((await read()).usage.pending, 1);
});

test("unaudited TikTok caps are shared, private only and do not block draft delivery", async (t) => {
  const { env, user, link, clip, read } = fixture();
  await user();
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      data: {
        creator_username: "fixture",
        privacy_level_options: ["SELF_ONLY"],
        max_video_post_duration_sec: 60,
      },
    }),
  );
  const options: Options = { mode: "direct", consent: true, caption: "", privacy: "SELF_ONLY" };
  for (let i = 0; i < 6; i++) {
    const id = await link("tiktok");
    const body = await clip([{ id, options }]);
    if (i === 5) {
      await assert.rejects(runDistribution(env, ws, body), /five-creator/);
      await runDistribution(
        env,
        ws,
        await clip([{ id, options: { ...options, mode: "draft", privacy: "draft" } }]),
      );
      break;
    }
    await runDistribution(env, ws, body);
    const job = (await read()).jobs.find((j) => j.draftId === body.id)!;
    await consume(env, job.id, async () => ({ status: "published", providerId: "confirmed" }));
  }
  assert.equal((await read()).usage.published, 5);
});

test("a crashed irreversible commit is quarantined, while a pending account keeps its job order", async () => {
  const { env, db, user, link, clip, read, due, sent } = fixture();
  await user();
  const id = await link("x");
  const first = await clip([{ id, options: tw }]);
  await runDistribution(env, ws, first);
  await dispatch(env);
  const job = sent[0]!;
  await consume(env, job, async () => ({ status: "processing", checkpoint: { commit: true } }));
  await runDistribution(env, ws, await clip([{ id, options: { ...tw, caption: "A different original" } }]));
  await db
    .prepare("UPDATE jobs SET lease='interrupted',lease_until=1,recovery=1,scheduled_at=1 WHERE id=?")
    .bind(job)
    .run();
  await due(job);
  sent.length = 0;
  await dispatch(env);
  assert.deepEqual(sent, [job]);
  let attempts = 0;
  await consume(env, job, async () => {
    attempts++;
    return { status: "published" };
  });
  assert.equal(attempts, 0);
  const result = (await read()).jobs.find((j) => j.id === job);
  assert.equal(result?.status, "failed");
  assert.equal(result?.retryable, false);
  await dispatch(env);
  assert.equal(sent.length, 2);
});

test("disconnect during the provider ownership lookup prevents the subsequent upload", async (t) => {
  const { env, user, link, clip, read } = fixture();
  await user();
  const id = await link("youtube", "first");
  await link("youtube", "second");
  await runDistribution(env, ws, await clip([{ id, options: yt }]));
  const job = (await read()).jobs[0]!;
  const network = t.mock.method(globalThis, "fetch", async (url: string) => {
    assert.ok(url.includes("/channels?"));
    await disconnect(env, ws, id);
    return Response.json({ items: [{ id: "first" }] });
  });
  await consume(env, job.id);
  assert.equal(network.mock.callCount(), 1);
  const data = await read();
  assert.equal(data.jobs[0]?.status, "cancelled");
  assert.equal(data.quota.remaining, 100);
});

test("YouTube preview reviews all visibility choices without relaxing private-only publishing", async () => {
  const { env, user, link, clip, read, sent } = fixture();
  await user();
  const id = await link("youtube", "preview");
  const restricted = { ...env, YOUTUBE_PRIVATE_ONLY: "true" };
  const preview = { ...restricted, PREVIEW_ONLY: "true" };
  for (const privacy of ["private", "unlisted", "public"]) {
    const body = await clip([{ id, options: { ...yt, privacy } }]);
    const review = { ...body, review: true };
    assert.deepEqual(await runDistribution(preview, ws, review), { ok: true });
    await assert.rejects(runDistribution(preview, ws, body), { status: 403 });
    if (privacy === "private") {
      assert.deepEqual(await runDistribution(restricted, ws, review), { ok: true });
    } else {
      await assert.rejects(runDistribution(restricted, ws, review), /private/i);
      await assert.rejects(runDistribution(restricted, ws, body), /private/i);
    }
  }
  const invalid = await clip([{ id, options: { ...yt, privacy: "invalid" } }]);
  await assert.rejects(runDistribution(preview, ws, { ...invalid, review: true }), /visibility/);
  assert.equal((await read()).jobs.length, 0);
  assert.equal(sent.length, 0);
});

test("a connection-only preview allows review but cannot create, dispatch or execute a post", async () => {
  const { env, user, link, clip, read, sent } = fixture();
  await user();
  const id = await link("youtube", "preview");
  const body = await clip([{id, options: yt}]);
  const preview = { ...env, PREVIEW_ONLY: "true" };
  assert.deepEqual(await runDistribution(preview, ws, {...body,review:true}), {ok:true});
  await assert.rejects(runDistribution(preview, ws, body), {status:403});
  assert.equal((await read()).jobs.length,0);
  await runDistribution(env,ws,body);
  await dispatch(preview);
  assert.equal(sent.length,0);
  const job = (await read()).jobs[0]!;
  await consume(preview,job.id,async () => { throw new Error("must not execute"); });
  assert.equal((await read()).jobs[0]?.status,"queued");
});
