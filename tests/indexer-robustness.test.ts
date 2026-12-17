/**
 * Regression tests for problems found in code review: symlinks, --db paths,
 * foreign databases, .skeltonignore with a BOM.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";

import { runIndexer } from "../src/core/indexer.ts";
import { indexerBinaryPath } from "../src/core/paths.ts";
import { copyFixture, emptyDir, queryAll } from "./helpers.ts";

function indexer(args: string[], cwd: string) {
  return spawnSync(indexerBinaryPath(), args, { cwd, encoding: "utf8" });
}

describe("indexer robustness", () => {
  it("indexes a symlinked file under its own path, without a duplicate", async (t) => {
    const root = copyFixture("ts-basic");
    try {
      symlinkSync(path.join(root, "src/lib/math.ts"), path.join(root, "src/math-link.ts"));
    } catch {
      t.skip("symlinks need extra rights on this system (Windows without developer mode)");
      return;
    }
    const summary = await runIndexer(root);
    assert.equal(summary.filesIndexed, 11);
    const paths = queryAll(root, "SELECT path FROM files WHERE path LIKE '%math%' ORDER BY path").map((r) => r["path"]);
    assert.deepEqual(paths, ["src/lib/math.ts", "src/math-link.ts"]);
  });

  it("accepts --db with a bare file name", () => {
    const root = copyFixture("ts-basic");
    const result = indexer(["index", ".", "--db", "graph.db"], root);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(existsSync(path.join(root, "graph.db")));
  });

  it("refuses to overwrite a database it did not create", () => {
    const dir = emptyDir();
    const foreign = path.join(dir, "important.db");
    const db = new DatabaseSync(foreign);
    db.exec("CREATE TABLE invoices (id INTEGER PRIMARY KEY); INSERT INTO invoices VALUES (1);");
    db.close();
    const result = indexer(["index", copyFixture("ts-basic"), "--db", foreign], dir);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /did not create/);
    const check = new DatabaseSync(foreign, { readOnly: true });
    assert.equal(check.prepare("SELECT COUNT(*) AS n FROM invoices").get()?.["n"], 1);
    check.close();
  });

  it("reads a .skeltonignore saved with a BOM", async () => {
    const root = copyFixture("ts-basic");
    writeFileSync(path.join(root, ".skeltonignore"), "﻿src/components/\n");
    const summary = await runIndexer(root);
    assert.equal(summary.filesScanned, 7);
  });

  it("ignores locals of file-level callbacks and strips comments from signatures", async () => {
    const root = copyFixture("ts-basic");
    writeFileSync(
      path.join(root, "src/setup.ts"),
      [
        "describe(() => { const local = 1; });",
        "export const load = (",
        "  /** where from */ url: string, // trailing note",
        ") => url;",
        "",
      ].join("\n"),
    );
    await runIndexer(root);
    assert.deepEqual(queryAll(root, "SELECT name FROM nodes WHERE name = 'local'"), []);
    const [load] = queryAll(root, "SELECT signature FROM nodes WHERE name = 'load'");
    assert.equal(load?.["signature"], "const load = ( url: string, )");
  });

  it("parses every file again once when the extractor version changes", async () => {
    const root = copyFixture("ts-basic");
    await runIndexer(root);
    const db = new DatabaseSync(path.join(root, ".skelton", "graph.db"));
    db.exec("UPDATE meta SET value = '0' WHERE key = 'extractor_version'");
    db.close();
    assert.equal((await runIndexer(root)).filesIndexed, 10);
    assert.equal((await runIndexer(root)).filesIndexed, 0);
  });

  it("gives the same links on every run", async () => {
    const a = copyFixture("ts-basic");
    const b = copyFixture("ts-basic");
    await runIndexer(a, { threads: 1 });
    await runIndexer(b, { threads: 8 });
    const sql = `SELECT s.qualified_name AS s, e.kind AS k, t.qualified_name AS t, e.confidence AS c
                 FROM edges e JOIN nodes s ON s.id = e.source_id JOIN nodes t ON t.id = e.target_id ORDER BY 1, 2, 3`;
    assert.deepEqual(queryAll(a, sql), queryAll(b, sql));
  });
});
