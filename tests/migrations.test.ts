import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

const root = new URL("../migrations/", import.meta.url);
const sql = (file: string) => readFileSync(new URL(file, root), "utf8");
const legacy = ["accounts", "videos", "distributions", "settings"];
const privateTables = [
  "workspaces", "sessions", "oauth_states", "grants", "destinations",
  "drafts", "batches", "jobs", "upload_quota", "provider_activity",
];

for (const seeded of [false, true]) {
  test("additive migrations on " + (seeded ? "an existing populated demo" : "a clean database"), t => {
    const db = new DatabaseSync(":memory:");
    t.after(() => db.close());
    db.exec("PRAGMA foreign_keys = ON");
    db.exec(sql("0000_init.sql"));
    if (seeded) {
      db.exec(`
        INSERT INTO accounts(id,platform,handle,followers,created_at) VALUES ('a','youtube','@demo',32,12);
        INSERT INTO videos(id,title,views,created_at) VALUES ('v','Demo video',937,13);
        INSERT INTO distributions(id,video_id,platform,account_count,views,created_at)
          VALUES ('p','v','youtube',1,937,14);
        INSERT INTO settings(id,theme,blasts_used) VALUES ('app','light',3);
      `);
    }
    const snapshot = () => legacy.map(table => db.prepare("SELECT * FROM " + table).all());
    const before = snapshot();
    for (const file of readdirSync(root).filter(f => f.endsWith(".sql") && f !== "0000_init.sql").sort()) {
      db.exec(sql(file));
    }
    assert.deepEqual(snapshot(), before);
    for (const table of privateTables) assert.deepEqual(db.prepare("SELECT * FROM " + table).all(), []);
    db.exec("INSERT INTO workspaces(id,workos_id,created_at) VALUES ('new','workos-example',15)");
    assert.equal(db.prepare("SELECT theme FROM workspaces WHERE id='new'").get()?.theme, "dark");
    for (const table of ["drafts", "destinations", "jobs"]) {
      assert.deepEqual(db.prepare("SELECT * FROM " + table + " WHERE workspace_id='new'").all(), []);
    }
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
    assert.equal(db.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
  });
}
