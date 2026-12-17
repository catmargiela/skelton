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

function phpProject(): string {
  const root = emptyDir();
  write(root, "src/Store/Store.php", [
    "<?php",
    "namespace App\\Store;",
    "",
    "use App\\Util\\Helper;",
    "use App\\Util\\{Repo, Fmt as F};",
    "",
    "/** Keeps orders. */",
    "class Store extends Base implements Validator",
    "{",
    "    use Loggable;",
    "    private Helper $helper;",
    "",
    "    public function __construct(private Repo $repo) {}",
    "",
    "    public function save(Order $order): void",
    "    {",
    "        $this->validate();",
    "        $this->helper->log($order);",
    "        $this->repo->put();",
    "        $order->total();",
    "        F::run();",
    "        self::check();",
    "        $h = new Helper();",
    "        $h->log($order);",
    "    }",
    "",
    "    private static function check(): void {}",
    "}",
    "",
  ].join("\n"));
  write(root, "src/Store/Base.php", "<?php\nnamespace App\\Store;\n\nabstract class Base\n{\n    protected function validate(): void {}\n}\n\ninterface Validator {}\n\ntrait Loggable {}\n\nclass Order { public function total() {} }\n");
  write(root, "src/Util/Helper.php", "<?php\nnamespace App\\Util;\n\nclass Helper { public function log($o) {} }\n\nclass Repo { public function put() {} }\n\nclass Fmt { public static function run() {} }\n");
  return root;
}

function rubyProject(): string {
  const root = emptyDir();
  write(root, "lib/shop/store.rb", [
    'require_relative "base"',
    'require "shop/helper"',
    'require "json"',
    "",
    "module Shop",
    "  # Keeps orders.",
    "  class Store < Base",
    "    include Loggable",
    "",
    "    def save(order)",
    "      validate",
    "      check(order)",
    "      Helper.make",
    "      h = Helper.new",
    "      h.log(order)",
    "      self.check(order)",
    "    end",
    "",
    "    def check(order); end",
    "",
    "    def self.build",
    "      new",
    "    end",
    "  end",
    "end",
    "",
  ].join("\n"));
  write(root, "lib/shop/base.rb", "module Shop\n  class Base\n    def validate; end\n  end\n\n  module Loggable; end\nend\n");
  write(root, "lib/shop/helper.rb", "module Shop\n  class Helper\n    def self.make; end\n\n    def log(o); end\n  end\nend\n");
  return root;
}

describe("PHP", () => {
  it("finds namespaces, classes, members and docs, and links them", async () => {
    const root = phpProject();
    await runIndexer(root);
    const nodes = query(root, "SELECT kind || ' ' || qualified_name FROM nodes WHERE kind <> 'file'");
    for (const expected of ["namespace App.Store", "class Store", "interface Validator", "method Store.save"]) {
      assert.ok(nodes.includes(expected), `missing: ${expected}\n${nodes.join("\n")}`);
    }
    assert.deepEqual(query(root, "SELECT doc FROM nodes WHERE qualified_name = 'Store'"), ["Keeps orders."]);
    const all = links(root);
    for (const expected of [
      "src/Store/Store.php:src/Store/Store.php -> src/Util/Helper.php:src/Util/Helper.php imports EXTRACTED",
      "src/Store/Store.php:Store -> src/Store/Base.php:Base extends EXTRACTED", // same namespace
      "src/Store/Store.php:Store -> src/Store/Base.php:Validator implements EXTRACTED",
      "src/Store/Store.php:Store -> src/Store/Base.php:Loggable implements EXTRACTED", // trait
      "src/Store/Store.php:Store.save -> src/Store/Base.php:Base.validate calls EXTRACTED", // $this->, inherited
      "src/Store/Store.php:Store.save -> src/Util/Helper.php:Helper.log calls EXTRACTED", // typed property
      "src/Store/Store.php:Store.save -> src/Util/Helper.php:Repo.put calls EXTRACTED", // promoted property
      "src/Store/Store.php:Store.save -> src/Store/Base.php:Order.total calls EXTRACTED", // typed parameter
      "src/Store/Store.php:Store.save -> src/Util/Helper.php:Fmt.run calls EXTRACTED", // alias, static
      "src/Store/Store.php:Store.save -> src/Store/Store.php:Store.check calls EXTRACTED", // self::
      "src/Store/Store.php:Store.save -> src/Util/Helper.php:Helper instantiates EXTRACTED",
    ]) {
      assert.ok(all.includes(expected), `missing: ${expected}\n${all.join("\n")}`);
    }
  });
});

describe("Ruby", () => {
  it("finds modules, classes, methods and docs, and links them", async () => {
    const root = rubyProject();
    await runIndexer(root);
    const nodes = query(root, "SELECT kind || ' ' || qualified_name FROM nodes WHERE kind <> 'file'");
    for (const expected of ["namespace Shop", "class Shop.Store", "method Shop.Store.save", "method Shop.Store.build"]) {
      assert.ok(nodes.includes(expected), `missing: ${expected}\n${nodes.join("\n")}`);
    }
    assert.deepEqual(query(root, "SELECT doc FROM nodes WHERE name = 'Store'"), ["Keeps orders."]);
    const all = links(root);
    for (const expected of [
      "lib/shop/store.rb:lib/shop/store.rb -> lib/shop/base.rb:lib/shop/base.rb imports EXTRACTED", // require_relative
      "lib/shop/store.rb:lib/shop/store.rb -> lib/shop/helper.rb:lib/shop/helper.rb imports EXTRACTED", // require from lib/
      "lib/shop/store.rb:Shop.Store -> lib/shop/base.rb:Shop.Base extends EXTRACTED",
      "lib/shop/store.rb:Shop.Store -> lib/shop/base.rb:Shop.Loggable implements EXTRACTED", // include
      "lib/shop/store.rb:Shop.Store.save -> lib/shop/base.rb:Shop.Base.validate calls EXTRACTED", // bare name
      "lib/shop/store.rb:Shop.Store.save -> lib/shop/store.rb:Shop.Store.check calls EXTRACTED",
      "lib/shop/store.rb:Shop.Store.save -> lib/shop/helper.rb:Shop.Helper.make calls EXTRACTED", // class method
      "lib/shop/store.rb:Shop.Store.save -> lib/shop/helper.rb:Shop.Helper instantiates EXTRACTED", // .new
      "lib/shop/store.rb:Shop.Store.save -> lib/shop/helper.rb:Shop.Helper.log calls EXTRACTED", // h = Helper.new
    ]) {
      assert.ok(all.includes(expected), `missing: ${expected}\n${all.join("\n")}`);
    }
  });
});
