/**
 * /api/projets: the projects known on this computer — list, add (analyses it), forget.
 * Forgetting only removes it from the list: nothing is deleted on disk.
 */
import { existsSync, statSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import path from "node:path";

import { ensureGitignored } from "../core/gitignore.ts";
import { runIndexer } from "../core/indexer.ts";
import {
  findProject, forgetProject, type KnownProject, listProjects, projectId, projectState, rememberProject,
} from "../core/project-registry.ts";
import type { ProjectEntry } from "../shared/api-types.ts";
import { HttpError } from "./http-error.ts";

const MAX_BODY = 10_000;

/** One analysis at a time from the web app: a second click must not start a second one. */
let analysing = false;

function entry(project: KnownProject, defaultId: string): ProjectEntry {
  return { ...project, state: projectState(project), isDefault: project.id === defaultId };
}

export function listEntries(defaultRoot: string): ProjectEntry[] {
  const defaultId = projectId(defaultRoot);
  return listProjects().map((p) => entry(p, defaultId));
}

/** The project a request is about: ?projet=<id>, or the one `skelton ui` was started with. */
export function projectRootFor(url: URL, defaultRoot: string): string {
  const id = url.searchParams.get("projet");
  if (!id || id === projectId(defaultRoot)) return defaultRoot;
  const project = findProject(id);
  if (!project) throw new HttpError(404, "Projet inconnu : il a peut-être été retiré de la liste.");
  return project.root;
}

/** JSON body only: a page from another site cannot send that without the browser asking first. */
async function readJson(req: IncomingMessage): Promise<unknown> {
  if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) {
    throw new HttpError(415, "Corps attendu en JSON.");
  }
  let body = "";
  for await (const chunk of req) {
    body += String(chunk);
    if (body.length > MAX_BODY) throw new HttpError(413, "Requête trop longue.");
  }
  try {
    return JSON.parse(body);
  } catch {
    throw new HttpError(400, "JSON illisible.");
  }
}

/** Adds a folder: checks it, analyses it (may take a while on a big project), remembers it. */
export async function addProject(req: IncomingMessage, defaultRoot: string): Promise<ProjectEntry> {
  const body = await readJson(req);
  const chemin = (body as { chemin?: unknown } | null)?.chemin;
  if (typeof chemin !== "string" || chemin.trim() === "") throw new HttpError(400, "Indique le chemin du dossier du projet.");
  const root = path.resolve(chemin.trim());
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new HttpError(400, `Dossier introuvable : ${root}`);
  if (analysing) throw new HttpError(409, "Une autre analyse est en cours : attends qu'elle se termine.");
  analysing = true;
  try {
    await runIndexer(root);
  } finally {
    analysing = false;
  }
  const project = rememberProject(root);
  try {
    ensureGitignored(root);
  } catch {
    // The project is analysed and listed; a read-only .gitignore must not turn that into an error.
  }
  return entry(project, projectId(defaultRoot));
}

export function removeProject(url: URL, defaultRoot: string): { retire: boolean } {
  const id = url.searchParams.get("projet") ?? "";
  if (id === projectId(defaultRoot)) throw new HttpError(400, "C'est le projet ouvert au démarrage : il reste dans la liste.");
  return { retire: forgetProject(id) };
}
