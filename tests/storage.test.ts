import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { cleanupUploads, handleUpload, providerMediaUrl } from "../src/lib/storage";
import { GET as preview } from "../src/pages/api/media";
import { GET as pull } from "../src/pages/api/pull";
import { upload } from "../src/scripts/upload";
import { database } from "./d1";

// One second of silent blue frames, generated locally with ffmpeg using
// -f lavfi -i color=c=blue:s=96x144:r=2 -t 1 -an -c:v libx264
// -bsf:v filter_units=remove_types=6 -movflags +faststart
const clip = Buffer.from(
  "AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAMxbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAA+gAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAlx0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAA+gAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAGAAAACQAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAPoAAAAAAABAAAAAAHUbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAAAQABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABf21pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAT9zdGJsAAAAv3N0c2QAAAAAAAAAAQAAAK9hdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAGAAkABIAAAASAAAAAAAAAABFExhdmM2My4xLjEwMSBsaWJ4MjY0AAAAAAAAAAAAAAAAGP//AAAANWF2Y0MBZAAK/+EAGGdkAAqs2UYTsBEAAAMAAQAAAwAEDxIllgEABmjr48siwP34+AAAAAAQcGFzcAAAAAEAAAABAAAAFGJ0cnQAAAAAAAACSAAAAAAAAAAYc3R0cwAAAAAAAAABAAAAAgAAIAAAAAAUc3RzcwAAAAAAAAABAAAAAQAAABxzdHNjAAAAAAAAAAEAAAABAAAAAgAAAAEAAAAcc3RzegAAAAAAAAAAAAAAAgAAADkAAAAQAAAAFHN0Y28AAAAAAAAAAQAAA2EAAABhdWR0YQAAAFltZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAACxpbHN0AAAAJKl0b28AAAAcZGF0YQAAAAEAAAAATGF2ZjYzLjEuMTAxAAAACGZyZWUAAABRbWRhdAAAADVliIQAFP/+7Np+BTcMVvn10yG94AC3K6mnpiZ2LmpZnXTCkRszwvxT+OoOimfADrBKzGsLQQAAAAxBmiFsQS/+tSqAKaA=",
  "base64",
);
const digest = (bytes: Buffer) => createHash("md5").update(bytes).digest();
const etags = [digest(clip).toString("hex")];

async function fixture(data = clip) {
  const DB = database();
  await DB.exec("INSERT INTO workspaces(id,workos_id,created_at) VALUES ('a','alice',1), ('b','bob',1)");
  const calls = { completes: 0, aborts: 0, reads: 0, loseResponse: false };
  const staged = new Map<string, string>();
  const stored = new Map<string, object>();
  const MEDIA = {
    async createMultipartUpload(key: string, options: R2MultipartOptions) {
      const draft = options.customMetadata!.draft!;
      staged.set(key, draft);
      return { uploadId: draft, ...this.resumeMultipartUpload(key, draft) };
    },
    resumeMultipartUpload(key: string, id: string) {
      return {
        async complete(parts: R2UploadedPart[]) {
          calls.completes++;
          if (!staged.has(key)) throw new Error("NoSuchUpload (10024)");
          assert.equal(staged.get(key), id);
          assert.deepEqual(parts, [{ partNumber: 1, etag: digest(data).toString("hex") }]);
          const object = {
            key,
            size: data.length,
            customMetadata: { draft: id },
            etag: digest(digest(data)).toString("hex") + "-1",
          };
          staged.delete(key);
          stored.set(key, object);
          if (calls.loseResponse) throw new Error("Response interrupted");
          return object;
        },
        async abort() {
          calls.aborts++;
          if (!staged.delete(key)) throw new Error("NoSuchUpload");
        },
      };
    },
    async delete(key: string) {
      stored.delete(key);
    },
    async head(key: string) {
      return stored.get(key) ?? null;
    },
    async get(key: string, { range: { offset, length } }: { range: { offset: number; length: number } }) {
      calls.reads++;
      assert(stored.has(key));
      return new Response(data.subarray(offset, offset + length));
    },
  };
  const env = {
    DB,
    MEDIA,
    R2_ACCOUNT_ID: "account",
    R2_BUCKET: "test",
    APP_ORIGIN: "https://example.invalid",
    R2_ACCESS_KEY_ID: "fixture",
    R2_SECRET_ACCESS_KEY: "test-only",
  } as unknown as Env;
  async function start(bytes = data.length) {
    const res = await handleUpload(env, "a", { action: "start", bytes, name: "blue.mp4" });
    assert.equal(res.status, 200);
    return ((await res.json()) as { id: string }).id;
  }
  return { env, DB, calls, stored, staged, start };
}

