import assert from "node:assert/strict";
import { appendFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";

import { runIndexer } from "../src/core/indexer.ts";
import { copyFixture, dbPathOf, emptyDir } from "./helpers.ts";

/** Every link by file path and qualified name: ids differ between two databases. */
function links(dbPath: string): string[] {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db
      .prepare(
        `SELECT sf.path || ' ' || sn.qualified_name || ' ' || e.kind || ' ' || e.confidence || ' ' ||
                COALESCE(e.line, 0) || ' -> ' || tf.path || ' ' || tn.qualified_name AS link
         FROM edges e JOIN nodes sn ON sn.id = e.source_id JOIN files sf ON sf.id = sn.file_id
         JOIN nodes tn ON tn.id = e.target_id JOIN files tf ON tf.id = tn.file_id`,
      )
      .all()
      .map((row) => String(row["link"]))
      .sort();
  } finally {
    db.close();
  }
}

/** Links after an incremental update must be exactly those of a fresh full analysis. */
async function assertSameAsFull(root: string): Promise<void> {
  await runIndexer(root);
  const fresh = path.join(emptyDir(), "full.db");
  const { execFileSync } = await import("node:child_process");
  const { indexerBinaryPath } = await import("../src/core/paths.ts");
  execFileSync(indexerBinaryPath(), ["index", root, "--db", fresh]);
  assert.deepEqual(links(dbPathOf(root)), links(fresh));
}

function edit(root: string, file: string, change: (text: string) => string): void {
  const full = path.join(root, file);
  writeFileSync(full, change(readFileSync(full, "utf8")));
}

describe("incremental link update", () => {
  it("matches a full analysis after each kind of change", async () => {
    const root = copyFixture("ts-basic");
    // A call found by name only (no import): its link must survive an edit of the callee's file.
    writeFileSync(path.join(root, "src/global-helper.ts"), "export function globalHelper() {\n  return 1;\n}\n");
    writeFileSync(path.join(root, "src/uses-global.ts"), "export function usesGlobal() {\n  return globalHelper();\n}\n");
    await runIndexer(root);
    edit(root, "src/global-helper.ts", (t) => t.replace("return 1;", "return 2;")); // body only, no import
    await assertSameAsFull(root);
    edit(root, "src/lib/math.ts", (t) => `${t}\n// only a comment\n`); // body only
    await assertSameAsFull(root);
    edit(root, "src/lib/math.ts", (t) => t.replace("export function add(", "export function addNumbers(")); // rename
    await assertSameAsFull(root);
    edit(root, "src/lib/math.ts", (t) => t.replace("export function addNumbers(", "export function add(")); // back
    await assertSameAsFull(root);
    edit(root, "src/lib/index.ts", (t) => t.replace('export * from "./format";', "")); // re-export removed
    await assertSameAsFull(root);
    appendFileSync(path.join(root, "src/services/base.ts"), "\nexport class Other {}\n"); // new class
    edit(root, "src/services/base.ts", (t) => t.replace("export abstract class BaseService {", "export abstract class BaseService extends Other {")); // inheritance
    await assertSameAsFull(root);
    rmSync(path.join(root, "src/lib/format.ts")); // removed file
    await assertSameAsFull(root);
  });
});
