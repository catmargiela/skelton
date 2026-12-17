/**
 * The C++ indexer, driven through runIndexer(): symbols, links, confidence, incremental runs.
 */
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { runIndexer } from "../src/core/indexer.ts";
import { copyFixture, edgeLines, queryAll, symbolLines } from "./helpers.ts";

describe("indexer: symbols", async () => {
  const root = copyFixture("ts-basic");
  const summary = await runIndexer(root);

  it("indexes every supported file and reports syntax errors", () => {
    assert.equal(summary.filesScanned, 10);
    assert.equal(summary.filesIndexed, 10);
    assert.equal(summary.filesWithErrors, 1);
  });

  it("finds functions, classes, methods, interfaces, types and enums", () => {
    const symbols = symbolLines(root);
    for (const expected of [
      "function add", "function double", "function square", "function internalHelper",
      "class UserService", "method UserService.find", "method UserService.handle",
      "interface Repository", "type User", "enum Role", "function Price", "function Cart",
      "variable service", "class Dog", "method Dog.bark",
    ]) {
      assert.ok(symbols.includes(expected), `missing symbol: ${expected}`);
    }
  });

  it("keeps signature, doc comment and export status", () => {
    const [add] = queryAll(root, "SELECT signature, doc, exported FROM nodes WHERE name = 'add'");
    assert.deepEqual({ ...add }, {
      signature: "function add(a: number, b: number): number",
      doc: "Adds two numbers.",
      exported: 1,
    });
    const [square] = queryAll(root, "SELECT exported FROM nodes WHERE name = 'square'");
    assert.equal(square?.["exported"], 2, "default export");
  });

  it("splits names into words for search", () => {
    const rows = queryAll(
      root,
      "SELECT n.name FROM nodes_fts f JOIN nodes n ON n.id = f.rowid WHERE nodes_fts MATCH 'service'",
    );
    assert.ok(rows.some((r) => r["name"] === "UserService"));
  });
});

describe("indexer: links", async () => {
  const root = copyFixture("ts-basic");
  await runIndexer(root);
  const edges = edgeLines(root);

  for (const expected of [
    "double -calls-> add [EXTRACTED]",                       // same file
    "UserService.total -calls-> add [EXTRACTED]",            // namespace import through a barrel
    "UserService.total -calls-> formatPrice [EXTRACTED]",    // export * re-export
    "UserService.total -calls-> square [EXTRACTED]",         // default import
    "UserService.find -calls-> BaseService.log [EXTRACTED]", // this.log() inherited
    "UserService.handle -calls-> UserService.find [EXTRACTED]",
    "UserService -extends-> BaseService [EXTRACTED]",
    "UserService -implements-> Repository [EXTRACTED]",
    "Dog -extends-> Animal [EXTRACTED]",
    "service -instantiates-> UserService [EXTRACTED]",
    "Cart -renders-> Price [EXTRACTED]",
    "List -renders-> Price [EXTRACTED]",                     // inside a <>…</> fragment
    "Cart -calls-> UserService.total [INFERRED]",            // service.total(): guessed from `new`
    "src/components/Cart.tsx -imports-> src/components/Price.tsx [EXTRACTED]",
    "src/lib/index.ts -imports-> src/lib/math.ts [EXTRACTED]",
  ]) {
    it(`finds ${expected}`, () => assert.ok(edges.includes(expected), `edges were:\n${edges.join("\n")}`));
  }

  it("creates no link to packages (react, path)", () => {
    assert.ok(!edges.some((e) => /-> (memo|join|Number)\b/.test(e)), edges.join("\n"));
  });
});

describe("indexer: incremental runs", () => {
  it("skips unchanged files on a second run", async () => {
    const root = copyFixture("ts-basic");
    await runIndexer(root);
    const second = await runIndexer(root);
    assert.equal(second.filesIndexed, 0);
    assert.equal(second.filesUnchanged, 10);
  });

  it("reindexes only the edited file and updates links from other files", async () => {
    const root = copyFixture("ts-basic");
    await runIndexer(root);
    const math = path.join(root, "src/lib/math.ts");
    appendFileSync(math, "\nexport function triple(n: number) { return add(n, double(n)); }\n");
    const summary = await runIndexer(root);
    assert.equal(summary.filesIndexed, 1);
    const edges = edgeLines(root);
    assert.ok(edges.includes("triple -calls-> add [EXTRACTED]"));
    assert.ok(edges.includes("UserService.total -calls-> add [EXTRACTED]"), "links into the edited file survive");
  });

  it("removes deleted files and the links that pointed to them", async () => {
    const root = copyFixture("ts-basic");
    await runIndexer(root);
    rmSync(path.join(root, "src/lib/format.ts"));
    const summary = await runIndexer(root);
    assert.equal(summary.filesRemoved, 1);
    assert.ok(!edgeLines(root).some((e) => e.includes("formatPrice")));
  });

  it("handles a renamed file", async () => {
    const root = copyFixture("ts-basic");
    await runIndexer(root);
    renameSync(path.join(root, "src/legacy.js"), path.join(root, "src/old.js"));
    const summary = await runIndexer(root);
    assert.equal(summary.filesRemoved, 1);
    assert.equal(summary.filesIndexed, 1);
    assert.ok(edgeLines(root).includes("Dog -extends-> Animal [EXTRACTED]"));
  });
});

describe("indexer: which files", () => {
  it("skips tests with excludeTests, and .skeltonignore patterns", async () => {
    const root = copyFixture("ts-basic");
    mkdirSync(path.join(root, "src/__tests__"));
    writeFileSync(path.join(root, "src/__tests__/a.ts"), "export const a = 1;\n");
    writeFileSync(path.join(root, "src/lib/math.test.ts"), "export const b = 2;\n");
    writeFileSync(path.join(root, ".skeltonignore"), "src/components/\n");
    const summary = await runIndexer(root, { excludeTests: true });
    assert.equal(summary.filesScanned, 7); // 10 - 3 components; both test files skipped
  });

  it("works with accented file and folder names", async () => {
    const root = copyFixture("ts-basic");
    mkdirSync(path.join(root, "src/données"));
    writeFileSync(path.join(root, "src/données/élève.ts"), "export function noter() { return 1; }\n");
    await runIndexer(root);
    const rows = queryAll(root, "SELECT path FROM files WHERE path LIKE '%élève%'");
    assert.deepEqual(rows.map((r) => r["path"]), ["src/données/élève.ts"]);
  });
});
