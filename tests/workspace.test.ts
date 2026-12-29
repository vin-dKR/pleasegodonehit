import assert from "node:assert/strict";
import { test } from "node:test";
import type { APIContext } from "astro";
import type { Draft, Workspace } from "../src/lib/contracts";
import { pacificDay } from "../src/lib/quota";
import { workspace } from "../src/lib/workspace";
import { GET as getDraft } from "../src/pages/api/draft";
import { GET as getWorkspace } from "../src/pages/api/workspace";
import { database } from "./d1";

const user = {
  id: "user-a",
  email: "a@example.invalid",
  workspaceId: "a",
  sessionId: "session-a",
  sessionKey: "key-a",
};
const size = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

async function fixture(accounts: number) {
  const db = database();
  await db.exec(`
    INSERT INTO workspaces(id,workos_id,theme,created_at) VALUES ('a','user-a','light',1),('b','user-b','dark',1);
    INSERT INTO destinations(id,workspace_id,provider,external_id,handle,status,updated_at)
      VALUES ('other','b','x','other','@other','active',1), ('removed','a','x','removed','@removed','disconnected',1);
    INSERT INTO drafts(id,workspace_id,object_key,name,bytes,media,content,status,created_at,updated_at)
      VALUES ('other','b','secret-key','secret',99,'{}','{"title":"secret"}','ready',1,1),
        ('partial','a','partial-key','incomplete',100,'{}','{}','uploading',1,1);
  `);
  if (accounts) {
    await db
      .prepare(
        `
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<?)
      INSERT INTO destinations(id,workspace_id,provider,external_id,handle,status,details,updated_at)
        SELECT printf('acct-%05d',i),'a',
          CASE i%5 WHEN 1 THEN 'youtube' WHEN 2 THEN 'instagram' WHEN 3 THEN 'facebook'
            WHEN 4 THEN 'tiktok' ELSE 'x' END,
          'external-'||i,'@creator'||i,CASE WHEN i%71=0 THEN 'needs_reconnect' ELSE 'active' END,
          'private provider details',1 FROM n
    `,
      )
      .bind(accounts)
      .run();
  }
  await db
    .prepare("INSERT INTO upload_quota(id,used,reset) VALUES (?,7,?)")
    .bind("project:" + pacificDay(Date.now()).day, pacificDay(Date.now()).reset)
    .run();

  // Count binding calls separately from the SQL statements within each batch.
  const sql: string[] = [];
  const batches: number[] = [];
  let transferred = 0;
  const DB = {
    ...db,
    prepare(query: string) {
      sql.push(query);
      return db.prepare(query);
    },
    async batch<T>(statements: D1PreparedStatement[]) {
      batches.push(statements.length);
      const reply = await db.batch<T>(statements);
      transferred += size(reply);
      return reply;
    },
  };
  const env = { DB, YOUTUBE_PROJECT: "project", PREVIEW_ONLY: "true" } as Env;
  function calls() {
    return {
      sql: [...sql],
      batches: [...batches],
      transferred,
      trips: sql.length - batches.reduce((total, n) => total + n - 1, 0),
    };
  }
  function reset() {
    sql.length = batches.length = transferred = 0;
  }
  async function read(path: string, ws = "a") {
    reset();
    const url = new URL(path, "https://example.invalid");
    const route = url.pathname === "/api/draft" ? getDraft : getWorkspace;
    return route({ url, locals: { runtime: { env }, user: { ...user, workspaceId: ws } } } as APIContext);
  }
  return { env, db, calls, reset, read };
}

