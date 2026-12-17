import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";

import { runIndexer } from "../src/core/indexer.ts";
import { dbPathOf, emptyDir } from "./helpers.ts";

function write(root: string, file: string, text: string): void {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
}

function query(root: string, sql: string): string[] {
  const db = new DatabaseSync(dbPathOf(root), { readOnly: true });
  try {
    return db.prepare(sql).all().map((row) => String(Object.values(row)[0])).sort();
  } finally {
    db.close();
  }
}

function links(root: string): string[] {
  return query(
    root,
    `SELECT sf.path || ':' || s.qualified_name || ' -> ' || tf.path || ':' || t.qualified_name || ' ' || e.kind
       || ' ' || e.confidence FROM edges e
     JOIN nodes s ON s.id = e.source_id JOIN files sf ON sf.id = s.file_id
     JOIN nodes t ON t.id = e.target_id JOIN files tf ON tf.id = t.file_id WHERE e.kind <> 'contains'`,
  );
}

function project(): string {
  const root = emptyDir();
  write(root, "go.mod", "module example.com/shop\n\ngo 1.22\n");
  write(root, "store/store.go", [
    "package store",
    "",
    "// Store keeps orders.",
    "type Store struct {",
    "\tBase",
    "\tname string",
    "}",
    "",
    "func New() *Store { return &Store{} }",
    "",
  ].join("\n"));
  write(root, "store/save.go", "package store\n\nfunc (s *Store) Save() error {\n\ts.validate()\n\treturn nil\n}\n");
  write(root, "store/base.go", "package store\n\ntype Base struct{}\n\nfunc (b *Base) validate() {}\n\nfunc helper() {}\n");
  write(root, "util/len.go", "package util\n\nfunc len() int { return 0 }\n");
  write(root, "cmd/main.go", [
    "package main",
    "",
    "import (",
    '\t"fmt"',
    '\tdb "example.com/shop/store"',
    ")",
    "",
    "func main() {",
    "\ts := db.New()",
    "\ts.Save()",
    "\tfmt.Println(len(\"x\"))",
    "}",
    "",
  ].join("\n"));
  return root;
}

describe("Go", () => {
  it("finds functions, types, methods on their type, exports and docs", async () => {
    const root = project();
    await runIndexer(root);
    assert.deepEqual(
      query(root, "SELECT kind || ' ' || qualified_name || ' ' || exported FROM nodes WHERE kind <> 'file'"),
      [
        "class Base 1",
        "class Store 1",
        "function New 1",
        "function helper 0",
        "function len 0",
        "function main 0",
        "method Base.validate 0",
        "method Store.Save 0",
      ],
    );
    assert.deepEqual(query(root, "SELECT doc FROM nodes WHERE name = 'Store'"), ["Store keeps orders."]);
  });

  it("links packages, methods declared in other files, embedding and instantiation", async () => {
    const root = project();
    await runIndexer(root);
    const all = links(root);
    for (const expected of [
      "cmd/main.go:cmd/main.go -> store/store.go:store/store.go imports EXTRACTED", // folder named file
      "cmd/main.go:main -> store/store.go:New calls EXTRACTED", // through the alias db
      "store/store.go:Store -> store/base.go:Base extends EXTRACTED", // embedded, other file
      "store/store.go:New -> store/store.go:Store instantiates EXTRACTED",
      "store/save.go:Store.Save -> store/base.go:Base.validate calls EXTRACTED", // receiver, promoted method
    ]) {
      assert.ok(all.includes(expected), `missing: ${expected}\n${all.join("\n")}`);
    }
    // len is Go's built-in: never another package's function of the same name.
    assert.ok(!all.some((l) => l.includes("util/len.go:len")), all.join("\n"));
  });
});
