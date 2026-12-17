/**
 * The skelton MCP server: exposes the project graph to Claude Code over stdio.
 *
 * On start it refreshes the index (incremental, usually well under a second) so a new
 * Claude Code session never works on a stale map. Tool calls wait for that refresh.
 */
import { existsSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { SkeltonError } from "../core/errors.ts";
import { ensureGitignored } from "../core/gitignore.ts";
import { openGraph } from "../core/graph-db.ts";
import { runIndexer } from "../core/indexer.ts";
import { projectPaths } from "../core/paths.ts";
import { DEFAULT_BUDGET, MAX_BUDGET, MIN_BUDGET } from "./budget.ts";
import { FRENCH_KINDS } from "./kinds.ts";
import { chercher } from "./tools/chercher.ts";
import { definition } from "./tools/definition.ts";
import { fichierResume } from "./tools/fichier-resume.ts";

export const SERVER_INSTRUCTIONS = `skelton connaît le plan de ce projet : fonctions, classes, fichiers et leurs liens.
Avant grep, glob ou l'ouverture d'un fichier pour trouver du code, interroge skelton :
chercher (par nom) → definition (signature, doc, extrait) → fichier_resume (plan d'un fichier).
Les réponses sont courtes par défaut ; « budget » (tokens) et « code: true » en donnent plus.`;

const budget = z
  .number().int().min(MIN_BUDGET).max(MAX_BUDGET).optional()
  .describe(`Taille maximale de la réponse en tokens (défaut ${DEFAULT_BUDGET}).`);

type TextResult = { content: { type: "text"; text: string }[]; isError?: boolean };

export interface ServerOptions {
  root: string;
  /** Refresh the index before answering (default true). */
  autoIndex?: boolean;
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
          try {
            ensureGitignored(root);
          } catch (error) {
            log(`.gitignore non mis à jour : ${(error as Error).message}`);
          }
        },
        (error: unknown) => log(`réindexation impossible : ${(error as Error).message}`),
      );

  /** Runs a tool against a fresh read-only connection; errors become readable answers. */
  async function answer(run: (db: DatabaseSync) => string): Promise<TextResult> {
    await ready;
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
  }

  const server = new McpServer({ name: "skelton", version: "0.1.0" }, { instructions: SERVER_INSTRUCTIONS });
  const readOnly = { readOnlyHint: true, openWorldHint: false };

  server.registerTool("chercher", {
    title: "Chercher dans le plan du projet",
    description:
      "Trouve fonctions, classes, méthodes, types et fichiers par nom, par mots du nom (« user service » trouve " +
      "UserService) ou par commentaire. Renvoie signature + fichier:lignes. À utiliser avant grep/glob.",
    inputSchema: {
      nom: z.string().min(1).max(200).describe("Nom ou mots à chercher."),
      type: z.enum(FRENCH_KINDS).optional().describe("Ne garder qu'un type d'élément."),
      limite: z.number().int().min(1).max(200).optional().describe("Nombre maximal de résultats (défaut 20)."),
      budget,
    },
    annotations: readOnly,
  }, async (args) => answer((db) => chercher(db, args)));

  server.registerTool("definition", {
    title: "Définition d'un symbole",
    description:
      "Où et comment un symbole est défini : signature, doc, classe parente, héritage, nombre d'utilisateurs, " +
      "membres d'une classe et extrait de code. « code: true » donne le corps complet. Accepte « nom », " +
      "« Classe.methode » ou « chemin:nom ». À utiliser au lieu d'ouvrir le fichier.",
    inputSchema: {
      symbole: z.string().min(1).max(300).describe("« add », « UserService.find » ou « src/lib/math.ts:add »."),
      code: z.boolean().optional().describe("Inclure tout le code du symbole (défaut : extrait de 8 lignes)."),
      budget,
    },
    annotations: readOnly,
  }, async (args) => answer((db) => definition(db, root, args)));

  server.registerTool("fichier_resume", {
    title: "Résumé d'un fichier",
    description:
      "Plan d'un fichier sans le lire : ses symboles (signatures, lignes), les fichiers qu'il importe, " +
      "les paquets utilisés et les fichiers qui l'importent. Chemin relatif à la racine, ou sa fin (« math.ts »).",
    inputSchema: {
      chemin: z.string().min(1).max(500).describe("Chemin du fichier, ex. « src/lib/math.ts »."),
      budget,
    },
    annotations: readOnly,
  }, async (args) => answer((db) => fichierResume(db, args)));

  return server;
}
