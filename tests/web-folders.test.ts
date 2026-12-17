/**
 * Folder colours on the map: the folder level is chosen so colours tell parts apart.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { chooseDepth, folderLegend, folderOf, OTHER_COLOR, ROOT_FOLDER } from "../web/src/graph/folders.ts";

describe("map folders", () => {
  it("names a file's folder at a depth, root files apart", () => {
    assert.equal(folderOf("packages/app/src/a.ts", 2), "packages/app");
    assert.equal(folderOf("a.ts", 2), ROOT_FOLDER);
  });

  it("goes deeper when one folder holds most files", () => {
    const paths = [
      ...Array.from({ length: 30 }, (_, i) => `packages/core/f${i}.ts`),
      ...Array.from({ length: 20 }, (_, i) => `packages/ui/f${i}.ts`),
      ...Array.from({ length: 10 }, (_, i) => `packages/cli/f${i}.ts`),
      "scripts/a.ts", "docs/b.ts", "c.ts",
    ];
    assert.equal(chooseDepth(paths), 2);
  });

  it("colours the 10 biggest folders and greys the rest", () => {
    const paths = Array.from({ length: 12 }, (_, i) => Array.from({ length: 12 - i }, (_, j) => `d${i}/f${j}.ts`)).flat();
    const legend = folderLegend(paths, 1);
    assert.equal(legend[0]?.name, "d0");
    assert.notEqual(legend[9]?.color, OTHER_COLOR);
    assert.equal(legend[10]?.color, OTHER_COLOR);
  });
});