function request(env: Env, url: URL, workspaceId = "a", range = "", method = "GET") {
  const route = url.pathname === "/api/pull" ? pull : preview;
  return route({
    url,
    locals: { runtime: { env }, user: { workspaceId } },
    request: new Request(url, { method, headers: range ? { range } : {} }),
  } as Parameters<typeof route>[0]);
}

test("4 GB limit, per-part signatures, ownership, completion replay and private range preview", async () => {
  const { env, DB, calls, start } = await fixture();
  const over = { action: "start", bytes: 4_000_000_001, name: "over.mp4" };
  assert.equal((await handleUpload(env, "a", over)).status, 400);
  const max = await start(4_000_000_000);
  const last = Math.ceil(4_000_000_000 / (16 * 1024 * 1024));
  assert.equal((await handleUpload(env, "a", { action: "sign", id: max, part: last })).status, 200);
  assert.equal((await handleUpload(env, "a", { action: "sign", id: max, part: last + 1 })).status, 400);
  assert.equal((await handleUpload(env, "a", { action: "complete", id: max, etags })).status, 400);

  const id = await start();
  for (const action of ["resume", "sign", "cancel", "complete"]) {
    assert.equal((await handleUpload(env, "b", { action, id, part: 1, etags })).status, 404);
  }
  const signed = await handleUpload(env, "a", { action: "sign", id, part: 1 });
  const url = new URL(((await signed.json()) as { url: string }).url);
  assert.equal(url.hostname, "account.r2.cloudflarestorage.com");
  assert.equal(url.searchParams.get("partNumber"), "1");
  assert.equal(url.searchParams.get("uploadId"), id);
  assert.equal(url.searchParams.get("X-Amz-Expires"), "600");
  assert.equal(url.searchParams.get("X-Amz-SignedHeaders"), "content-length;content-type;host");

  const source = new URL("/api/media?id=" + id, env.APP_ORIGIN);
  assert.equal((await request(env, source)).status, 404);
  calls.loseResponse = true;
  for (let i = 0; i < 2; i++) {
    assert.equal((await handleUpload(env, "a", { action: "complete", id, etags })).status, 200);
  }
  assert.equal(calls.completes, 1);
  const row = await DB.prepare("SELECT * FROM drafts WHERE id=?")
    .bind(id)
    .first<{ media: string; status: string; fingerprint: string }>();
  assert.equal(row!.status, "ready");
  assert.equal(JSON.parse(row!.media).width, 96);
  assert.equal(JSON.parse(row!.media).height, 144);
  assert.equal(JSON.parse(row!.media).duration, 1);
  assert.equal(JSON.parse(row!.media).fps, 2);
  assert.equal(row!.fingerprint, digest(digest(clip)).toString("hex") + "-1");
  assert.equal((await request(env, source, "b")).status, 404);
  assert.equal((await request(env, source, "a", "bytes=9999-")).status, 416);
  const range = await request(env, source, "a", "bytes=4-7");
  assert.equal(range.status, 206);
  assert.equal(range.headers.get("content-range"), "bytes 4-7/" + clip.length);
  assert.equal(await range.text(), "ftyp");
  assert.equal((await handleUpload(env, "a", { action: "cancel", id })).status, 409);
});

