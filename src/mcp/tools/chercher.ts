/**
 * chercher(nom): find symbols and files by name, name words or doc comment.
 */
import type { DatabaseSync } from "node:sqlite";

import { BudgetedText, DEFAULT_BUDGET } from "../budget.ts";
import { nodeLine } from "../format.ts";
import { searchNodes } from "../graph-queries.ts";
import { type FrenchKind, KIND_BY_FRENCH } from "../kinds.ts";

export interface ChercherArgs {
  nom: string;
  type?: FrenchKind | undefined;
  limite?: number | undefined;
  budget?: number | undefined;
}

/** Search results only need a hint of what a symbol does; definition(…) gives the full doc. */
const MAX_DOC_CHARS = 100;

function firstSentence(doc: string): string {
  const end = doc.search(/[.!?](\s|$)/);
  const sentence = end >= 0 ? doc.slice(0, end + 1) : doc;
  return sentence.length > MAX_DOC_CHARS ? `${sentence.slice(0, MAX_DOC_CHARS - 1)}…` : sentence;
}

export function chercher(db: DatabaseSync, args: ChercherArgs): string {
  const limit = args.limite ?? 20;
  const kind = args.type ? KIND_BY_FRENCH[args.type] : null;
  const { nodes, total } = searchNodes(db, args.nom, kind, limit);
  if (nodes.length === 0) {
    return `Aucun résultat pour « ${args.nom} »${args.type ? ` (type ${args.type})` : ""}. ` +
      "Essaie un autre mot, une partie du nom, ou sans filtre de type.";
  }
  const out = new BudgetedText(args.budget ?? DEFAULT_BUDGET);
  out.add(`${total} résultat(s) pour « ${args.nom} »${total > nodes.length ? `, ${nodes.length} premiers` : ""} :`);
  for (const node of nodes) {
    out.add(nodeLine(node));
    if (node.doc) out.add(`    ${firstSentence(node.doc)}`);
  }
  out.skip(total - nodes.length);
  return out.finish("augmente « limite » ou « budget », ou précise la recherche");
}
