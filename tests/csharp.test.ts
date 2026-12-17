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
  write(root, "Shop/Store/Store.cs", [
    "using Shop.Util;",
    "",
    "namespace Shop.Store",
    "{",
    "    /// <summary>Keeps orders.</summary>",
    "    public class Store : BaseStore, IValidator",
    "    {",
    "        private readonly Helper helper = new Helper();",
    "        public Repo Repo { get; set; }",
    "",
    "        public void Save(Order order)",
    "        {",
    "            Validate();",
    "            helper.Log(order);",
    "            this.Repo.Put();",
    "            var entry = new Entry();",
    "            entry.Touch();",
    "        }",
    "",
    "        class Entry { public void Touch() {} }",
    "    }",
    "}",
    "",
  ].join("\n"));
  write(root, "Shop/Store/BaseStore.cs", "namespace Shop.Store;\n\npublic abstract class BaseStore\n{\n    protected void Validate() {}\n}\n");
  write(root, "Shop/Store/Parts.cs", [
    "namespace Shop.Store",
    "{",
    "    public interface IValidator {}",
    "    public record Order(string Id);",
    "    public class Repo { public void Put() {} }",
    "}",
    "",
  ].join("\n"));
  write(root, "Shop/Util/Helper.cs", "namespace Shop.Util\n{\n    public class Helper\n    {\n        public void Log(object o) { var list = new System.Collections.Generic.List<string>(); }\n    }\n}\n");
  write(root, "Shop/App.cs", [
    "using Shop.Store;",
    "using H = Shop.Util.Helper;",
    "",
    "namespace Shop;",
    "",
    "public static class App",
    "{",
    "    public static void Main()",
    "    {",
    "        Store.Store store = new Store.Store();",
    "        var order = new Order(\"1\");",
    "        new H().Log(order);",
    "    }",
    "}",
    "",
  ].join("\n"));
  return root;
}

describe("C#", () => {
  it("finds namespaces, types, members, visibility and docs", async () => {
    const root = project();
    await runIndexer(root);
    const nodes = query(root, "SELECT kind || ' ' || qualified_name || ' ' || exported FROM nodes WHERE kind <> 'file'");
    for (const expected of [
      "namespace Shop.Store 1",
      "namespace Shop 1",
      "class Store 1",
      "class Store.Entry 0",
      "interface IValidator 1",
      "class Order 1",
      "method Store.Save 0",
    ]) {
      assert.ok(nodes.includes(expected), `missing: ${expected}\n${nodes.join("\n")}`);
    }
    assert.deepEqual(query(root, "SELECT doc FROM nodes WHERE qualified_name = 'Store'"), ["Keeps orders."]);
  });

  it("links through namespaces, using directives, declared types and inheritance", async () => {
    const root = project();
    await runIndexer(root);
    const all = links(root);
    for (const expected of [
      "Shop/Store/Store.cs:Store -> Shop/Store/BaseStore.cs:BaseStore extends EXTRACTED",
      "Shop/Store/Store.cs:Store -> Shop/Store/Parts.cs:IValidator implements EXTRACTED",
      "Shop/Store/Store.cs:Store.Save -> Shop/Store/BaseStore.cs:BaseStore.Validate calls EXTRACTED",
      "Shop/Store/Store.cs:Store.Save -> Shop/Util/Helper.cs:Helper.Log calls EXTRACTED", // field type, using
      "Shop/Store/Store.cs:Store.Save -> Shop/Store/Parts.cs:Repo.Put calls EXTRACTED", // property type
      "Shop/Store/Store.cs:Store.Save -> Shop/Store/Store.cs:Store.Entry.Touch calls EXTRACTED", // var x = new T()
      "Shop/App.cs:App.Main -> Shop/Store/Parts.cs:Order instantiates EXTRACTED",
      "Shop/App.cs:App.Main -> Shop/Util/Helper.cs:Helper instantiates EXTRACTED", // using alias
      "Shop/App.cs:Shop/App.cs -> Shop/Util/Helper.cs:Shop/Util/Helper.cs imports EXTRACTED",
    ]) {
      assert.ok(all.includes(expected), `missing: ${expected}\n${all.join("\n")}`);
    }
    assert.ok(!all.some((l) => l.includes("List")), all.join("\n"));
  });
});
