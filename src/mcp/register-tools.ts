/**
 * Declares every MCP tool: name, description (what Claude Code reads to choose a tool),
 * parameter schema, and the function that answers.
 */
import type { DatabaseSync } from "node:sqlite";

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { DEFAULT_BUDGET, MAX_BUDGET, MIN_BUDGET } from "./budget.ts";
import { FRENCH_KINDS } from "./kinds.ts";
import { chemin } from "./tools/chemin.ts";
import { chercher } from "./tools/chercher.ts";
import { definition } from "./tools/definition.ts";
import { explorer } from "./tools/explorer.ts";
import { fichierResume } from "./tools/fichier-resume.ts";
import { impact } from "./tools/impact.ts";
import { liens } from "./tools/liens.ts";

export type TextResult = { content: { type: "text"; text: string }[]; isError?: boolean };
/** Runs a tool body against an open graph database and wraps its text (or error). */
export type Answer = (run: (db: DatabaseSync) => string) => Promise<TextResult>;

const budget = z
  .number().int().min(MIN_BUDGET).max(MAX_BUDGET).optional()
  .describe(`Taille maximale de la réponse en tokens (défaut ${DEFAULT_BUDGET}).`);

const symbole = z.string().min(1).max(300)
  .describe("« add », « UserService.find », « src/lib/math.ts:add », ou un chemin de fichier.");

const depth = (fallback: number) =>
  z.number().int().min(1).max(6).optional().describe(`Nombre de niveaux à suivre (défaut ${fallback}).`);

const readOnly = { readOnlyHint: true, openWorldHint: false };

function registerLookupTools(server: McpServer, answer: Answer, root: string): void {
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
      "membres d'une classe et extrait de code. « code: true » donne le corps complet. À utiliser au lieu " +
      "d'ouvrir le fichier.",
    inputSchema: {
      symbole,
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
}

function registerGraphTools(server: McpServer, answer: Answer, root: string): void {
  server.registerTool("explorer", {
    title: "Explorer le projet à partir d'une question",
    description:
      "Point d'entrée : à partir d'une question en mots (« comment les prix sont formatés »), donne les éléments " +
      "les plus pertinents, qui les utilise, ce qu'ils utilisent, les fichiers clés et un extrait du meilleur. " +
      "Souvent suffisant pour savoir où intervenir sans ouvrir de fichier.",
    inputSchema: {
      question: z.string().min(1).max(500).describe("La question, en mots du domaine (français ou anglais)."),
      profondeur: z.number().int().min(0).max(3).optional()
        .describe("Niveaux de voisins montrés pour chaque élément (défaut 1, 0 = aucun)."),
      budget,
    },
    annotations: readOnly,
  }, async (args) => answer((db) => explorer(db, root, args)));

  server.registerTool("appelants", {
    title: "Qui utilise ce symbole",
    description: "Les éléments qui appellent, créent ou affichent ce symbole, niveau par niveau, avec la confiance de chaque lien.",
    inputSchema: { symbole, profondeur: depth(1), budget },
    annotations: readOnly,
  }, async (args) => answer((db) => liens(db, args, "backward")));

  server.registerTool("appeles", {
    title: "Ce que ce symbole utilise",
    description: "Les éléments du projet que ce symbole appelle, crée ou affiche, niveau par niveau.",
    inputSchema: { symbole, profondeur: depth(1), budget },
    annotations: readOnly,
  }, async (args) => answer((db) => liens(db, args, "forward")));

  server.registerTool("chemin", {
    title: "Chemin entre deux éléments",
    description:
      "La plus courte chaîne de liens (appels, imports, héritage) entre deux éléments, et sa confiance " +
      "(celle de son lien le plus faible). Utile pour comprendre comment A finit par atteindre B.",
    inputSchema: { de: symbole, vers: symbole, budget },
    annotations: readOnly,
  }, async (args) => answer((db) => chemin(db, args)));

  server.registerTool("impact", {
    title: "Ce qui peut casser",
    description:
      "Avant de modifier un symbole ou un fichier : tout ce qui en dépend (utilisateurs, leurs utilisateurs, " +
      "sous-classes, fichiers qui l'importent), regroupé par fichier, avec les liens supposés marqués « ? ».",
    inputSchema: { symbole, profondeur: depth(3), budget },
    annotations: readOnly,
  }, async (args) => answer((db) => impact(db, args)));
}

export function registerTools(server: McpServer, answer: Answer, root: string): void {
  registerLookupTools(server, answer, root);
  registerGraphTools(server, answer, root);
}
