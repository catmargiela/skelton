#!/usr/bin/env node
/**
 * The `skelton` command. Each sub-command lives in its own small function;
 * messages for the user are in French.
 */
import { existsSync, statSync } from "node:fs";
import { parseArgs } from "node:util";

import { SkeltonError } from "../core/errors.ts";
import { ensureGitignored, type GitignoreResult } from "../core/gitignore.ts";
import { runIndexer } from "../core/indexer.ts";
import { projectPaths } from "../core/paths.ts";
import { tryRememberProject } from "../core/project-registry.ts";
import { filesWithSyntaxErrors, getStatus } from "../core/status.ts";
import { formatIndexSummary, formatStatus } from "./format.ts";
import { progressLine } from "./progress-bar.ts";
import { connectCommand, disconnectCommand, mcpCommand, type Scope } from "./mcp-commands.ts";
import { parsePort, uiCommand } from "./ui-command.ts";

const HELP = `skelton — le plan de ton projet, pour Claude Code et pour toi.

Utilisation : skelton <commande> [dossier] [options]

Commandes :
  index [dossier]    Analyse le projet (dossier courant par défaut)
  status [dossier]   Montre l'état de l'index
  ui [dossier]       Ouvre le plan du projet dans ton navigateur
  connect            Branche skelton sur Claude Code (tous tes projets)
  disconnect         Débranche skelton de Claude Code
  mcp [dossier]      Serveur MCP (lancé par Claude Code, pas par toi)
  help               Affiche cette aide

Options :
  --exclude-tests    (index) Ignore les fichiers et dossiers de tests
  --threads <n>      (index) Nombre de fils d'analyse (par défaut : un par cœur)
  --json             (index, status) Résultat en JSON
  --port <n>         (ui) Port local (défaut 4747)
  --no-open          (ui) N'ouvre pas le navigateur
  --scope <portée>   (connect, disconnect) user = tous les projets (défaut),
                     local = seulement le dossier courant
`;

const OPTIONS = {
  "exclude-tests": { type: "boolean" },
  threads: { type: "string" },
  json: { type: "boolean" },
  scope: { type: "string" },
  port: { type: "string" },
  "no-open": { type: "boolean" },
  help: { type: "boolean", short: "h" },
} as const;

type Values = ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>["values"];

function projectRoot(arg: string | undefined): string {
  const { root } = projectPaths(arg ?? ".");
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    throw new SkeltonError(`Dossier introuvable : ${root}`);
  }
  return root;
}

function parseThreads(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const threads = Number(value);
  if (!Number.isInteger(threads) || threads < 1 || threads > 256) {
    throw new SkeltonError("--threads doit être un nombre entre 1 et 256.");
  }
  return threads;
}

async function indexCommand(rootArg: string | undefined, values: Values): Promise<void> {
  const root = projectRoot(rootArg);
  const line = values.json ? null : progressLine();
  let summary;
  try {
    summary = await runIndexer(root, {
      excludeTests: values["exclude-tests"] ?? false,
      threads: parseThreads(values.threads),
      onProgress: line?.update,
    });
  } finally {
    line?.clear();
  }
  const listProblem = tryRememberProject(root);
  if (listProblem) console.error(`Attention : ${listProblem}.`);
  // The index is built at this point: a .gitignore problem must not hide that.
  let gitignore: GitignoreResult | "failed";
  let gitignoreError = "";
  try {
    gitignore = ensureGitignored(root);
  } catch (error) {
    gitignore = "failed";
    gitignoreError = (error as Error).message;
  }
  if (values.json) {
    console.log(JSON.stringify({ ...summary, gitignore }));
    return;
  }
  console.log(formatIndexSummary(summary, summary.filesWithErrors ? filesWithSyntaxErrors(summary.dbPath) : []));
  if (gitignore === "added") console.log("« .skelton/ » ajouté au .gitignore du projet.");
  if (gitignore === "failed") console.warn(`Attention : .gitignore non mis à jour (${gitignoreError}).`);
}

async function statusCommand(rootArg: string | undefined, values: Values): Promise<void> {
  const status = await getStatus(projectRoot(rootArg));
  if (values.json) {
    console.log(JSON.stringify(status));
    return;
  }
  if (!status.indexed) {
    console.log(`Projet : ${status.root}\nPas encore indexé. Lance : skelton index`);
    return;
  }
  console.log(formatStatus(status));
}

function parseScope(value: string | undefined): Scope | undefined {
  if (value === undefined) return undefined;
  if (value === "user" || value === "local" || value === "project") return value;
  throw new SkeltonError("--scope doit valoir user, local ou project.");
}

function connect(values: Values): void {
  const scope = parseScope(values.scope) ?? "user";
  connectCommand(scope, import.meta.filename);
  console.log(
    scope === "user"
      ? "skelton est branché sur Claude Code pour tous tes projets.\n" +
          "Ouvre Claude Code dans un projet : il l'indexe au démarrage et peut l'interroger."
      : `skelton est branché sur Claude Code pour ce dossier (portée ${scope}).`,
  );
  console.log("Vérifie avec : claude mcp list");
}

function disconnect(values: Values): void {
  const removed = disconnectCommand(parseScope(values.scope));
  console.log(removed ? "skelton est débranché de Claude Code." : "skelton n'était pas branché sur Claude Code.");
}

export async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  const [command = "help", target, extra] = positionals;
  if (extra !== undefined) throw new SkeltonError(`Argument en trop : ${extra}`);
  if (values.help || command === "help") {
    console.log(HELP);
    return 0;
  }
  if (command === "index") await indexCommand(target, values);
  else if (command === "status") await statusCommand(target, values);
  else if (command === "mcp") await mcpCommand(target);
  else if (command === "ui") await uiCommand(projectRoot(target), parsePort(values.port), !values["no-open"]);
  else if (command === "connect") connect(values);
  else if (command === "disconnect") disconnect(values);
  else throw new SkeltonError(`Commande inconnue : ${command}. Tape « skelton help ».`);
  return 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  if (error instanceof SkeltonError || (error as { code?: string }).code?.startsWith("ERR_PARSE_ARGS")) {
    console.error(`Erreur : ${(error as Error).message}`);
    process.exitCode = 1;
  } else {
    throw error;
  }
}
