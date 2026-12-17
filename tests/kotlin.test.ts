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
  write(root, "src/main/kotlin/com/shop/store/Store.kt", [
    "package com.shop.store",
    "",
    "import com.shop.util.Helper",
    "import com.shop.util.format as fmt",
    "",
    "// Keeps orders.",
    "class Store(private val helper: Helper) : Base(), Validator {",
    "    val repo: Repo = Repo()",
    "",
    "    fun save(order: Order) {",
    "        validate()",
    "        check()",
    "        helper.log(order)",
    "        this.repo.put()",
    "        val e = Entry()",
    "        e.touch()",
    "        fmt(order)",
    "    }",
    "",
    "    private fun check() {}",
    "",
    "    class Entry { fun touch() {} }",
    "",
    "    companion object { fun make() = Store(Helper()) }",
    "}",
    "",
  ].join("\n"));
  write(root, "src/main/kotlin/com/shop/store/Base.kt", "package com.shop.store\n\nopen class Base {\n    fun validate() {}\n}\n\ninterface Validator\n\ndata class Order(val id: String)\n\nclass Repo { fun put() {} }\n");
  write(root, "src/main/kotlin/com/shop/util/Helper.kt", "package com.shop.util\n\nclass Helper {\n    fun log(o: Any) { val l = ArrayList<String>() }\n}\n\nfun format(o: Any): String = o.toString()\n");
  write(root, "src/main/kotlin/com/shop/App.kt", [
    "package com.shop",
    "",
    "import com.shop.store.*",
    "",
    "fun main() {",
    "    val store = Store.make()",
    "    Store.make().save(Order(\"1\"))",
    "}",
    "",
  ].join("\n"));
  return root;
}

describe("Kotlin", () => {
  it("finds packages, classes, objects, functions, visibility and docs", async () => {
    const root = project();
    await runIndexer(root);
    const nodes = query(root, "SELECT kind || ' ' || qualified_name || ' ' || exported FROM nodes WHERE kind <> 'file'");
    for (const expected of [
      "namespace com.shop.store 1",
      "class Store 1",
      "class Store.Entry 1",
      "interface Validator 1",
      "method Store.save 1",
      "method Store.check 0",
      "method Store.make 1", // companion object: called on the class
      "function format 1",
      "function main 1",
    ]) {
      assert.ok(nodes.includes(expected), `missing: ${expected}\n${nodes.join("\n")}`);
    }
    assert.deepEqual(query(root, "SELECT doc FROM nodes WHERE qualified_name = 'Store'"), ["Keeps orders."]);
  });

  it("links through packages, imports, declared types, companions and supertypes", async () => {
    const root = project();
    await runIndexer(root);
    const all = links(root);
    const p = "src/main/kotlin/com/shop/";
    for (const expected of [
      `${p}store/Store.kt:Store -> ${p}store/Base.kt:Base extends EXTRACTED`,
      `${p}store/Store.kt:Store -> ${p}store/Base.kt:Validator implements EXTRACTED`,
      `${p}store/Store.kt:Store.save -> ${p}store/Base.kt:Base.validate calls EXTRACTED`, // inherited, no this.
      `${p}store/Store.kt:Store.save -> ${p}store/Store.kt:Store.check calls EXTRACTED`,
      `${p}store/Store.kt:Store.save -> ${p}util/Helper.kt:Helper.log calls EXTRACTED`, // constructor property
      `${p}store/Store.kt:Store.save -> ${p}store/Base.kt:Repo.put calls EXTRACTED`, // this.repo
      `${p}store/Store.kt:Store.save -> ${p}store/Store.kt:Store.Entry.touch calls EXTRACTED`, // val e = Entry()
      `${p}store/Store.kt:Store.save -> ${p}util/Helper.kt:format calls EXTRACTED`, // import alias
      `${p}store/Store.kt:Store.make -> ${p}store/Store.kt:Store instantiates EXTRACTED`,
      `${p}App.kt:main -> ${p}store/Store.kt:Store.make calls EXTRACTED`, // companion through a wildcard
      `${p}App.kt:main -> ${p}store/Base.kt:Order instantiates EXTRACTED`,
      `${p}store/Store.kt:${p}store/Store.kt -> ${p}util/Helper.kt:${p}util/Helper.kt imports EXTRACTED`,
    ]) {
      assert.ok(all.includes(expected), `missing: ${expected}\n${all.join("\n")}`);
    }
    assert.ok(!all.some((l) => l.includes("ArrayList")), all.join("\n"));
  });
});
