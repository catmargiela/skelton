/**
 * The `skelton` command as the user runs it.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { copyFixture } from "./helpers.ts";

const CLI = path.join(import.meta.dirname, "..", "src", "cli", "main.ts");

function skelton(...args: string[]): string {
  return execFileSync(process.execPath, [CLI, ...args], { encoding: "utf8" });
}

describe("skelton CLI", () => {
  it("indexes a project, then reports its status in French", () => {
    const root = copyFixture("ts-basic");
    mkdirSync(path.join(root, ".git"));
    const indexOutput = skelton("index", root);
    assert.match(indexOutput, /Analyse terminée/);
    assert.match(indexOutput, /erreurs de syntaxe[^]*src\/broken\.ts/);
    assert.match(indexOutput, /« \.skelton\/ » ajouté au \.gitignore/);
    assert.match(readFileSync(path.join(root, ".gitignore"), "utf8"), /^\.skelton\/$/m);

    const statusOutput = skelton("status", root);
    assert.match(statusOutput, /Fichiers : 10/);
    assert.match(statusOutput, /l'index est à jour/);
  });

  it("prints JSON with --json", () => {
    const root = copyFixture("ts-basic");
    const summary = JSON.parse(skelton("index", root, "--json")) as { filesIndexed: number; gitignore: string };
    assert.equal(summary.filesIndexed, 10);
    assert.equal(summary.gitignore, "no-git");
  });

  it("explains errors in French without a stack trace", () => {
    const result = spawnSync(process.execPath, [CLI, "status", "/nope/does-not-exist"], { encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.doesNotMatch(result.stderr, /\n\s+at /, "no stack trace");
    assert.match(result.stderr, /^Erreur : Dossier introuvable/m); // a Node warning may come first
    const unknown = spawnSync(process.execPath, [CLI, "fly"], { encoding: "utf8" });
    assert.match(unknown.stderr, /Commande inconnue : fly/);
  });
});
