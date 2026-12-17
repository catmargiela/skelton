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
  write(root, "src/main/java/com/shop/store/Store.java", [
    "package com.shop.store;",
    "",
    "import com.shop.util.Helper;",
    "",
    "/** Keeps orders. */",
    "public class Store extends Base implements Validator {",
    "    private final Helper helper = new Helper();",
    "",
    "    public void save(Order order) {",
    "        validate();",
    "        helper.log(order);",
    "        Entry entry = new Entry();",
    "        entry.touch();",
    "    }",
    "",
    "    static class Entry {",
    "        void touch() {}",
    "    }",
    "}",
    "",
  ].join("\n"));
  write(root, "src/main/java/com/shop/store/Base.java", "package com.shop.store;\n\nabstract class Base {\n    void validate() {}\n}\n");
  write(root, "src/main/java/com/shop/store/Validator.java", "package com.shop.store;\n\npublic interface Validator {}\n");
  write(root, "src/main/java/com/shop/store/Order.java", "package com.shop.store;\n\npublic record Order(String id) {}\n");
  write(root, "src/main/java/com/shop/util/Helper.java", [
    "package com.shop.util;",
    "",
    "import java.util.List;",
    "",
    "public class Helper {",
    "    public void log(Object o) {",
    "        List<String> list = new java.util.ArrayList<>();",
    "        list.add(\"x\");",
    "    }",
    "}",
    "",
  ].join("\n"));
  write(root, "src/main/java/com/shop/App.java", [
    "package com.shop;",
    "",
    "import com.shop.store.*;",
    "",
    "public class App {",
    "    public static void main(String[] args) {",
    "        Store store = new Store();",
    "        store.save(new Order(\"1\"));",
    "    }",
    "}",
    "",
  ].join("\n"));
  return root;
}

describe("Java", () => {
  it("finds packages, types, members, visibility and docs", async () => {
    const root = project();
    await runIndexer(root);
    const nodes = query(root, "SELECT kind || ' ' || qualified_name || ' ' || exported FROM nodes WHERE kind <> 'file'");
    for (const expected of [
      "namespace com.shop.store 1",
      "class Store 1",
      "class Base 0",
      "class Store.Entry 0",
      "interface Validator 1",
      "class Order 1",
      "method Store.save 0",
      "method Store.Entry.touch 0",
    ]) {
      assert.ok(nodes.includes(expected), `missing: ${expected}\n${nodes.join("\n")}`);
    }
    assert.deepEqual(query(root, "SELECT doc FROM nodes WHERE qualified_name = 'Store'"), ["Keeps orders."]);
  });

  it("links through packages, imports, declared types and inheritance", async () => {
    const root = project();
    await runIndexer(root);
    const all = links(root);
    const p = "src/main/java/com/shop/";
    for (const expected of [
      `${p}store/Store.java:${p}store/Store.java -> ${p}util/Helper.java:${p}util/Helper.java imports EXTRACTED`,
      `${p}store/Store.java:Store -> ${p}store/Base.java:Base extends EXTRACTED`, // same package, no import
      `${p}store/Store.java:Store -> ${p}store/Validator.java:Validator implements EXTRACTED`,
      `${p}store/Store.java:Store.save -> ${p}store/Base.java:Base.validate calls EXTRACTED`, // implicit this
      `${p}store/Store.java:Store.save -> ${p}util/Helper.java:Helper.log calls EXTRACTED`, // field of type Helper
      `${p}store/Store.java:Store.save -> ${p}store/Store.java:Store.Entry instantiates EXTRACTED`, // nested type
      `${p}store/Store.java:Store.save -> ${p}store/Store.java:Store.Entry.touch calls EXTRACTED`, // local's type
      `${p}App.java:App.main -> ${p}store/Store.java:Store.save calls EXTRACTED`, // wildcard import
      `${p}App.java:App.main -> ${p}store/Order.java:Order instantiates EXTRACTED`,
    ]) {
      assert.ok(all.includes(expected), `missing: ${expected}\n${all.join("\n")}`);
    }
    // java.util types are the library's: no guess.
    assert.ok(!all.some((l) => l.includes("ArrayList") || l.includes(" -> " + p + "util/Helper.java:Helper.log calls INFERRED")));
  });
});
