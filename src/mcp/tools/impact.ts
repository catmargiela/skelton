/**
 * impact(symbole): everything that may break if a symbol changes — its users, their users…,
 * subclasses, importing files — grouped by file, with how sure each link is.
 */
import type { DatabaseSync } from "node:sqlite";

import { BudgetedText, DEFAULT_BUDGET } from "../budget.ts";
import { shortLine, shortName } from "../format.ts";
import { type NodeInfo, nodesByIds } from "../graph-queries.ts";
import { resolveOne } from "../resolve.ts";
import { DEPENDENCY_KINDS, type Reached, traverse } from "../traversal.ts";

export interface ImpactArgs {
  symbole: string;
  profondeur?: number | undefined;
  budget?: number | undefined;
}

/** A file with hundreds of touched elements must not eat the whole budget. */
const ITEMS_PER_FILE = 12;

interface FileImpact {
  path: string;
  items: { node: NodeInfo; reached: Reached }[];
}

function byFile(reached: Reached[], byId: Map<number, NodeInfo>): FileImpact[] {
  const files = new Map<string, FileImpact>();
  for (const r of reached) {
    const node = byId.get(r.id);
    if (!node) continue;
    const entry = files.get(node.path) ?? { path: node.path, items: [] };
    entry.items.push({ node, reached: r });
    files.set(node.path, entry);
  }
  // Closest first: a file touched at level 1 matters more than one at level 3.
  const closest = (f: FileImpact) => Math.min(...f.items.map((i) => i.reached.depth));
  return [...files.values()].sort((a, b) => closest(a) - closest(b) || b.items.length - a.items.length);
}

function itemLabel(item: { node: NodeInfo; reached: Reached }): string {
  const sure = item.reached.confidence === "INFERRED" ? "?" : "";
  return `${item.node.kind === "file" ? "(le fichier)" : item.node.qualifiedName}${sure} [n${item.reached.depth}]`;
}

export function impact(db: DatabaseSync, args: ImpactArgs): string {
  const resolved = resolveOne(db, args.symbole);
  if ("message" in resolved) return resolved.message;
  const start = resolved.node;
  const depth = args.profondeur ?? 3;
  const { reached, truncated } = traverse(db, start.id, "backward", DEPENDENCY_KINDS, depth);
  const out = new BudgetedText(args.budget ?? DEFAULT_BUDGET);
  out.add(`Impact d'un changement de ${shortLine(start)} (profondeur ${depth}) :`);
  if (reached.length === 0) {
    out.add("Rien dans le projet n'en dépend : le changement est local (vérifie les appels dynamiques et l'API publique).");
    return out.finish();
  }
  const byId = nodesByIds(db, reached.map((r) => r.id));
  const files = byFile(reached, byId);
  const inferred = reached.filter((r) => r.confidence === "INFERRED").length;
  out.add(
    `${reached.length} élément(s) dans ${files.length} fichier(s) peuvent être touchés — ` +
      `${reached.length - inferred} par des liens sûrs (EXTRAIT), ${inferred} par au moins un lien supposé (DÉDUIT, marqué « ? »).`,
  );
  if (truncated) out.add("(parcours arrêté à 5 000 éléments : l'impact réel est plus large)");
  out.add("Fichiers concernés (n1 = utilise directement, n2 = utilise un utilisateur…) :");
  for (const file of files) {
    const shown = file.items.slice(0, ITEMS_PER_FILE).map(itemLabel).join(", ");
    const more = file.items.length > ITEMS_PER_FILE ? `, … +${file.items.length - ITEMS_PER_FILE}` : "";
    out.add(`  ${file.path} — ${shown}${more}`);
  }
  out.add(`Pour le détail d'un niveau : appelants("${shortName(start)}", profondeur).`);
  return out.finish("augmente « budget » ou réduis « profondeur »");
}
