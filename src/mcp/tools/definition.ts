/**
 * definition(symbole): where a symbol is declared, its signature, doc, links and a short excerpt.
 * The full code only on request (code: true).
 */
import type { DatabaseSync } from "node:sqlite";

import { BudgetedText, DEFAULT_BUDGET } from "../budget.ts";
import { nodeLine } from "../format.ts";
import {
  childrenOf, findSymbols, heritageOf, linkCounts, type NodeInfo, nodeById, searchNodes,
} from "../graph-queries.ts";
import { frenchKind } from "../kinds.ts";
import { numbered, readLines } from "../source.ts";

export interface DefinitionArgs {
  symbole: string;
  code?: boolean | undefined;
  budget?: number | undefined;
}

const EXCERPT_LINES = 8;
const MAX_HOMONYMS = 5;
const CONTAINER_KINDS = new Set(["class", "interface", "namespace"]);

function describeLinks(db: DatabaseSync, node: NodeInfo, out: BudgetedText): void {
  if (node.parentId !== null) {
    const parent = nodeById(db, node.parentId);
    if (parent && parent.kind !== "file") out.add(`Dans : [${frenchKind(parent.kind)}] ${parent.qualifiedName}`);
  }
  const heritage = heritageOf(db, node.id);
  if (heritage.length > 0) {
    const label = (kind: string) => (kind === "extends" ? "hérite de" : "implémente");
    out.add(heritage.map((h) => `${label(h.kind)} ${h.node.qualifiedName} (${h.node.path})`).join(" · "));
  }
  const counts = linkCounts(db, node.id);
  out.add(`Utilisé par ${counts.callers} élément(s) · utilise ${counts.callees} élément(s)`);
}

function describeMembers(db: DatabaseSync, node: NodeInfo, out: BudgetedText): void {
  const members = childrenOf(db, node.id);
  if (members.length === 0) return;
  out.add(`Membres (${members.length}) :`);
  for (const member of members) out.add(`  ${nodeLine(member, { inFile: true })}`);
}

function addCode(root: string, node: NodeInfo, full: boolean, out: BudgetedText): void {
  const max = full ? Number.MAX_SAFE_INTEGER : EXCERPT_LINES;
  const source = readLines(root, node.path, node.startLine, node.endLine, max, node.indexedAt);
  if (source === null) {
    out.add("(fichier illisible sur le disque)");
    return;
  }
  if (source.changedSinceIndex) out.add("Attention : fichier modifié depuis l'indexation, lignes peut-être décalées.");
  for (const line of numbered(source)) {
    if (!out.add(line)) break;
  }
  const hidden = source.totalInRange - source.lines.length;
  if (hidden > 0) out.add(`… ${hidden} ligne(s) de plus — « code: true » pour tout voir.`);
}

function describe(db: DatabaseSync, root: string, node: NodeInfo, args: DefinitionArgs, out: BudgetedText): void {
  out.add(nodeLine(node));
  if (node.doc) out.add(`Doc : ${node.doc}`);
  describeLinks(db, node, out);
  if (CONTAINER_KINDS.has(node.kind)) describeMembers(db, node, out);
  if (args.code || !CONTAINER_KINDS.has(node.kind)) addCode(root, node, args.code ?? false, out);
}

export function definition(db: DatabaseSync, root: string, args: DefinitionArgs): string {
  const matches = findSymbols(db, args.symbole);
  if (matches.length === 0) {
    const close = searchNodes(db, args.symbole, null, 5).nodes;
    const hint = close.length > 0 ? `\nProches :\n${close.map((n) => nodeLine(n)).join("\n")}` : "";
    return `Aucun symbole nommé « ${args.symbole} ».${hint}`;
  }
  const out = new BudgetedText(args.budget ?? DEFAULT_BUDGET);
  if (matches.length > 1) {
    out.add(`${matches.length} symboles nommés « ${args.symbole} » — précise avec « Classe.methode » ou « chemin:nom ».`);
  }
  for (const node of matches.slice(0, MAX_HOMONYMS)) {
    if (matches.length > 1) out.add("");
    describe(db, root, node, args, out);
  }
  out.skip(Math.max(0, matches.length - MAX_HOMONYMS));
  return out.finish();
}
