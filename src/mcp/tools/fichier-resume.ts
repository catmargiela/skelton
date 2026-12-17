/**
 * fichier_resume(chemin): a file's outline (symbols with signatures and lines), its imports
 * and who imports it, without reading its code.
 */
import type { DatabaseSync } from "node:sqlite";

import { BudgetedText, DEFAULT_BUDGET } from "../budget.ts";
import { type FileInfo, findFiles, importersOf, importsOf } from "../file-queries.ts";
import { nodeLine } from "../format.ts";
import { childrenOf, type NodeInfo } from "../graph-queries.ts";

export interface FichierResumeArgs {
  chemin: string;
  budget?: number | undefined;
}

/** Symbols as an indented tree: classes, then their methods below them. */
function addOutline(db: DatabaseSync, parent: NodeInfo["id"], depth: number, out: BudgetedText): void {
  for (const child of childrenOf(db, parent)) {
    out.add(`${"  ".repeat(depth)}${nodeLine(child, { inFile: true })}`);
    if (child.kind === "class" || child.kind === "interface" || child.kind === "namespace") addOutline(db, child.id, depth + 1, out);
  }
}

function listOrNone(items: string[]): string {
  return items.length > 0 ? items.join(", ") : "aucun";
}

function summarize(db: DatabaseSync, file: FileInfo, out: BudgetedText): void {
  const errors = file.hasErrors ? " · contient des erreurs de syntaxe" : "";
  out.add(`${file.path} — ${file.language}, ${file.lineCount} lignes${errors}`);
  const imports = importsOf(db, file);
  out.add(`Importe : ${listOrNone(imports.internal)}`);
  if (imports.external.length > 0) out.add(`Paquets : ${imports.external.join(", ")}`);
  out.add(`Importé par : ${listOrNone(importersOf(db, file))}`);
  out.add("Contenu :");
  addOutline(db, file.nodeId, 1, out);
}

export function fichierResume(db: DatabaseSync, args: FichierResumeArgs): string {
  const files = findFiles(db, args.chemin);
  if (files.length === 0) {
    return `Aucun fichier indexé ne correspond à « ${args.chemin} ». Donne un chemin relatif à la racine du projet.`;
  }
  const [file] = files;
  if (files.length > 1 || file === undefined) {
    return `Plusieurs fichiers correspondent à « ${args.chemin} », précise :\n${files.map((f) => f.path).join("\n")}`;
  }
  const out = new BudgetedText(args.budget ?? DEFAULT_BUDGET);
  summarize(db, file, out);
  return out.finish();
}
