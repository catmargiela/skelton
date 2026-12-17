/**
 * getStatus(): content of the index and changes made on disk since.
 */
import assert from "node:assert/strict";
import { rmSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { runIndexer } from "../src/core/indexer.ts";
import { getStatus } from "../src/core/status.ts";
import { copyFixture } from "./helpers.ts";

describe("status", () => {
  it("says when a project is not indexed yet", async () => {
    const root = copyFixture("ts-basic");
    const status = await getStatus(root);
    assert.equal(status.indexed, false);
  });

  it("summarizes what the index contains", async () => {
    const root = copyFixture("ts-basic");
    await runIndexer(root);
    const status = await getStatus(root);
    assert.ok(status.indexed);
    assert.equal(status.files, 10);
    assert.equal(status.filesWithErrors, 1);
    assert.deepEqual({ ...status.languages }, { typescript: 6, tsx: 3, javascript: 1 });
    assert.equal(status.nodesByKind["class"], 4); // UserService, BaseService, Animal, Dog
    assert.equal(status.edgesByConfidence["INFERRED"], 1);
    assert.deepEqual(status.changes, { added: [], modified: [], deleted: [] });
  });

  it("lists files added, modified and deleted since the last run", async () => {
    const root = copyFixture("ts-basic");
    await runIndexer(root);
    writeFileSync(path.join(root, "src/new.ts"), "export const x = 1;\n");
    const math = path.join(root, "src/lib/math.ts");
    const future = new Date(Date.now() + 10_000);
    utimesSync(math, future, future);
    rmSync(path.join(root, "src/legacy.js"));
    const status = await getStatus(root);
    assert.ok(status.indexed);
    assert.deepEqual(status.changes, {
      added: ["src/new.ts"],
      modified: ["src/lib/math.ts"],
      deleted: ["src/legacy.js"],
    });
  });
});
