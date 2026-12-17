import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { formatDuration, formatIndexSummary } from "../src/cli/format.ts";
import { progressText } from "../src/cli/progress-bar.ts";
import { type IndexSummary, parseProgressLine, runIndexer } from "../src/core/indexer.ts";
import { copyFixture } from "./helpers.ts";

const base: IndexSummary = {
  filesScanned: 10, filesIndexed: 10, filesUnchanged: 0, filesRemoved: 0, filesSkipped: 0,
  filesWithErrors: 0, nodes: 35, edges: 49, durationMs: 1234, dbPath: "x",
};

describe("indexing progress", () => {
  it("reads the indexer's progress lines and ignores anything else", () => {
    assert.deepEqual(parseProgressLine("progress parse 12 835"), { phase: "parse", done: 12, total: 835 });
    assert.equal(parseProgressLine("progress dance 1 2"), null);
    assert.equal(parseProgressLine("warning: something"), null);
  });

  it("reports every phase while indexing a project", async () => {
    const root = copyFixture("ts-basic");
    const phases = new Set<string>();
    let lastParse = { done: 0, total: -1 };
    const summary = await runIndexer(root, {
      onProgress: (p) => {
        phases.add(p.phase);
        if (p.phase === "parse") lastParse = p;
      },
    });
    assert.deepEqual([...phases], ["scan", "parse", "save", "links"]);
    assert.equal(lastParse.done, lastParse.total);
    assert.equal(summary.filesIndexed, summary.filesScanned);
  });

  it("draws a bar for reading files", () => {
    assert.match(progressText({ phase: "parse", done: 1, total: 2 }), /^Lecture des fichiers +█{12}░{12} +1 \/ 2$/);
  });
});

describe("analysis summary", () => {
  it("says when nothing changed", () => {
    const text = formatIndexSummary({ ...base, filesIndexed: 0, filesUnchanged: 10 });
    assert.match(text, /Rien n'a changé depuis la dernière analyse \(10 fichiers\)/);
  });

  it("names files with syntax errors, in correct French for one", () => {
    const text = formatIndexSummary({ ...base, filesWithErrors: 1 }, ["src/legacy.js"]);
    assert.match(text, /1 fichier contient des erreurs de syntaxe ; il est analysé quand même/);
    assert.match(text, /\n {4}src\/legacy\.js$/);
  });

  it("counts the files it could not name", () => {
    assert.match(formatIndexSummary({ ...base, filesWithErrors: 7 }, ["a", "b"]), /… et 5 autres$/);
  });

  it("formats durations", () => {
    assert.equal(formatDuration(850), "850 ms");
    assert.equal(formatDuration(12_345), "12,3 s");
  });
});
