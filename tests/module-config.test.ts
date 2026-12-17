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

/** "importer -> imported (confidence)" for every import link. */
function imports(root: string): string[] {
  const db = new DatabaseSync(dbPathOf(root), { readOnly: true });
  try {
    return db
      .prepare(
        `SELECT sf.path || ' -> ' || tf.path || ' (' || e.confidence || ')' AS link FROM edges e
         JOIN nodes s ON s.id = e.source_id JOIN files sf ON sf.id = s.file_id
         JOIN nodes t ON t.id = e.target_id JOIN files tf ON tf.id = t.file_id WHERE e.kind = 'imports'`,
      )
      .all()
      .map((row) => String(row["link"]))
      .sort();
  } finally {
    db.close();
  }
}

/** A small monorepo using the ways TypeScript projects name their modules. */
function monorepo(): string {
  const root = emptyDir();
  write(root, "tsconfig.base.json", `{
    // comments and trailing commas, as tsconfig allows
    "compilerOptions": { "baseUrl": ".", "paths": { "@app/*": ["apps/web/src/*"], "#config": ["config/index.ts"], }, },
  }`);
  write(root, "tsconfig.json", `{ "extends": "./tsconfig.base.json" }`);
  write(root, "config/index.ts", "export const config = 1;\n");
  write(root, "shared/log.ts", "export function log() {}\n");
  write(root, "shared/util.ts", "export function util() {}\n");
  write(root, "packages/ui/package.json", JSON.stringify({
    name: "@acme/ui",
    main: "./dist/index.js",
    exports: { ".": { "acme-source": "./src/index.ts", default: "./dist/index.js" }, "./*": { "acme-source": "./src/*.js" } },
  }));
  write(root, "packages/ui/src/index.ts", "export function Button() {}\n");
  write(root, "packages/ui/src/icons.ts", "export function Icon() {}\n");
  write(root, "packages/legacy/package.json", JSON.stringify({ name: "legacy", main: "dist/main.js" }));
  write(root, "packages/legacy/src/main.ts", "export function old() {}\n");
  write(root, "apps/web/src/util.ts", "export function util() {}\n");
  write(root, "apps/web/src/main.ts", [
    'import { util } from "@app/util";', // tsconfig paths, from an extended file
    'import { config } from "#config";', // exact paths key
    'import { log } from "shared/log";', // baseUrl
    'import { Button } from "@acme/ui";', // package, source named by a custom condition
    'import { Icon } from "@acme/ui/icons";', // package sub-path pattern
    'import { old } from "legacy";', // package whose main is a built file: guessed source
    'import React from "react";', // not in the project
    "",
  ].join("\n"));
  return root;
}

describe("module configuration (tsconfig paths, baseUrl, project packages)", () => {
  it("links imports the way the project's own configuration names them", async () => {
    const root = monorepo();
    await runIndexer(root);
    assert.deepEqual(imports(root), [
      "apps/web/src/main.ts -> apps/web/src/util.ts (EXTRACTED)",
      "apps/web/src/main.ts -> config/index.ts (EXTRACTED)",
      "apps/web/src/main.ts -> packages/legacy/src/main.ts (INFERRED)",
      "apps/web/src/main.ts -> packages/ui/src/icons.ts (EXTRACTED)",
      "apps/web/src/main.ts -> packages/ui/src/index.ts (EXTRACTED)",
      "apps/web/src/main.ts -> shared/log.ts (EXTRACTED)",
    ]);
  });

  it("redoes the links when a tsconfig changes, even if no source file did", async () => {
    const root = monorepo();
    await runIndexer(root);
    write(root, "tsconfig.base.json", `{ "compilerOptions": { "baseUrl": ".", "paths": { "@app/*": ["shared/*"] } } }`);
    const summary = await runIndexer(root);
    assert.equal(summary.filesIndexed, 0); // only the configuration changed
    const links = imports(root);
    assert.ok(links.includes("apps/web/src/main.ts -> shared/util.ts (EXTRACTED)"), links.join("\n"));
    assert.ok(!links.includes("apps/web/src/main.ts -> apps/web/src/util.ts (EXTRACTED)"));
  });
});