test("provider fetch capabilities are temporary and apply to exactly one object", async () => {
  const { env, start, stored } = await fixture();
  const id = await start();
  await handleUpload(env, "a", { action: "complete", id, etags });
  const key = [...stored.keys()][0]!;
  const meta = new URL(await providerMediaUrl(env, key));
  assert.equal(meta.searchParams.get("X-Amz-Expires"), "3600");
  assert.equal(meta.searchParams.get("uploadId"), null);
  const url = new URL(await providerMediaUrl(env, key, "tiktok"));
  assert.equal(url.origin, env.APP_ORIGIN);
  assert.equal((await request(env, url, "", "", "HEAD")).headers.get("content-length"), String(clip.length));
  assert.equal((await request(env, url, "", "bytes=-20")).status, 206);
  for (const [name, value] of [
    ["objectKey", "wrong"],
    ["proof", "bad"],
    ["expires", String(Date.now() - 1)],
  ] as const) {
    const wrong = new URL(url);
    wrong.searchParams.set(name, value);
    assert.equal((await request(env, wrong)).status, 404);
  }
  await env.DB.prepare("UPDATE workspaces SET deleting=1 WHERE id='a'").run();
  assert.equal((await request(env, url)).status, 404);
  assert.equal(
    (await handleUpload(env, "a", { action: "start", name: "blue.mp4", bytes: clip.length })).status,
    409,
  );
});

test("malformed media and wrong byte counts are rejected, cancelled or abandoned uploads are removed", async () => {
  for (const data of [Buffer.from("fake mp4"), clip.subarray(0, 80), clip]) {
    const { env, start, stored } = await fixture(data);
    const id = await start(data.length + Number(data === clip));
    const res = await handleUpload(env, "a", {
      action: "complete",
      id,
      etags: [digest(data).toString("hex")],
    });
    assert.equal(res.status, 422);
    assert.equal(stored.size, 0);
  }
  const { env, start, staged, calls, DB } = await fixture();
  const id = await start();
  await handleUpload(env, "a", { action: "cancel", id });
  assert.equal(staged.size, 0);
  const expired = await start();
  staged.clear();
  assert.equal((await handleUpload(env, "a", { action: "complete", id: expired, etags })).status, 409);
  assert.equal((await handleUpload(env, "a", { action: "resume", id: expired })).status, 404);
  const stale = await start();
  const live = await start();
  await DB.prepare("UPDATE drafts SET updated_at=0 WHERE id=?").bind(stale).run();
  await cleanupUploads(env);
  assert.equal(staged.size, 1);
  assert.equal(calls.aborts, 3);
  assert.deepEqual([...staged.values()], [live]);
});

test("the browser resumes an interrupted file with matching receipts and never sends its first part twice", async (t) => {
  const memory = new Map<string, string>();
  const signed: number[] = [];
  const sent: number[] = [];
  let failOnce = true;
  function replace(name: string, value: unknown) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (old) Object.defineProperty(globalThis, name, old);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  replace("sessionStorage", {
    setItem: (k: string, v: string) => memory.set(k, v),
    getItem: (k: string) => memory.get(k) ?? null,
    removeItem: (k: string) => memory.delete(k),
  });
  replace("fetch", async (_url: string, init: RequestInit) => {
    const input = JSON.parse(String(init.body));
    if (input.action === "start" || input.action === "resume")
      return Response.json({ id: "id", bytes: clip.length, partBytes: 512 });
    if (input.action === "sign") {
      signed.push(input.part);
      if (input.part === 2 && failOnce) {
        failOnce = false;
        return Response.json({ error: "Sign in again" }, { status: 401 });
      }
      return Response.json({ url: "https://example.invalid" });
    }
    assert.equal(input.action, "complete");
    assert.equal(input.etags.length, 2);
    return Response.json({ id: "id" });
  });
  replace(
    "XMLHttpRequest",
    class {
      upload = {};
      onload = () => {};
      onloadend = () => {};
      status = 200;
      getResponseHeader() {
        return '"' + etags[0] + '"';
      }
      open() {}
      setRequestHeader() {}
      send(part: Blob) {
        sent.push(part.size);
        this.onload();
        this.onloadend();
      }
    },
  );
  const file = new File([new Uint8Array(clip)], "blue.mp4");
  const progress: number[] = [];
  const run = () => upload(file, (p) => progress.push(p), new AbortController().signal);
  await assert.rejects(run, /Sign in/);
  assert.equal(memory.size, 1);
  assert.equal(await run(), "id");
  assert.equal(memory.size, 0);
  assert.deepEqual(signed, [1, 2, 2]);
  assert.deepEqual(sent, [512, clip.length - 512]);
  assert.equal(progress.at(-1), 100);
});

