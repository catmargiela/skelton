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

/** "source -> target kind confidence", symbols named "path:qualifiedName". */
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
  write(root, "app/__init__.py", "from .models import User\n");
  write(root, "app/models.py", [
    "class Base:",
    '    """Common parent."""',
    "    def save(self):",
    "        return self.validate()",
    "    def validate(self):",
    "        return True",
    "",
    "class User(Base):",
    "    def rename(self, name: str) -> None:",
    "        self.save()",
    "",
    "def _private():",
    "    pass",
    "",
  ].join("\n"));
  write(root, "app/services/__init__.py", "");
  write(root, "app/services/mailer.py", "def send(to):\n    pass\n");
  write(root, "app/services/billing.py", [
    "from ..models import User",
    "from . import mailer",
    "import app.services.mailer as m",
    "",
    "DEFAULT_PLAN = 'free'",
    "",
    "def charge(user: User):",
    "    mailer.send(user)",
    "    m.send(user)",
    "    account = User()",
    "    account.rename('x')",
    "",
  ].join("\n"));
  write(root, "app/cli.py", [
    "from app import User",
    "from app.services.billing import *",
    "",
    "def main():",
    "    charge(User())",
    "",
    "def first():",
    "    from app.models import User as cls",
    "    return cls()",
    "",
    "def second():",
    "    from app.services.mailer import send as cls",
    "    return cls()",
    "",
  ].join("\n"));
  return root;
}

describe("Python", () => {
  it("finds functions, classes, methods, module variables, docstrings and exports", async () => {
    const root = project();
    const summary = await runIndexer(root);
    assert.equal(summary.filesIndexed, 6);
    assert.deepEqual(
      query(root, "SELECT kind || ' ' || qualified_name || ' ' || exported FROM nodes WHERE file_id = (SELECT id FROM files WHERE path = 'app/models.py') AND kind <> 'file'"),
      ["class Base 1", "class User 1", "function _private 0", "method Base.save 0", "method Base.validate 0", "method User.rename 0"],
    );
    assert.deepEqual(query(root, "SELECT doc FROM nodes WHERE qualified_name = 'Base'"), ["Common parent."]);
    assert.deepEqual(query(root, "SELECT signature FROM nodes WHERE qualified_name = 'User.rename'"), [
      "def rename(self, name: str) -> None",
    ]);
    assert.deepEqual(query(root, "SELECT kind FROM nodes WHERE name = 'DEFAULT_PLAN'"), ["variable"]);
  });

  it("links imports, calls, inheritance and instances the way Python resolves them", async () => {
    const root = project();
    await runIndexer(root);
    const all = links(root);
    for (const expected of [
      "app/__init__.py:app/__init__.py -> app/models.py:app/models.py imports EXTRACTED",
      "app/services/billing.py:app/services/billing.py -> app/models.py:app/models.py imports EXTRACTED",
      "app/services/billing.py:app/services/billing.py -> app/services/mailer.py:app/services/mailer.py imports EXTRACTED",
      "app/models.py:User -> app/models.py:Base extends EXTRACTED",
      "app/models.py:Base.save -> app/models.py:Base.validate calls EXTRACTED",
      "app/models.py:User.rename -> app/models.py:Base.save calls EXTRACTED", // inherited method
      "app/services/billing.py:charge -> app/services/mailer.py:send calls EXTRACTED", // from . import mailer
      "app/services/billing.py:charge -> app/models.py:User instantiates EXTRACTED",
      "app/cli.py:main -> app/models.py:User instantiates EXTRACTED", // re-exported by app/__init__.py
      "app/cli.py:main -> app/services/billing.py:charge calls EXTRACTED", // from … import *
    ]) {
      assert.ok(all.includes(expected), `missing: ${expected}\n${all.join("\n")}`);
    }
    // `cls` means two different things in two functions: no guess rather than a wrong link.
    assert.ok(!all.some((l) => l.startsWith("app/cli.py:first ") || l.startsWith("app/cli.py:second ")), all.join("\n"));
  });
});
