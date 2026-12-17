/**
 * The list of projects skelton has analysed on this computer, so the web app can switch
 * between them. One small JSON file in the user's settings folder; nothing leaves the machine.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { projectPaths } from "./paths.ts";

export interface KnownProject {
  id: string;        // short, stable: derived from the folder path
  name: string;      // folder name
  root: string;      // absolute path
  lastSeen: string;  // ISO date of the last analysis
}

interface RegistryFile {
  version: 1;
  projects: KnownProject[];
}

/** Settings folder: SKELTON_HOME, else the usual place for each system. */
export function settingsDir(): string {
  const override = process.env["SKELTON_HOME"];
  if (override) return override;
  if (process.platform === "win32") return path.join(process.env["APPDATA"] ?? path.join(os.homedir(), "AppData", "Roaming"), "skelton");
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support", "skelton");
  return path.join(process.env["XDG_CONFIG_HOME"] ?? path.join(os.homedir(), ".config"), "skelton");
}

function registryPath(): string {
  return path.join(settingsDir(), "projets.json");
}

export function projectId(root: string): string {
  // Windows paths are case-insensitive: C:\Code and c:\code are one project.
  const key = process.platform === "win32" ? root.toLowerCase() : root;
  return createHash("sha256").update(key).digest("hex").slice(0, 12);
}

/** Known projects, most recently analysed first. A damaged file counts as an empty list. */
export function listProjects(): KnownProject[] {
  try {
    const data = JSON.parse(readFileSync(registryPath(), "utf8")) as Partial<RegistryFile>;
    if (!Array.isArray(data.projects)) return [];
    return data.projects
      .filter((p): p is KnownProject => typeof p?.root === "string" && typeof p.id === "string" && typeof p.name === "string")
      .sort((a, b) => String(b.lastSeen).localeCompare(String(a.lastSeen)));
  } catch {
    return [];
  }
}

function save(projects: KnownProject[]): void {
  mkdirSync(settingsDir(), { recursive: true });
  const file = registryPath();
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify({ version: 1, projects } satisfies RegistryFile, null, 2)}\n`);
  try {
    renameSync(temp, file); // never a half-written list (two runs at once may still drop one update)
  } catch (error) {
    rmSync(temp, { force: true }); // Windows: the list may be held open by another program
    throw error;
  }
}

/** Adds or refreshes a project after it has been analysed. */
export function rememberProject(rootArg: string): KnownProject {
  const { root } = projectPaths(rootArg);
  const project: KnownProject = { id: projectId(root), name: path.basename(root), root, lastSeen: new Date().toISOString() };
  save([project, ...listProjects().filter((p) => p.id !== project.id)]);
  return project;
}

/**
 * Same, for callers whose real work (the analysis) is already done: a settings folder that
 * cannot be written must not turn that into a failure. Returns the problem, if any.
 */
export function tryRememberProject(root: string): string | null {
  try {
    rememberProject(root);
    return null;
  } catch (error) {
    return `liste des projets non mise à jour (${(error as Error).message})`;
  }
}

export function forgetProject(id: string): boolean {
  const projects = listProjects();
  const kept = projects.filter((p) => p.id !== id);
  if (kept.length === projects.length) return false;
  save(kept);
  return true;
}

export function findProject(id: string): KnownProject | null {
  return listProjects().find((p) => p.id === id) ?? null;
}

/** Still on disk and analysed? (a project folder may have been moved or deleted since) */
export function projectState(project: KnownProject): "ok" | "missing" | "not-indexed" {
  if (!existsSync(project.root) || !statSync(project.root).isDirectory()) return "missing";
  return existsSync(projectPaths(project.root).dbPath) ? "ok" : "not-indexed";
}
