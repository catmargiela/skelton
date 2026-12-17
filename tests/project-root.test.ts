import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { findProjectRoot } from "../src/mcp/project-root.ts";
import { emptyDir } from "./helpers.ts";

describe("findProjectRoot", () => {
  it("prefers the nearest folder that has an index", () => {
    const repo = emptyDir();
    mkdirSync(path.join(repo, ".git"));
    const app = path.join(repo, "apps", "web");
    mkdirSync(path.join(app, ".skelton"), { recursive: true });
    writeFileSync(path.join(app, ".skelton", "graph.db"), "");
    mkdirSync(path.join(app, "src"));
    assert.equal(findProjectRoot(path.join(app, "src")), app);
  });

  it("falls back to the Git root, then to the folder itself", () => {
    const repo = emptyDir();
    mkdirSync(path.join(repo, ".git"));
    mkdirSync(path.join(repo, "src", "lib"), { recursive: true });
    assert.equal(findProjectRoot(path.join(repo, "src", "lib")), repo);
    const plain = emptyDir();
    assert.equal(findProjectRoot(plain), plain);
  });
});
