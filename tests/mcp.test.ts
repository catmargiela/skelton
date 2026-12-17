/**
 * The MCP tools as Claude Code sees them: names, schemas, answers and their size.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { after, describe, it } from "node:test";

import { estimateTokens } from "../src/mcp/budget.ts";
import { copyFixture } from "./helpers.ts";
import { callText, connectInMemory, connectStdio } from "./mcp-helpers.ts";

describe("MCP server", async () => {
  const root = copyFixture("ts-basic");
  const { client, close } = await connectInMemory(root); // indexes the project on start
  after(close);

  it("lists the three tools, read-only", async () => {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), ["chercher", "definition", "fichier_resume"]);
    assert.ok(tools.every((t) => t.annotations?.readOnlyHint === true));
  });

  it("chercher finds a class from the words of its name", async () => {
    const { text } = await callText(client, "chercher", { nom: "user service" });
    assert.match(text, /\[classe\] class UserService extends BaseService implements Repository<User> — src\/services\/user-service\.ts:16-30 · export/);
  });

  it("chercher puts the exact name first and filters by type", async () => {
    const { text } = await callText(client, "chercher", { nom: "add", type: "fonction" });
    assert.match(text.split("\n")[1] ?? "", /^\[fonction\] function add\(a: number, b: number\): number — src\/lib\/math\.ts:2-4/);
    assert.doesNotMatch(text, /\[classe\]/);
  });

  it("chercher says when nothing matches", async () => {
    const { text, isError } = await callText(client, "chercher", { nom: "zzzqqq" });
    assert.equal(isError, false);
    assert.match(text, /Aucun résultat/);
  });

  it("definition gives signature, doc, links and an excerpt", async () => {
    const { text } = await callText(client, "definition", { symbole: "add" });
    assert.match(text, /Doc : Adds two numbers\./);
    assert.match(text, /Utilisé par 2 élément\(s\)/); // double + UserService.total
    assert.match(text, /2│ export function add\(a: number, b: number\): number \{/);
  });

  it("definition of a class lists members and heritage, without code", async () => {
    const { text } = await callText(client, "definition", { symbole: "UserService" });
    assert.match(text, /hérite de BaseService \(src\/services\/base\.ts\) · implémente Repository/);
    assert.match(text, /Membres \(3\)/);
    assert.doesNotMatch(text, /│/);
  });

  it("definition accepts Class.method and file:name, and full code on request", async () => {
    const method = await callText(client, "definition", { symbole: "UserService.total", code: true });
    assert.match(method.text, /Dans : \[classe\] UserService/);
    assert.match(method.text, /return lib\.formatPrice\(square\(sum\)\);/);
    const byFile = await callText(client, "definition", { symbole: "src/lib/math.ts:square" });
    assert.match(byFile.text, /export default/);
  });

  it("definition suggests close names when the symbol is unknown", async () => {
    const { text } = await callText(client, "definition", { symbole: "formatPrix" });
    assert.match(text, /Aucun symbole nommé « formatPrix »/);
  });

  it("fichier_resume outlines a file with its imports and importers", async () => {
    const { text } = await callText(client, "fichier_resume", { chemin: "user-service.ts" });
    assert.match(text, /^src\/services\/user-service\.ts — typescript, 30 lignes/);
    assert.match(text, /Importe : src\/lib\/index\.ts, src\/lib\/math\.ts, src\/services\/base\.ts/);
    assert.match(text, /Importé par : src\/components\/Cart\.tsx/);
    assert.match(text, /\n {2}\[classe\] class UserService[^\n]*\n {4}\[methode\] find/);
  });

  it("fichier_resume lists packages and asks when a path is ambiguous", async () => {
    const price = await callText(client, "fichier_resume", { chemin: "src/components/Price.tsx" });
    assert.match(price.text, /Paquets : react/);
    const ambiguous = await callText(client, "fichier_resume", { chemin: "index.ts" });
    assert.match(ambiguous.text, /^(src\/lib\/index\.ts|Plusieurs)/);
  });

  it("keeps answers within the budget", async () => {
    const { text } = await callText(client, "chercher", { nom: "s", budget: 200 });
    assert.ok(estimateTokens(text) <= 200, `answer used ~${estimateTokens(text)} tokens`);
    assert.match(text, /augmente « limite » ou « budget »/);
  });

  it("rejects invalid arguments", async () => {
    const { isError } = await callText(client, "chercher", { nom: "" });
    assert.equal(isError, true);
  });

});

describe("skelton mcp (stdio, as Claude Code starts it)", () => {
  it("finds the project (Git root) from a sub-folder and indexes it on start", async () => {
    const root = copyFixture("ts-basic");
    mkdirSync(path.join(root, ".git"));
    const { client, close } = await connectStdio(`${root}/src/lib`);
    try {
      const { text } = await callText(client, "chercher", { nom: "formatPrice" });
      assert.match(text, /src\/lib\/format\.ts:1-3/);
      assert.ok(existsSync(path.join(root, ".skelton", "graph.db")), "index created at the project root");
    } finally {
      await close();
    }
  });
});
