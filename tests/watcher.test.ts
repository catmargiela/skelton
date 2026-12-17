import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { describe, it } from "node:test";

import { isWatchedPath } from "../src/core/project-watcher.ts";
import { copyFixture } from "./helpers.ts";

describe("file watcher", () => {
  it("only reacts to files the analysis reads or that decide what it skips", () => {
    assert.equal(isWatchedPath("src/lib/math.ts"), true);
    assert.equal(isWatchedPath("src\\components\\Cart.tsx"), true);
    assert.equal(isWatchedPath(".gitignore"), true);
    assert.equal(isWatchedPath("packages/ui/tsconfig.json"), true);
    assert.equal(isWatchedPath("packages/ui/package.json"), true);
    assert.equal(isWatchedPath("src/old-folder"), true); // a folder renamed or deleted
    assert.equal(isWatchedPath("logs/server.log"), false);
    assert.equal(isWatchedPath("node_modules/react/index.js"), false);
    assert.equal(isWatchedPath(".skelton/graph.db-wal"), false);
  });

  it("lets the MCP server exit when Claude Code closes its input", async () => {
    const root = copyFixture("ts-basic");
    const cli = path.join(import.meta.dirname, "..", "src", "cli", "main.ts");
    const child = spawn(process.execPath, [cli, "mcp", root], {
      stdio: ["pipe", "ignore", "ignore"],
      env: { ...process.env },
    });
    await new Promise((resolve) => setTimeout(resolve, 1500)); // started and watching
    const exited = new Promise<number | null>((resolve) => child.once("exit", (code) => resolve(code)));
    child.stdin.end();
    const code = await Promise.race([exited, new Promise<"alive">((resolve) => setTimeout(() => resolve("alive"), 5000))]);
    if (code === "alive") child.kill();
    assert.equal(code, 0);
  });
});
