/**
 * Shared test helpers: temporary copies of fixture projects and graph queries.
 */
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after } from "node:test";

const FIXTURES = path.join(import.meta.dirname, "fixtures");

// Tests (and the skelton processes they start) keep their project list in a temporary folder,
// never in the real settings of the person running them.
process.env["SKELTON_HOME"] ??= mkdtempSync(path.join(tmpdir(), "skelton-home-"));
const created: string[] = [];

after(() => {
  for (const dir of created) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); // Windows: EBUSY
});

/** Fresh copy of tests/fixtures/<name> in a temporary folder, deleted after the test file. */
export function copyFixture(name: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), `skelton-${name}-`));
  created.push(dir);
  cpSync(path.join(FIXTURES, name), dir, { recursive: true });
  return dir;
}

/** Empty temporary folder, deleted after the test file. */
export function emptyDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "skelton-empty-"));
  created.push(dir);
  return dir;
}

export function dbPathOf(root: string): string {
  return path.join(root, ".skelton", "graph.db");
}

/** Edges as readable lines: "Cart -renders-> Price [EXTRACTED]" (contains edges left out). */
export function edgeLines(root: string): string[] {
  const db = new DatabaseSync(dbPathOf(root), { readOnly: true });
  try {
    return db
      .prepare(
        `SELECT s.qualified_name AS s, e.kind AS k, t.qualified_name AS t, e.confidence AS c
         FROM edges e JOIN nodes s ON s.id = e.source_id JOIN nodes t ON t.id = e.target_id
         WHERE e.kind <> 'contains' ORDER BY 1, 2, 3`,
      )
      .all()
      .map((r) => `${String(r["s"])} -${String(r["k"])}-> ${String(r["t"])} [${String(r["c"])}]`);
  } finally {
    db.close();
  }
}

/** One row per symbol: "kind qualified_name" (files left out). */
export function symbolLines(root: string): string[] {
  const db = new DatabaseSync(dbPathOf(root), { readOnly: true });
  try {
    return db
      .prepare("SELECT kind, qualified_name FROM nodes WHERE kind <> 'file' ORDER BY qualified_name")
      .all()
      .map((r) => `${String(r["kind"])} ${String(r["qualified_name"])}`);
  } finally {
    db.close();
  }
}

export function queryAll(root: string, sql: string): Record<string, unknown>[] {
  const db = new DatabaseSync(dbPathOf(root), { readOnly: true });
  try {
    return db.prepare(sql).all();
  } finally {
    db.close();
  }
}
