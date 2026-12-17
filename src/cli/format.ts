/**
 * Turns results into short French text for the terminal.
 */
import type { IndexSummary } from "../core/indexer.ts";
import type { IndexedStatus, PendingChanges } from "../core/status.ts";

/** [singular, plural] */
type Label = readonly [string, string];

const NODE_LABELS: Record<string, Label> = {
  function: ["fonction", "fonctions"],
  method: ["méthode", "méthodes"],
  class: ["classe", "classes"],
  interface: ["interface", "interfaces"],
  type: ["type", "types"],
  enum: ["énumération", "énumérations"],
  variable: ["variable", "variables"],
  namespace: ["paquet", "paquets"],
};

const EDGE_LABELS: Record<string, Label> = {
  contains: ["contient", "contient"],
  imports: ["import", "imports"],
  calls: ["appel", "appels"],
  instantiates: ["création d'objet", "créations d'objets"],
  renders: ["composant affiché", "composants affichés"],
  extends: ["héritage", "héritages"],
  implements: ["implémentation", "implémentations"],
};

const CONFIDENCE_LABELS: Record<string, Label> = { EXTRACTED: ["EXTRAIT", "EXTRAITS"], INFERRED: ["DÉDUIT", "DÉDUITS"] };

const number = new Intl.NumberFormat("fr-FR");

function total(counts: Record<string, number>): number {
  return Object.values(counts).reduce((sum, n) => sum + n, 0);
}

/** "9 fonctions, 4 méthodes" — biggest first, unknown keys kept as they are. */
function breakdown(counts: Record<string, number>, labels: Record<string, Label> = {}): string {
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .map(([key, count]) => {
      const label = labels[key];
      return `${number.format(count)} ${label ? label[count > 1 ? 1 : 0] : key}`;
    })
    .join(", ");
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${number.format(Math.round(bytes / 1024))} Ko`;
  return `${(bytes / (1024 * 1024)).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} Mo`;
}

export function formatAge(date: Date, now: Date = new Date()): string {
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000);
  if (minutes < 1) return "à l'instant";
  if (minutes < 60) return `il y a ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `il y a ${hours} h`;
  return `il y a ${Math.floor(hours / 24)} j`;
}

function plural(count: number, singular: string, pluralForm: string): string {
  return `${number.format(count)} ${count > 1 ? pluralForm : singular}`;
}

export function formatChanges(changes: PendingChanges): string {
  const parts = [
    changes.modified.length ? plural(changes.modified.length, "modifié", "modifiés") : "",
    changes.added.length ? plural(changes.added.length, "nouveau", "nouveaux") : "",
    changes.deleted.length ? plural(changes.deleted.length, "supprimé", "supprimés") : "",
  ].filter(Boolean);
  return parts.length === 0 ? "aucun, l'index est à jour" : `${parts.join(", ")} → lance « skelton index »`;
}

/** 850 -> "850 ms", 12 345 -> "12,3 s". */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${number.format(ms)} ms`;
  return `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 }).format(ms / 1000)} s`;
}

/**
 * The end of an analysis: what changed first, then the size of the map, then what to look at.
 * `errorFiles`: a few of the files with syntax errors, to name them.
 */
export function formatIndexSummary(summary: IndexSummary, errorFiles: readonly string[] = []): string {
  const changed = summary.filesIndexed + summary.filesRemoved;
  const lines =
    changed === 0
      ? [`✓ Rien n'a changé depuis la dernière analyse (${plural(summary.filesScanned, "fichier", "fichiers")}).`]
      : [
          `✓ Analyse terminée en ${formatDuration(summary.durationMs)}.`,
          `  ${plural(summary.filesScanned, "fichier", "fichiers")} : ${[
            plural(summary.filesIndexed, "lu", "lus"),
            summary.filesUnchanged ? plural(summary.filesUnchanged, "inchangé", "inchangés") : "",
            summary.filesRemoved ? plural(summary.filesRemoved, "retiré", "retirés") : "",
          ]
            .filter(Boolean)
            .join(", ")}.`,
        ];
  lines.push(
    `  Le plan contient ${plural(summary.nodes, "élément", "éléments")} et ${plural(summary.edges, "lien", "liens")}.`,
  );
  if (summary.filesSkipped > 0) {
    lines.push(`  ${plural(summary.filesSkipped, "fichier ignoré (illisible ou trop gros)", "fichiers ignorés (illisibles ou trop gros)")}.`);
  }
  if (summary.filesWithErrors > 0) {
    const one = summary.filesWithErrors === 1;
    lines.push(
      `! ${plural(summary.filesWithErrors, "fichier contient", "fichiers contiennent")} des erreurs de syntaxe ; ` +
        `${one ? "il est analysé" : "ils sont analysés"} quand même, en sautant les passages illisibles :`,
    );
    for (const file of errorFiles) lines.push(`    ${file}`);
    const rest = summary.filesWithErrors - errorFiles.length;
    if (rest > 0) lines.push(`    … et ${plural(rest, "autre", "autres")}`);
  }
  return lines.join("\n");
}

export function formatStatus(status: IndexedStatus, now: Date = new Date()): string {
  const errors = status.filesWithErrors > 0 ? ` — ${number.format(status.filesWithErrors)} avec erreurs de syntaxe` : "";
  const relations = Object.fromEntries(Object.entries(status.edgesByKind).filter(([kind]) => kind !== "contains"));
  return [
    `Projet : ${status.root}`,
    `Dernière indexation : ${
      status.indexedAt ? `${formatAge(status.indexedAt, now)} (${status.indexedAt.toLocaleString("fr-FR")})` : "inconnue"
    }`,
    `Fichiers : ${number.format(status.files)} (${breakdown(status.languages)})${errors}`,
    `Éléments : ${number.format(total(status.nodesByKind))} — ${breakdown(status.nodesByKind, NODE_LABELS)}`,
    `Liens : ${number.format(total(relations))} — ${breakdown(relations, EDGE_LABELS)}`,
    `Confiance des liens : ${breakdown(status.edgesByConfidence, CONFIDENCE_LABELS)}`,
    `Base de données : ${formatBytes(status.dbSizeBytes)} (${status.dbPath})`,
    `Changements depuis : ${formatChanges(status.changes)}`,
  ].join("\n");
}
