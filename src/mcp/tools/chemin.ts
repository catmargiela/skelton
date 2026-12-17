/**
 * chemin(de, vers): the shortest chain of links between two elements, and how sure it is
 * (a chain is only as sure as its weakest link).
 */
import type { DatabaseSync } from "node:sqlite";

import { BudgetedText, DEFAULT_BUDGET } from "../budget.ts";
import { confidenceLabel, edgeVerb, shortLine, shortName } from "../format.ts";
import { nodesByIds } from "../graph-queries.ts";
import { resolveOne } from "../resolve.ts";
import { type Confidence, DEPENDENCY_KINDS, shortestPath, weakest } from "../traversal.ts";

export interface CheminArgs {
  de: string;
  vers: string;
  budget?: number | undefined;
}

export function chemin(db: DatabaseSync, args: CheminArgs): string {
  const from = resolveOne(db, args.de);
  if ("message" in from) return `Départ : ${from.message}`;
  const to = resolveOne(db, args.vers);
  if ("message" in to) return `Arrivée : ${to.message}`;
  if (from.node.id === to.node.id) return "Départ et arrivée sont le même élément.";

  const steps = shortestPath(db, from.node.id, to.node.id, DEPENDENCY_KINDS);
  if (steps === null) {
    return `Aucun chemin entre ${shortName(from.node)} et ${shortName(to.node)} (ni direct, ni par un élément commun, sur 10 liens au plus).`;
  }
  const byId = nodesByIds(db, steps.map((s) => s.id));
  const overall = steps.reduce<Confidence>((acc, s) => (s.confidence ? weakest(acc, s.confidence) : acc), "EXTRACTED");
  const directed = steps.every((s) => !s.reversed);
  const out = new BudgetedText(args.budget ?? DEFAULT_BUDGET);
  out.add(
    `Chemin de ${steps.length - 1} lien(s), ${directed ? "dans le sens des appels" : "en passant par un élément commun"} — ` +
      `confiance : ${confidenceLabel(overall)}${overall === "INFERRED" ? " (au moins un lien supposé)" : ""}`,
  );
  for (const step of steps) {
    const node = byId.get(step.id);
    if (!node) continue;
    if (step.edgeKind && step.confidence) {
      const verb = edgeVerb(step.edgeKind);
      // Reversed link: it is the element below that uses the one above.
      const arrow = step.reversed ? `↑ ${verb} (l'élément ci-dessous ${verb} celui du dessus)` : `↓ ${verb}`;
      out.add(`   ${arrow} · ${confidenceLabel(step.confidence)}`);
    }
    out.add(shortLine(node));
  }
  return out.finish();
}
