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

export function formatIndexSummary(summary: IndexSummary): string {
  const lines = [
    `Indexation terminée en ${number.format(summary.durationMs)} ms.`,
    `Fichiers : ${number.format(summary.filesScanned)} trouvés, ${number.format(summary.filesIndexed)} analysés, ` +
      `${number.format(summary.filesUnchanged)} inchangés, ${number.format(summary.filesRemoved)} retirés.`,
    `Graphe : ${number.format(summary.nodes)} éléments et ${number.format(summary.edges)} liens au total (fichiers compris).`,
  ];
  if (summary.filesSkipped > 0) {
    lines.push(`Ignorés : ${plural(summary.filesSkipped, "fichier illisible ou trop gros", "fichiers illisibles ou trop gros")}.`);
  }
  if (summary.filesWithErrors > 0) {
    lines.push(`Attention : ${plural(summary.filesWithErrors, "fichier contient", "fichiers contiennent")} des erreurs de syntaxe (indexés quand même).`);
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
