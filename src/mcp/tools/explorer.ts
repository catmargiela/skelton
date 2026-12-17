/**
 * explorer(question): the entry point. From a question in plain words, the most relevant
 * elements with their neighbours, the key files, and an excerpt of the best match.
 */
import type { DatabaseSync } from "node:sqlite";

import { BudgetedText, DEFAULT_BUDGET } from "../budget.ts";
import { nodeLine, shortName } from "../format.ts";
import { type NodeInfo, nodesByIds } from "../graph-queries.ts";
import { questionTerms, rankForQuestion, type Scored } from "../relevance.ts";
import { numbered, readLines } from "../source.ts";
import { type Direction, traverse, USE_KINDS } from "../traversal.ts";

export interface ExplorerArgs {
  question: string;
  profondeur?: number | undefined;
  budget?: number | undefined;
}

const RESULTS = 6;
const NEIGHBOURS_SHOWN = 6;
const EXCERPT_LINES = 6;

function neighbourList(db: DatabaseSync, node: NodeInfo, direction: Direction, depth: number): string {
  // A file is linked to others by imports; a symbol by calls, `new` and JSX.
  const kinds = node.kind === "file" ? ["imports"] : USE_KINDS;
  const { reached } = traverse(db, node.id, direction, kinds, depth, 200);
  if (reached.length === 0) return "—";
  const byId = nodesByIds(db, reached.slice(0, NEIGHBOURS_SHOWN).map((r) => r.id));
  const names = reached.slice(0, NEIGHBOURS_SHOWN).flatMap((r) => {
    const n = byId.get(r.id);
    return n ? [`${shortName(n)}${r.confidence === "INFERRED" ? "?" : ""}`] : [];
  });
  const more = reached.length > NEIGHBOURS_SHOWN ? ` (+${reached.length - NEIGHBOURS_SHOWN})` : "";
  return `${names.join(", ")}${more}`;
}

function addExcerpt(root: string, best: NodeInfo, out: BudgetedText): void {
  if (best.kind === "file" || best.kind === "class" || best.kind === "interface") return;
  const source = readLines(root, best.path, best.startLine, best.endLine, EXCERPT_LINES, best.indexedAt);
  if (!source) return;
  out.add(`Début de ${best.qualifiedName} :`);
  for (const line of numbered(source)) out.add(line);
}

function keyFiles(results: Scored[]): string {
  const counts = new Map<string, number>();
  for (const r of results) counts.set(r.node.path, (counts.get(r.node.path) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([path, n]) => `${path} (${n})`).join(", ");
}

export function explorer(db: DatabaseSync, root: string, args: ExplorerArgs): string {
  const terms = questionTerms(args.question);
  if (terms.length === 0) return "Question trop vague : donne quelques mots-clés du domaine (ex. « paiement facture »).";
  const results = rankForQuestion(db, terms, RESULTS);
  const searched = terms.map((t) => (t.forms.length > 1 ? `${t.word} (${t.forms.slice(1).join("/")})` : t.word)).join(", ");
  if (results.length === 0) {
    return `Rien ne correspond à : ${searched}. Essaie d'autres mots (en anglais si le code est en anglais), ou chercher(nom).`;
  }
  const depth = args.profondeur ?? 1;
  const out = new BudgetedText(args.budget ?? DEFAULT_BUDGET);
  out.add(`Mots cherchés : ${searched} — ${results.length} élément(s) les plus pertinents :`);
  results.forEach((r, i) => {
    out.add(`${i + 1}. ${nodeLine(r.node)}`);
    if (r.node.doc) out.add(`   ${r.node.doc.slice(0, 160)}`);
    if (depth > 0) {
      out.add(`   utilisé par : ${neighbourList(db, r.node, "backward", depth)}`);
      out.add(`   utilise : ${neighbourList(db, r.node, "forward", depth)}`);
    }
  });
  out.add(`Fichiers clés : ${keyFiles(results)}`);
  const [best] = results;
  if (best) {
    addExcerpt(root, best.node, out);
    out.add(`Suite : definition("${shortName(best.node)}") pour le code complet, impact(…) avant de modifier.`);
  }
  return out.finish();
}
