/**
 * The list of analysed projects shown in the web app.
 */
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  findProject, forgetProject, listProjects, projectId, projectState, rememberProject, settingsDir,
} from "../src/core/project-registry.ts";
import { copyFixture, emptyDir } from "./helpers.ts";

describe("project registry", () => {
  it("lives in the test settings folder, never the real one", () => {
    assert.ok(settingsDir().includes("skelton-home-"));
  });

  it("remembers a project once, most recent first, and forgets it", () => {
    const a = emptyDir();
    const b = emptyDir();
    rememberProject(a);
    rememberProject(b);
    rememberProject(a);
    const ids = listProjects().map((p) => p.id);
    assert.equal(ids.filter((id) => id === projectId(a)).length, 1);
    assert.ok(ids.indexOf(projectId(a)) < ids.indexOf(projectId(b)));
    assert.equal(findProject(projectId(b))?.root, b);
    assert.equal(forgetProject(projectId(b)), true);
    assert.equal(findProject(projectId(b)), null);
    assert.equal(forgetProject(projectId(b)), false);
  });

  it("tells a moved, an unanalysed and an analysed project apart", () => {
    const dir = emptyDir();
    const project = rememberProject(dir);
    assert.equal(projectState(project), "not-indexed");
    mkdirSync(path.join(dir, ".skelton"));
    writeFileSync(path.join(dir, ".skelton", "graph.db"), "");
    assert.equal(projectState(project), "ok");
    rmSync(dir, { recursive: true, force: true });
    assert.equal(projectState(project), "missing");
  });

  it("treats a damaged list as empty instead of failing", () => {
    writeFileSync(path.join(settingsDir(), "projets.json"), "{ pas du json");
    assert.deepEqual(listProjects(), []);
    rememberProject(copyFixture("ts-basic"));
    assert.equal(listProjects().length, 1);
  });
});
