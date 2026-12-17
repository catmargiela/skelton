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
  write(root, "Cargo.toml", '[package]\nname = "shop-core"\nversion = "0.1.0"\n');
  write(root, "src/lib.rs", "pub mod store;\nmod util;\n\npub use store::Store;\n");
  write(root, "src/store/mod.rs", [
    "mod save;",
    "",
    "/// Keeps orders.",
    "pub struct Store {",
    "    name: String,",
    "}",
    "",
    "pub trait Validate {",
    "    fn validate(&self) -> bool;",
    "}",
    "",
    "impl Store {",
    "    pub fn new() -> Self {",
    "        Store { name: String::new() }",
    "    }",
    "}",
    "",
    "impl Validate for Store {",
    "    fn validate(&self) -> bool { true }",
    "}",
    "",
  ].join("\n"));
  write(root, "src/store/save.rs", [
    "use super::Store;",
    "use crate::util::{helper, Helper as H};",
    "",
    "impl Store {",
    "    pub fn save(&self) {",
    "        self.check();",
    "        helper();",
    "        H::run();",
    "    }",
    "    fn check(&self) {}",
    "}",
    "",
  ].join("\n"));
  write(root, "src/util.rs", "pub fn helper() {}\n\npub struct Helper;\n\nimpl Helper {\n    pub fn run() {}\n}\n");
  write(root, "src/main.rs", [
    "use shop_core::store::Store;",
    "",
    "fn main() {",
    "    let s = Store::new();",
    "    s.save();",
    "}",
    "",
  ].join("\n"));
  return root;
}

describe("Rust", () => {
  it("finds items, impl methods on their type, visibility and docs", async () => {
    const root = project();
    await runIndexer(root);
    assert.deepEqual(
      query(root, "SELECT kind || ' ' || qualified_name || ' ' || exported FROM nodes WHERE kind <> 'file'"),
      [
        "class Helper 1",
        "class Store 1",
        "function helper 1",
        "function main 0",
        "interface Validate 1",
        "method Helper.run 1", // pub fn
        "method Store.check 0",
        "method Store.new 1",
        "method Store.save 1",
        "method Store.validate 0",
        "method Validate.validate 0",
      ],
    );
    assert.deepEqual(query(root, "SELECT doc FROM nodes WHERE name = 'Store'"), ["Keeps orders."]);
  });

  it("links modules, use paths, impl blocks in other files and trait implementations", async () => {
    const root = project();
    await runIndexer(root);
    const all = links(root);
    for (const expected of [
      "src/lib.rs:src/lib.rs -> src/store/mod.rs:src/store/mod.rs imports EXTRACTED", // pub mod store;
      "src/lib.rs:src/lib.rs -> src/util.rs:src/util.rs imports EXTRACTED", // mod util;
      "src/store/mod.rs:src/store/mod.rs -> src/store/save.rs:src/store/save.rs imports EXTRACTED",
      "src/store/save.rs:src/store/save.rs -> src/util.rs:src/util.rs imports EXTRACTED", // use crate::util
      "src/store/mod.rs:Store -> src/store/mod.rs:Validate implements EXTRACTED",
      "src/store/mod.rs:Store.new -> src/store/mod.rs:Store instantiates EXTRACTED",
      "src/store/save.rs:Store.save -> src/store/save.rs:Store.check calls EXTRACTED", // self.
      "src/store/save.rs:Store.save -> src/util.rs:helper calls EXTRACTED",
      "src/store/save.rs:Store.save -> src/util.rs:Helper.run calls EXTRACTED", // alias, impl method
      "src/main.rs:main -> src/store/mod.rs:Store.new calls EXTRACTED", // through the crate name
    ]) {
      assert.ok(all.includes(expected), `missing: ${expected}\n${all.join("\n")}`);
    }
  });
});