async function addClips(db: D1Database) {
  // Equal timestamps exercise the ID tie-breaker for both cursors.
  const targets = Array.from({ length: 20 }, (_, i) => ({
    id: "acct-" + i,
    options: { caption: "c".repeat(9000), privacy: "private" },
  }));
  await db
    .prepare(
      `
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<81)
    INSERT INTO drafts(id,workspace_id,object_key,name,bytes,media,content,status,revision,created_at,updated_at)
      SELECT printf('d-%03d',i),'a','private/'||i,'clip-'||i||'.mp4',50,
        '{"width":100,"height":150,"duration":30}',
        json_object('title','Title '||i,'targets',json(?)),'ready',2,42,50 FROM n
  `,
    )
    .bind(JSON.stringify(targets))
    .run();
  await db.exec(`
    INSERT INTO batches(id,workspace_id,request_key,digest,draft_id,revision,snapshot,created_at)
      SELECT 'b-'||id,workspace_id,id,'digest',id,2,json_object('title',content->>'title'),42
      FROM drafts WHERE status='ready';
    INSERT INTO jobs(id,workspace_id,batch_id,destination,provider,fingerprint,dedup,status,
      scheduled_at,defer,due,created_at,updated_at)
      SELECT 'j-'||draft_id,workspace_id,id,CASE WHEN workspace_id='a' THEN 'acct-00001' ELSE 'other' END,
        'youtube',id,'original',CASE WHEN CAST(substr(draft_id,3) AS INTEGER)%2=1 THEN 'published' ELSE 'queued' END,
        42,0,42,42,42 FROM batches;
  `);
}

test("initial read batches all sections and paginates destinations without truncation or empty calls", async () => {
  for (const [count, trips] of [
    [0, 1],
    [500, 1],
    [501, 2],
    [1201, 3],
  ] as const) {
    const { env, calls } = await fixture(count);
    const data = await workspace(env, user, new URLSearchParams());
    assert.deepEqual(calls().batches, [6]);
    assert.equal(calls().trips, trips);
    assert.equal(data.theme, "light");
    assert.equal(data.previewOnly, true);
    assert.equal(data.quota.remaining, 93);
    assert.deepEqual(data.usage, { published: 0, pending: 0, drafts: 0, bytes: 0 });
    assert.equal(data.accounts.length, count);
    assert.equal(new Set(data.accounts.map((a) => a.id)).size, count);
    if (count) assert.equal(data.accounts.at(-1)?.handle, "@creator" + count);
    if (count === 500) {
      for (const network of ["youtube", "instagram", "facebook", "tiktok", "x"])
        assert.equal(data.accounts.filter((a) => a.provider === network).length, 100);
      assert(data.accounts.some((a) => a.status === "needs_reconnect"));
    }
    assert.doesNotMatch(JSON.stringify(data), /private provider details|@other|@removed|secret-key/);
  }
});

test("summary cutoff is measured in UTF-8 bytes and fetching full content requires owning the ready draft", async () => {
  const { db, read, calls } = await fixture(0);
  const exact = { title: "Limit", note: "" };
  exact.note = "a".repeat(4096 - size(exact));
  const larger = { title: "Large", note: "é".repeat(2050) };
  assert.equal(size(exact), 4096);
  assert(size(larger) > 4096 && JSON.stringify(larger).length < 4096);
  for (const [id, content] of [
    ["exact", exact],
    ["larger", larger],
  ] as const) {
    await db
      .prepare(
        `INSERT INTO drafts(id,workspace_id,object_key,name,bytes,media,content,status,created_at,updated_at)
      VALUES (?,'a',?,'clip.mp4',50,'{}',?,'ready',1,1)`,
      )
      .bind(id, id, JSON.stringify(content))
      .run();
  }
  const data = (await (await read("/api/workspace?scope=clips")).json()) as Pick<
    Workspace,
    "drafts" | "before"
  >;
  assert.deepEqual(Object.keys(data).sort(), ["before", "drafts"]);
  assert.equal(calls().trips, 1);
  assert.equal(data.drafts.length, 2);
  assert.deepEqual(data.drafts.find((d) => d.id === "exact")?.content, exact);
  assert.equal(data.drafts.find((d) => d.id === "exact")?.summary, undefined);
  assert.deepEqual(data.drafts.find((d) => d.id === "larger")?.content, { title: "Large" });
  assert.equal(data.drafts.find((d) => d.id === "larger")?.summary, true);
  const full = (await (await read("/api/draft?id=larger")).json()) as Draft;
  assert.equal(calls().trips, 1);
  assert.deepEqual(full.content, larger);
  assert.equal(full.summary, undefined);
  for (const path of [
    "/api/draft",
    "/api/draft?id=other&workspace_id=b",
    "/api/draft?id=partial",
    "/api/draft?id=missing",
  ])
    assert.equal((await read(path)).status, 404);
  assert.equal((await read("/api/draft?id=larger&workspace_id=a", "b")).status, 404);
  assert.equal((await read("/api/workspace?scope=unknown")).status, 400);
});