// Optional because workerd needs permission to open a loopback socket. Exercise
// the actual S3 signature and R2 API using ephemeral bindings, never live R2.
if (process.env.PGOH_TEST_R2 === "1")
  test("local workerd with R2, D1 and Queues", async (t) => {
    const { Response: LocalResponse } = await import("miniflare");
    const { localBindings, createRuntime } = await import("../scripts/youtube-runtime.mjs");
    const { build } = await import("esbuild");
    const { readdirSync, readFileSync } = await import("node:fs");
    const sql = readdirSync("migrations")
      .filter((name) => name.endsWith(".sql"))
      .sort()
      .flatMap((name) => readFileSync("migrations/" + name, "utf8").split("--> statement-breakpoint"))
      .map((stmt) => stmt.trim())
      .filter(Boolean);
    const { outputFiles } = await build({
      write: false,
      bundle: true,
      format: "esm",
      platform: "browser",
      external: ["node:*", "cloudflare:*", "sharp"],
      stdin: {
        resolveDir: process.cwd(),
        contents: `
      import pages from "./dist/_worker.js/index.js";
      import { capacity, reserveUpload, QuotaWait } from "./src/lib/quota.ts";
      export default {
        async fetch(request, bindings, ctx) {
          const url = new URL(request.url);
          const env = { ...bindings, APP_ORIGIN: "http://localhost:" + url.port };
          if (url.pathname === "/init") {
            for (const statement of ${JSON.stringify(sql)}) await env.DB.prepare(statement).run();
            return new Response("OK");
          }
          if (url.pathname === "/reserve" || url.pathname === "/quota") {
            const project = url.searchParams.get("project");
            env.YOUTUBE_PROJECT = project;
            if (project === "expanded") env.YOUTUBE_DAILY_LIMIT = "103";
            const now = Date.parse("2026-11-01T08:59:41Z") + Number(url.searchParams.get("minutes")) * 60000;
            if (url.pathname === "/quota") {
              const counters = await env.DB.prepare("SELECT used FROM upload_quota WHERE id LIKE ? ORDER BY id")
                .bind(project + ":%").all();
              return Response.json({ ...await capacity(env, now), used: counters.results.map(r => r.used) });
            }
            try {
              await reserveUpload(env, now);
              return new Response("accepted");
            } catch (e) {
              if (!(e instanceof QuotaWait)) throw e;
              return new Response(e.short ? "minute" : "daily");
            }
          }
          return pages.fetch(request, env, ctx);
        }
      };
    `,
      },
    });
    // Intercept every Worker egress request. No request can reach a live provider.
    const padding = Buffer.alloc(16 * 1024 * 1024);
    padding.writeUInt32BE(padding.length, 0);
    padding.write("free", 4);
    const media = Buffer.concat([clip, padding]);
    // Each OAuth grant owns one channel and one independent resumable session.
    const channels = ["private", "unlisted", "public"].map((privacy, index) => ({
      id: "channel-" + index,
      privacy,
      received: 0,
      chunks: 0,
      inserts: 0,
      verified: 0,
    }));
    // The Worker SDK performs its real code exchange, sealing, signature
    // verification and refresh. This test-only issuer never leaves Miniflare.
    const { generateKeyPairSync, sign } = await import("node:crypto");
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const jwk = { ...publicKey.export({ format: "jwk" }), kid: "local", alg: "RS256", use: "sig" };
    const base64 = (data: object) => Buffer.from(JSON.stringify(data)).toString("base64url");
    let refreshes = 0;
    let signingKeyReads = 0;
    let challenge = "";
    const idp = "https://api.workos.com";
    const client = "client_local";
    const user = { id: "user_local", object: "user", email: "creator@example.invalid", email_verified: true };
    const token = (expired: boolean) => {
      const now = Math.floor(Date.now() / 1000);
      const header = base64({ kid: "local", alg: "RS256", typ: "JWT" });
      const claims = base64({
        sub: user.id,
        sid: "session_local",
        iss: idp + "/user_management/" + client,
        iat: now - 300,
        auth_time: now - 300,
        exp: expired ? now - 180 : now + 3600,
      });
      const signed = header + "." + claims;
      return signed + "." + sign("sha256", Buffer.from(signed), privateKey).toString("base64url");
    };
    const outboundService = async (req: import("miniflare").Request) => {
      const target = new URL(req.url);
      if (target.origin === idp && target.pathname === "/sso/jwks/" + client) {
        signingKeyReads++;
        return LocalResponse.json({ keys: [jwk] });
      }
      if (target.origin === idp && target.pathname === "/user_management/authenticate") {
        const data = (await req.json()) as Record<string, string>;
        assert.equal(data.client_id, client);
        const refresh = data.grant_type === "refresh_token";
        if (refresh) {
          assert.equal(data.refresh_token, "local-refresh");
          refreshes++;
        } else {
          assert.equal(data.code, "local-auth-code");
          assert.equal(createHash("sha256").update(data.code_verifier!).digest("base64url"), challenge);
        }
        return LocalResponse.json({
          user,
          access_token: token(!refresh),
          refresh_token: refresh ? "rotated" : "local-refresh",
          authentication_method: "GoogleOAuth",
        });
      }
      if (target.href === "https://oauth2.googleapis.com/token") {
        const params = new URLSearchParams(await req.text());
        const channel = channels.find((c) => params.get("code") === "code-" + c.id);
        assert(channel);
        assert.equal(params.get("client_id"), "test");
        assert.equal(
          createHash("sha256").update(params.get("code_verifier")!).digest("base64url"),
          challenge,
        );
        return LocalResponse.json({
          access_token: "fixture-" + channel.id,
          refresh_token: "offline-" + channel.id,
          expires_in: 3600,
          scope:
            "https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.upload",
        });
      }
      assert.equal(target.origin, "https://youtube.googleapis.com");
      const channel = channels.find((c) => req.headers.get("authorization") === "Bearer fixture-" + c.id);
      assert(channel);
      const uploadPath = "/fixture-upload/" + channel.id;
      const videoId = "post-" + channel.id;
      if (target.pathname === "/youtube/v3/channels") {
        assert.equal(target.searchParams.get("mine"), "true");
        return LocalResponse.json({ items: [{ id: channel.id, snippet: { customUrl: "@" + channel.id } }] });
      }
      if (target.pathname === "/upload/youtube/v3/videos") {
        channel.inserts++;
        assert.equal(req.headers.get("x-upload-content-length"), String(media.length));
        const { status, snippet } = (await req.json()) as {
          status: { privacyStatus: string };
          snippet: { title: string; description: string };
        };
        assert.equal(status.privacyStatus, channel.privacy);
        assert.equal(snippet.title, "Blue " + channel.id);
        assert.equal(snippet.description, "Original clip for " + channel.id);
        return new LocalResponse("", { headers: { Location: target.origin + uploadPath } });
      }
      if (target.pathname === uploadPath) {
        const range = req.headers.get("content-range");
        if (range !== "bytes */" + media.length) {
          const bytes = Buffer.from(await req.arrayBuffer());
          const end = channel.received + bytes.length;
          assert.equal(range, "bytes " + channel.received + "-" + (end - 1) + "/" + media.length);
          assert(bytes.equals(media.subarray(channel.received, end)));
          channel.chunks++;
          channel.received = end;
        }
        if (channel.received === media.length) return LocalResponse.json({ id: videoId });
        return new LocalResponse(null, {
          status: 308,
          headers: channel.received ? { Range: "bytes=0-" + (channel.received - 1) } : {},
        });
      }
      assert.equal(target.pathname, "/youtube/v3/videos");
      assert.equal(target.searchParams.get("id"), videoId);
      channel.verified++;
      return LocalResponse.json({
        items: [
          {
            id: videoId,
            snippet: { channelId: channel.id },
            status: { uploadStatus: "processed", privacyStatus: channel.privacy },
          },
        ],
      });
    };
    const bindings = localBindings({
      GRANT_KEY: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64"),
      WORKOS_CLIENT_ID: client,
      WORKOS_API_KEY: "test-only",
      SESSION_PASSWORD: crypto.randomUUID(),
      YOUTUBE_CLIENT_ID: "test",
      YOUTUBE_CLIENT_SECRET: "test",
      YOUTUBE_PROJECT: "yt-fixture",
      X_CLIENT_ID: "must-not-be-loaded",
    }, false);
    assert(!("X_CLIENT_ID" in bindings));
    const { mf, tick } = await createRuntime({
      bindings, port: 0, state: undefined, outboundService, pagesScript: outputFiles[0]!.text,
    });
    t.after(() => mf.dispose());
    const base = await mf.ready;
    assert(["localhost", "127.0.0.1", "[::1]"].includes(base.hostname));
    base.hostname = "localhost";
    assert.equal((await fetch(new URL("/init", base))).status, 200);
    await t.test("live launcher serves public assets, isolates the Worker bundle and runs the scheduler", async () => {
      const icon = await fetch(new URL("/favicon.svg", base));
      assert.equal(icon.status, 200);
      assert.equal(icon.headers.get("content-type"), "image/svg+xml");
      assert.equal((await fetch(new URL("/_worker.js/index.js",base))).status, 404);
      // Everything the pages can ask for is there, photos and home screen icon included.
      const page = await (await fetch(base)).text();
      const asked = Array.from(page.matchAll(/(?:src|href)="(\/[^"#]+\.\w+)"/g), match => match[1]!);
      assert(asked.some(path => path.endsWith(".webp")));
      for (const path of new Set([...asked, ...readdirSync("dist/_astro").map(name => "/_astro/" + name)])) {
        assert.equal((await fetch(new URL(path, base))).status, 200, path);
      }
      await tick();
    });
    let cookie = "";
    const local = (path: string, body?: object, extra: Record<string, string> = {}) =>
      fetch(new URL(path, base), {
        method: body ? "POST" : "GET",
        redirect: "manual",
        headers: { cookie, origin: base.origin, "content-type": "application/json", ...extra },
        body: body && JSON.stringify(body),
      });
    const read = async () =>
      (await (await local("/api/workspace")).json()) as import("../src/lib/contracts").Workspace;
    const action = async (payload: object) => {
      const res = await local("/api/upload", payload);
      assert.equal(res.status, 200);
      return (await res.json()) as { id: string; url: string };
    };
    await t.test("Wrangler loopback links switch to localhost before sign-in, leaving APIs and callbacks strict", async () => {
      const ip = new URL(base);
      ip.hostname = "127.0.0.1";
      for (const path of ["/", "/auth/login", "/auth/signup", "/dashboard?draft=example"]) {
        const redirect = await local(new URL(path, ip).href);
        assert.equal(redirect.status, 303);
        assert.equal(redirect.headers.get("location"), new URL(path, base).href);
        assert.equal(redirect.headers.has("set-cookie"), false);
      }
      for (const path of ["/auth/callback", "/oauth/youtube/callback", "/api/workspace"]) {
        assert.equal((await local(new URL(path, ip).href)).status, 403);
      }
      assert.equal((await local(new URL("/auth/logout", ip).href, {})).status, 403);
      assert.equal((await local("/api/upload", {}, { origin: ip.origin })).status, 403);
      const foreign = await mf.dispatchFetch("http://other.invalid:" + base.port + "/auth/login");
      assert.equal(foreign.status, 403);
    });
    await t.test(
      "built Astro middleware, AuthKit callback, sealed session refresh and YouTube authorization",
      async () => {
        assert.equal((await local("/dashboard")).status, 303);
        assert.equal((await local("/api/workspace")).status, 401);
        assert.equal((await local("/api/seed", {})).status, 404);
        const start = await local("/auth/signup");
        assert.equal(start.status, 303);
        const auth = new URL(start.headers.get("location")!);
        assert.equal(auth.origin, idp);
        challenge = auth.searchParams.get("code_challenge")!;
        cookie = start.headers.getSetCookie()[0]!.split(";")[0]!;
        const callback = new URL(auth.searchParams.get("redirect_uri")!);
        assert.equal(callback.origin, base.origin);
        callback.searchParams.set("code", "local-auth-code");
        callback.searchParams.set("state", auth.searchParams.get("state")!);
        const signedIn = await local(callback.href);
        assert.equal(signedIn.status, 303);
        cookie = signedIn.headers
          .getSetCookie()
          .find((c) => c.startsWith("__Host-pgoh="))!
          .split(";")[0]!;
        const dashboard = await local("/dashboard");
        assert.equal(dashboard.status, 200);
        const page = await dashboard.text();
        assert.match(page, /creator@example.invalid/);
        assert.match(page, /id="initial-workspace"[^>]*>\{.*"accounts":\[\]/);
        assert.match(dashboard.headers.get("cache-control") || "", /private, no-store/);
        assert.equal(refreshes, 1);
        assert.equal((await local("/api/upload", {}, { origin: "https://other.invalid" })).status, 403);
        const empty = await read();
        assert.equal(empty.localYouTubeLive, true);
        assert.equal(empty.previewOnly, false);
        assert.equal(empty.youtubePrivate, false);
        assert.deepEqual(empty.accounts, []);
        assert.deepEqual(empty.drafts, []);
        assert.equal(signingKeyReads, 1);
        for (const channel of channels) {
          const connection = await local("/api/connect", { provider: "youtube" });
          assert.equal(connection.status, 200);
          const google = new URL(((await connection.json()) as { url: string }).url);
          assert.equal(google.origin, "https://accounts.google.com");
          challenge = google.searchParams.get("code_challenge")!;
          const back = new URL(google.searchParams.get("redirect_uri")!);
          assert.equal(back.origin, base.origin);
          back.searchParams.set("code", "code-" + channel.id);
          back.searchParams.set("state", google.searchParams.get("state")!);
          assert.equal((await local(back.href)).status, 303);
          assert.equal((await local(back.href)).status, 400);
        }
        const connected = await read();
        assert.deepEqual(connected.accounts.map((a) => a.handle).sort(), channels.map((c) => "@" + c.id));
        assert.equal(connected.quota.remaining, 100);
      },
    );
    const { id } = await action({ action: "start", name: "blue.mp4", bytes: media.length });
    await t.test("direct multipart PUT, D1 finalization, replay and preview", async () => {
      const receipts: string[] = [];
      for (let i = 0; i < 2; i++) {
        const { url } = await action({ action: "sign", id, part: i + 1 });
        assert.equal(new URL(url).origin, base.origin);
        const send = (data: Buffer) =>
          fetch(url, {
            method: "PUT",
            body: new Uint8Array(data),
            redirect: "error",
            headers: { "Content-Type": "application/octet-stream" },
          });
        assert.equal((await send(clip.subarray(1))).status, 403);
        const part = await send(media.subarray(i * padding.length, (i + 1) * padding.length));
        assert.equal(part.status, 200);
        receipts.push(part.headers.get("etag")!.replaceAll('"', ""));
      }
      for (let i = 0; i < 2; i++)
        assert.equal((await action({ action: "complete", id, etags: receipts })).id, id);
      const video = await local("/api/media?id=" + id, undefined, { Range: "bytes=4-7" });
      assert.equal(video.status, 206);
      assert.equal(await video.text(), "ftyp");
    });

    await t.test(
      "double confirmation sends one clip exactly once to each of three authorized YouTube fixtures",
      async () => {
        const { accounts } = await read();
        const content = {
          title: "Blue </script><b>draft</b>",
          rights: true,
          music: true,
          disclosures: true,
          deadline: null,
          scheduledAt: null,
          defer: false,
          targets: channels.map((channel) => {
            const account = accounts.find((a) => a.handle === "@" + channel.id);
            assert(account);
            return {
              id: account.id,
              options: {
                title: "Blue " + channel.id,
                caption: "Original clip for " + channel.id,
                privacy: channel.privacy,
                synthetic: false,
                paidPromotion: false,
                madeForKids: false,
              },
            };
          }),
        };
        const post = async (route: string, payload: object) => {
          const response = await local("/api/" + route, payload);
          assert.equal(response.status, 200);
          return (await response.json()) as { revision: number; batchId: string };
        };
        const { revision } = await post("draft", { id, revision: 1, content });
        const rendered = await (await local("/dashboard?draft=" + id)).text();
        assert.ok(!rendered.includes(content.title));
        const initial = JSON.parse(rendered.match(/id="initial-workspace"[^>]*>(.*?)<\/script>/s)![1]!);
        assert.equal(initial.drafts[0].content.title, content.title);
        const confirmed = { id, revision, content, key: crypto.randomUUID() };
        await post("distribute", { ...confirmed, review: true });
        assert.equal((await read()).jobs.length, 0);
        const [a, b] = await Promise.all([post("distribute", confirmed), post("distribute", confirmed)]);
        assert(a.batchId && a.batchId === b.batchId);
        let view = await read();
        for (let i = 0; i < 60 && view.jobs.some((j) => ["queued", "processing"].includes(j.status)); i++) {
          await new Promise((resolve) => setTimeout(resolve, 500));
          view = await read();
        }
        assert.equal(view.jobs.length, 3);
        for (const channel of channels) {
          const job = view.jobs.find((j) => j.handle === "@" + channel.id);
          assert.equal(job?.status, "published", job?.message || "No confirmed result for " + channel.id);
          assert.equal(job?.providerId, "post-" + channel.id);
          assert.equal(channel.inserts, 1);
          assert.equal(channel.verified, 1);
          assert.equal(channel.chunks, 2);
          assert.equal(channel.received, media.length);
        }
        assert.equal(view.usage.published, 3);
        assert.equal(view.quota.remaining, 97);
        const end = await local("/auth/logout", {});
        assert.equal(end.status, 303);
        assert.equal(new URL(end.headers.get("location")!).searchParams.get("return_to"), base.origin + "/");
        assert.equal((await local("/api/workspace")).status, 401);
      },
    );

    await t.test("D1 reserves both counters atomically across concurrent requests", async () => {
      // Exercise the real D1 batch semantics for changes() at both limits.
      // Fixed UTC instants straddle the Pacific fall-back without changing day.
      const capacity = async (project: string, minutes = 0) => {
        const url = new URL("/quota?project=" + project + "&minutes=" + minutes, base);
        return await (await fetch(url)).json();
      };
      const reserve = async (project: string, count: number, minutes = 0) => {
        const url = new URL("/reserve?project=" + project + "&minutes=" + minutes, base);
        const outcomes = { accepted: 0, minute: 0, daily: 0 };
        for (let start = 0; start < count; start += 20) {
          const parallel = Array.from({ length: Math.min(count - start, 20) }, async () => {
            const response = await fetch(url, { method: "POST" });
            assert.equal(response.status, 200);
            return (await response.text()) as keyof typeof outcomes;
          });
          for (const kind of await Promise.all(parallel)) outcomes[kind]++;
        }
        return outcomes;
      };
      const reset = Date.parse("2026-11-02T08:00:00Z");
      assert.deepEqual(await capacity("standard"), { used: [], remaining: 100, reset });
      assert.deepEqual(await reserve("standard", 200), { accepted: 100, daily: 100, minute: 0 });
      assert.deepEqual(await capacity("standard"), { used: [100, 100], remaining: 0, reset });
      assert.deepEqual(await reserve("standard", 1, 1), { accepted: 0, daily: 1, minute: 0 });
      assert.deepEqual(await capacity("standard", 1), { used: [100, 100], remaining: 0, reset });
      assert.deepEqual(await reserve("expanded", 105), { accepted: 100, daily: 0, minute: 5 });
      assert.deepEqual(await capacity("expanded"), { used: [100, 100], remaining: 3, reset });
      assert.deepEqual(await reserve("expanded", 5, 1), { accepted: 3, daily: 2, minute: 0 });
      assert.deepEqual(await capacity("expanded", 1), { used: [103, 100, 3], remaining: 0, reset });
    });
  });
