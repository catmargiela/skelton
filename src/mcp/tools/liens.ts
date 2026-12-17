/**
 * appelants(symbole) and appeles(symbole): who uses a symbol, and what it uses,
 * level by level up to a depth.
 */
import type { DatabaseSync } from "node:sqlite";

import { BudgetedText, DEFAULT_BUDGET } from "../budget.ts";
import { confidenceLabel, edgeVerb, shortLine, shortName } from "../format.ts";
import { type NodeInfo, nodesByIds } from "../graph-queries.ts";
import { resolveOne } from "../resolve.ts";
import { type Direction, type Reached, traverse, USE_KINDS } from "../traversal.ts";

export interface LiensArgs {
  symbole: string;
  profondeur?: number | undefined;
  budget?: number | undefined;
}

const TITLES: Record<Direction, string> = { backward: "Appelants de", forward: "Éléments utilisés par" };
const FILE_TITLES: Record<Direction, string> = { backward: "Fichiers qui importent", forward: "Fichiers importés par" };
const NONE: Record<Direction, string> = {
  backward: "Aucun appelant trouvé dans le projet (peut-être appelé dynamiquement, ou point d'entrée).",
  forward: "N'utilise aucun autre élément du projet (seulement des paquets ou du code natif).",
};

const PASSIVE: Record<string, string> = { calls: "appelé", instantiates: "créé", renders: "affiché", imports: "importé" };

/** "· appelle · EXTRAIT" at level 1; past it, which node led there. */
function reachedTail(r: Reached, byId: Map<number, NodeInfo>, direction: Direction): string {
  const confidence = confidenceLabel(r.confidence);
  if (r.depth > 1) {
    const via = byId.get(r.via);
    return ` · indirect${via ? ` via ${shortName(via)}` : ""} · ${confidence}`;
  }
  const verb = direction === "backward" ? edgeVerb(r.edgeKind) : (PASSIVE[r.edgeKind] ?? edgeVerb(r.edgeKind));
  return ` · ${verb} · ${confidence}`;
}

export function liens(db: DatabaseSync, args: LiensArgs, direction: Direction): string {
  const resolved = resolveOne(db, args.symbole);
  if ("message" in resolved) return resolved.message;
  const start = resolved.node;
  const depth = args.profondeur ?? 1;
  // A file is linked to other files by imports; a symbol by calls, `new` and JSX.
  const kinds = start.kind === "file" ? ["imports"] : USE_KINDS;
  const { reached, truncated } = traverse(db, start.id, direction, kinds, depth);
  const out = new BudgetedText(args.budget ?? DEFAULT_BUDGET);
  const title = start.kind === "file" ? FILE_TITLES[direction] : TITLES[direction];
  out.add(`${title} ${shortLine(start)} (profondeur ${depth}) :`);
  if (reached.length === 0) {
    out.add(NONE[direction]);
    return out.finish();
  }
  const byId = nodesByIds(db, [...reached.map((r) => r.id), ...reached.map((r) => r.via)]);
  for (let level = 1; level <= depth; level++) {
    const atLevel = reached.filter((r) => r.depth === level);
    if (atLevel.length === 0) break;
    out.add(`niveau ${level} (${atLevel.length}) :`);
    for (const r of atLevel) {
      const node = byId.get(r.id);
      if (node) out.add(`  ${shortLine(node)}${reachedTail(r, byId, direction)}`);
    }
  }
  if (truncated) out.add("(parcours arrêté à 5 000 éléments)");
  return out.finish("augmente « budget » ou réduis « profondeur »");
}
