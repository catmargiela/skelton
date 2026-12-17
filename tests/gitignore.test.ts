import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { ensureGitignored } from "../src/core/gitignore.ts";
import { emptyDir } from "./helpers.ts";

describe("ensureGitignored", () => {
  it("appends .skelton/ to an existing .gitignore, once", () => {
    const root = emptyDir();
    writeFileSync(path.join(root, ".gitignore"), "node_modules/");
    assert.equal(ensureGitignored(root), "added");
    assert.equal(ensureGitignored(root), "present");
    assert.equal(readFileSync(path.join(root, ".gitignore"), "utf8"), "node_modules/\n.skelton/\n");
  });

  it("accepts the forms people already write", () => {
    const root = emptyDir();
    writeFileSync(path.join(root, ".gitignore"), "dist\r\n/.skelton\r\n");
    assert.equal(ensureGitignored(root), "present");
  });

  it("creates .gitignore in a Git repository that has none", () => {
    const root = emptyDir();
    mkdirSync(path.join(root, ".git"));
    assert.equal(ensureGitignored(root), "added");
    assert.equal(readFileSync(path.join(root, ".gitignore"), "utf8"), ".skelton/\n");
  });

  it("leaves a folder without Git untouched", () => {
    assert.equal(ensureGitignored(emptyDir()), "no-git");
  });
});