test("large library projects summaries inside D1 and pins the exact selected draft without shifting the cursor", async () => {
  const { db, read, calls } = await fixture(500);
  await addClips(db);
  const load = async (query: string) => (await (await read("/api/workspace?" + query)).json()) as Workspace;
  const first = await load("draft=other");
  assert.equal(calls().trips, 1);
  assert(calls().transferred < 150_000, "multi-megabyte draft JSON was returned from D1");
  assert.equal(first.drafts.length, 40);
  assert.equal(first.before, "42:d-042");
  assert(first.drafts.every((d) => d.summary && !d.content.targets));
  assert.doesNotMatch(JSON.stringify(first), /secret-key|private\/|@other|partial-key/);
  for (const id of ["d-081", "d-041", "d-001"]) {
    const data = await load("draft=" + id);
    assert.equal(calls().trips, 1);
    assert.equal(data.before, first.before);
    assert.equal(data.drafts.length, id === "d-081" ? 40 : 41);
    assert.deepEqual(
      data.drafts.slice(0, 40).map((d) => d.id),
      first.drafts.map((d) => d.id),
    );
    const selected = data.drafts.filter((d) => !d.summary);
    assert.equal(selected.length, 1);
    assert.equal(selected[0]?.id, id);
    assert.equal(selected[0]?.content.targets?.length, 20);
  }
  const second = await load("scope=clips&before=" + first.before);
  assert.equal(calls().trips, 1);
  assert.equal(calls().sql.length, 1);
  assert.doesNotMatch(calls().sql[0]!, /jobs|destinations|upload_quota/);
  assert.equal(second.before, "42:d-002");
  const last = await load("scope=clips&before=" + second.before);
  assert.equal(last.before, null);
  assert.equal(last.drafts.length, 1);
  assert.equal(new Set([...first.drafts, ...second.drafts, ...last.drafts].map((d) => d.id)).size, 81);
  const pinned = await load("scope=clips&before=" + second.before + "&draft=d-080");
  assert.equal(pinned.before, null);
  assert.deepEqual(
    pinned.drafts.map((d) => d.id),
    ["d-001", "d-080"],
  );
  assert.equal(pinned.drafts[1]?.content.targets?.length, 20);
});

test("results-only refresh returns the requested jobs page, aggregate usage and shared quota in one call", async () => {
  const { db, read, calls } = await fixture(1201);
  await addClips(db);
  const get = async (cursor = "") => {
    const path = "/api/workspace?scope=results&workspace_id=b&draft=other&jobsBefore=" + cursor;
    const data = (await (await read(path)).json()) as Pick<
      Workspace,
      "jobs" | "jobsBefore" | "usage" | "quota"
    >;
    assert.deepEqual(Object.keys(data).sort(), ["jobs", "jobsBefore", "quota", "usage"]);
    assert.equal(calls().trips, 1);
    assert.deepEqual(calls().batches, [3]);
    assert.doesNotMatch(calls().sql.join(" "), /group_name|media|content->|SELECT theme/);
    assert.deepEqual(data.usage, { published: 41, pending: 40, drafts: 81, bytes: 4050 });
    assert.equal(data.quota.remaining, 93);
    assert(data.jobs.every((j) => j.handle === "@creator1" && typeof j.retryable === "boolean"));
    return data;
  };
  const first = await get();
  const second = await get(first.jobsBefore!);
  const last = await get(second.jobsBefore!);
  assert.equal(first.jobs.length, 40);
  assert.equal(second.jobs.length, 40);
  assert.equal(last.jobs.length, 1);
  assert.equal(last.jobsBefore, null);
  assert.equal(new Set([...first.jobs, ...second.jobs, ...last.jobs].map((j) => j.id)).size, 81);
});
