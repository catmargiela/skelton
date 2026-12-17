/**
 * The page address keeps the view: project, element, hidden folders.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { readViewState, viewStateSearch } from "../web/src/url-state.ts";

describe("page address", () => {
  it("round-trips a view, with special characters in names", () => {
    const state = { projet: "ab12", fichier: "src/a b/é.ts", nom: "Cart.total", masques: ["packages/ui", "scripts"] };
    assert.deepEqual(readViewState(viewStateSearch(state)), state);
  });

  it("drops a name without a file, and empty parts", () => {
    assert.equal(viewStateSearch({ projet: null, fichier: null, nom: "x", masques: [] }), "");
    assert.deepEqual(readViewState("?masques=,a,,b"), { projet: null, fichier: null, nom: null, masques: ["a", "b"] });
  });
});
