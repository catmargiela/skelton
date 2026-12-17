import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { formatAge, formatBytes, formatChanges } from "../src/cli/format.ts";
import { parseSummary } from "../src/core/indexer.ts";
import { SkeltonError } from "../src/core/errors.ts";

describe("French formatting", () => {
  it("formats sizes", () => {
    assert.equal(formatBytes(512), "512 o");
    assert.equal(formatBytes(110_592), "108 Ko");
    assert.equal(formatBytes(5 * 1024 * 1024 + 300_000), "5,3 Mo");
  });

  it("formats ages", () => {
    const now = new Date("2026-12-17T12:00:00Z");
    assert.equal(formatAge(new Date("2026-12-17T11:59:30Z"), now), "à l'instant");
    assert.equal(formatAge(new Date("2026-12-17T11:45:00Z"), now), "il y a 15 min");
    assert.equal(formatAge(new Date("2026-12-17T09:00:00Z"), now), "il y a 3 h");
    assert.equal(formatAge(new Date("2026-12-15T12:00:00Z"), now), "il y a 2 j");
  });

  it("formats pending changes with singular and plural", () => {
    assert.equal(formatChanges({ added: [], modified: [], deleted: [] }), "aucun, l'index est à jour");
    assert.equal(
      formatChanges({ added: ["a"], modified: ["b", "c"], deleted: [] }),
      "2 modifiés, 1 nouveau → lance « skelton index »",
    );
  });
});

describe("parseSummary", () => {
  it("rejects output that is not the expected JSON", () => {
    assert.throws(() => parseSummary("oops"), SkeltonError);
    assert.throws(() => parseSummary('{"filesScanned": 1}'), /champ « filesIndexed » manquant/);
  });
});
