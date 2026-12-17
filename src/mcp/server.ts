/**
 * The skelton MCP server: exposes the project graph to Claude Code over stdio.
 *
 * On start it refreshes the index (incremental, usually well under a second) so a new
 * Claude Code session never works on a stale map. Tool calls wait for that refresh.
 */
import { existsSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { SkeltonError } from "../core/errors.ts";
import { ensureGitignored } from "../core/gitignore.ts";
import { openGraph } from "../core/graph-db.ts";
import { runIndexer } from "../core/indexer.ts";
import { watchProject } from "../core/project-watcher.ts";
import { tryRememberProject } from "../core/project-registry.ts";
import { projectPaths } from "../core/paths.ts";
import { type Answer, registerTools } from "./register-tools.ts";

export const SERVER_INSTRUCTIONS = `skelton connaît le plan de ce projet : fonctions, classes, fichiers et leurs liens.
Avant grep, glob ou l'ouverture d'un fichier pour trouver du code, interroge skelton :
- question en mots → explorer ; nom connu → chercher, puis definition (signature, doc, extrait) ;
- qui l'utilise / qu'utilise-t-il → appelants / appeles ; avant de modifier → impact ;
- lien entre deux éléments → chemin ; plan d'un fichier → fichier_resume.
Les réponses sont courtes par défaut ; « budget » (tokens), « profondeur » et « code: true » en donnent plus.
Confiance des liens : EXTRAIT = lu dans le code, DÉDUIT (ou « ? ») = supposé.`;

export interface ServerOptions {
  root: string;
  /** Refresh the index before answering (default true). */
  autoIndex?: boolean;
  /** Keep it fresh while running: re-analyse after file changes, answer once done (default: autoIndex). */
  watch?: boolean;
  /** Where to report background problems (stderr by default; never stdout, which carries MCP). */
  log?: (message: string) => void;
}

export function createSkeltonServer(options: ServerOptions): McpServer {
  const { root, dbPath } = projectPaths(options.root);
  const log = options.log ?? ((message: string) => process.stderr.write(`[skelton] ${message}\n`));
  const ready: Promise<void> = options.autoIndex === false
    ? Promise.resolve()
    : runIndexer(root).then(
        () => {
          const listProblem = tryRememberProject(root);
          if (listProblem) log(listProblem);
          try {
            ensureGitignored(root);
          } catch (error) {
            log(`.gitignore non mis à jour : ${(error as Error).message}`);
          }
        },
        (error: unknown) => log(`réindexation impossible : ${(error as Error).message}`),
      );

  // A file Claude just edited is analysed again before the next answer (usually well under 1 s).
  const watcher =
    options.watch ?? options.autoIndex !== false
      ? watchProject(root, { onError: (message) => log(message) })
      : null;

  /** Runs a tool against a fresh read-only connection; errors become readable answers. */
  const answer: Answer = async (run) => {
    await ready;
    await watcher?.idle();
    if (!existsSync(dbPath)) {
      return { content: [{ type: "text", text: `Projet non indexé (${root}). Lance : skelton index` }], isError: true };
    }
    let db: DatabaseSync | null = null;
    try {
      db = openGraph(dbPath);
      return { content: [{ type: "text", text: run(db) }] };
    } catch (error) {
      if (!(error instanceof SkeltonError)) log(`erreur interne : ${(error as Error).stack ?? String(error)}`);
      return { content: [{ type: "text", text: `Erreur : ${(error as Error).message}` }], isError: true };
    } finally {
      db?.close();
    }
  };

  const server = new McpServer({ name: "skelton", version: "0.1.0" }, { instructions: SERVER_INSTRUCTIONS });
  registerTools(server, answer, root);
  server.server.onclose = () => watcher?.close(); // Claude Code closed the connection
  return server;
}
