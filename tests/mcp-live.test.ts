import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import path from "node:path";
import { after, describe, it } from "node:test";

import { copyFixture } from "./helpers.ts";
import { callText, connectStdio } from "./mcp-helpers.ts";

describe("MCP server kept up to date", async () => {
  const root = copyFixture("ts-basic");
  const { client, close } = await connectStdio(root);
  after(close);

  it("finds a function added to a file after the server started", async () => {
    await callText(client, "chercher", { nom: "add" }); // startup analysis done
    appendFileSync(path.join(root, "src/lib/math.ts"), "\nexport function freshlyWritten() {\n  return 3;\n}\n");
    // File notifications take a moment to arrive (longer on macOS); then the answer waits for the analysis.
    let text = "";
    for (const started = Date.now(); Date.now() - started < 5000; ) {
      ({ text } = await callText(client, "chercher", { nom: "freshlyWritten" }));
      if (text.includes("src/lib/math.ts")) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.match(text, /freshlyWritten/);
    assert.match(text, /src\/lib\/math\.ts/);
  });
});
