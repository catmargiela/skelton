/**
 * Turns what Claude Code wrote ("add", "UserService.find", "src/lib/math.ts:add", or a file
 * path) into exactly one graph node, or a short answer explaining the ambiguity.
 */
import type { DatabaseSync } from "node:sqlite";

import { findFiles } from "./file-queries.ts";
import { nodeLine } from "./format.ts";
import { findSymbols, type NodeInfo, nodeById, searchNodes } from "./graph-queries.ts";

export type Resolution = { node: NodeInfo } | { message: string };

const MAX_LISTED = 8;

function looksLikePath(ref: string): boolean {
  return /\.(tsx?|jsx?|mjs|cjs|mts|cts)$/.test(ref) && !ref.includes(":");
}

export function resolveOne(db: DatabaseSync, ref: string): Resolution {
  if (looksLikePath(ref)) {
    const files = findFiles(db, ref);
    const [file] = files;
    if (files.length === 1 && file) {
      const node = nodeById(db, file.nodeId);
      if (node) return { node };
    }
    if (files.length > 1) {
      return { message: `Plusieurs fichiers correspondent à « ${ref} », précise :\n${files.map((f) => f.path).join("\n")}` };
    }
  }
  const matches = findSymbols(db, ref);
  const [first] = matches;
  if (matches.length === 1 && first) return { node: first };
  if (first && first.qualifiedName === ref && matches[1]?.qualifiedName !== ref) return { node: first };
  if (matches.length > 1) {
    const listed = matches.slice(0, MAX_LISTED).map((n) => nodeLine(n)).join("\n");
    const more = matches.length > MAX_LISTED ? `\n… et ${matches.length - MAX_LISTED} autres` : "";
    const hint = ref.includes(":") ? "« chemin:Classe.methode »" : "« Classe.methode » ou « chemin:nom »";
    return { message: `${matches.length} éléments nommés « ${ref} » — précise avec ${hint} :\n${listed}${more}` };
  }
  const close = searchNodes(db, ref, null, 5).nodes;
  const hint = close.length > 0 ? `\nProches :\n${close.map((n) => nodeLine(n)).join("\n")}` : "";
  return { message: `Aucun élément nommé « ${ref} ».${hint}` };
}
