import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

// D1-shaped fixture backed by the actual SQLite migrations. No account,
// network access or remote writes. Test SQL against the 100-binding limit.
export function database(): D1Database {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  const dir = new URL("../migrations/", import.meta.url);
  for (const file of readdirSync(dir).filter(f => f.endsWith(".sql")).sort()) {
    db.exec(readFileSync(new URL(file, dir), "utf8"));
  }

  class Statement {
    constructor(readonly sql: string, readonly params: SQLInputValue[] = []) {}

    bind(...params: SQLInputValue[]) {
      if (params.length > 100) throw new Error("D1 parameter limit exceeded");
      return new Statement(this.sql, params);
    }

    execute() {
      // StatementSync.all() also runs writes, including RETURNING.
      const results = db.prepare(this.sql).all(...this.params).map(row => ({ ...row }));
      const stats = db.prepare("SELECT changes() AS changes, last_insert_rowid() AS id").get()!;
      const changes = /^\s*(SELECT|PRAGMA)\b/i.test(this.sql) ? 0 : Number(stats.changes);
      return {
        results, success: true,
        meta: { changes, rows_read: results.length, rows_written: changes,
          last_row_id: Number(stats.id), changed_db: changes > 0, duration: 0, size_after: 0 },
      };
    }

    async first(column?: string) {
      const row = this.execute().results[0];
      if (!row) return null;
      return column ? row[column] : row;
    }

    async run() { return this.execute(); }
    async all() { return this.execute(); }
    async raw(options?: { columnNames: boolean }) {
      const values = this.execute().results.map(row => Object.values(row));
      if (options?.columnNames) values.unshift(db.prepare(this.sql).columns().map(col => col.name));
      return values;
    }
  }

  const fixture = {
    prepare: (sql: string) => new Statement(sql),
    async exec(sql: string) {
      db.exec(sql);
      return { duration: 0, count: 1 };
    },
    async batch(statements: Statement[]) {
      db.exec("BEGIN");
      try {
        const results = statements.map(s => s.execute());
        db.exec("COMMIT");
        return results;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
    withSession() { return fixture; },
    getBookmark() { return null; },
  };
  return fixture as unknown as D1Database;
}
