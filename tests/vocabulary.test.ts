/**
 * Plain-word questions: stems, French-to-English terms, small words dropped.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { questionWords } from "../src/mcp/relevance.ts";
import { alternatives, stem } from "../src/mcp/vocabulary.ts";

describe("question vocabulary", () => {
  it("stems common endings but keeps short words whole", () => {
    assert.equal(stem("formate"), "format");
    assert.equal(stem("users"), "user");
    assert.equal(stem("loading"), "load");
    assert.equal(stem("tax"), "tax");
  });

  it("adds English code words for French terms, ignoring accents", () => {
    assert.deepEqual(alternatives("prix"), ["prix", "price", "cost"]);
    assert.ok(alternatives("créer").includes("create"));
    assert.ok(alternatives("paiements").includes("payment"));
    assert.ok(alternatives("factures").includes("invoice"));
    assert.ok(alternatives("commandes").includes("order"));
  });

  it("keeps the useful words of a long question", () => {
    const words = questionWords("comment le système gère la création des factures de paiement dans le panier");
    assert.ok(words.includes("paiement") && words.includes("panier"), words.join(","));
  });

  it("drops small words of a question", () => {
    assert.deepEqual(questionWords("Comment le panier calcule-t-il la remise ?"), ["panier", "calcule", "remise"]);
  });
});
