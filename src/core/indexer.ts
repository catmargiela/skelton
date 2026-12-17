/**
 * Runs the C++ indexer (skelton-indexer) and reads its JSON summary.
 * The TypeScript side never parses code itself: it only talks to this program and to the database.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { SkeltonError } from "./errors.ts";
import { indexerBinaryPath } from "./paths.ts";

const execFileAsync = promisify(execFile);

export interface IndexOptions {
  excludeTests?: boolean;
  threads?: number;
}

export interface IndexSummary {
  filesScanned: number;
  filesIndexed: number;
  filesUnchanged: number;
  filesRemoved: number;
  filesSkipped: number;
  filesWithErrors: number;
  nodes: number;
  edges: number;
  durationMs: number;
  dbPath: string;
}

const NUMBER_FIELDS = [
  "filesScanned", "filesIndexed", "filesUnchanged", "filesRemoved", "filesSkipped",
  "filesWithErrors", "nodes", "edges", "durationMs",
] as const;

/** Validates the indexer's output at the boundary between the two programs. */
export function parseSummary(text: string): IndexSummary {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new SkeltonError(`Réponse illisible de l'indexeur : ${text.slice(0, 200)}`);
  }
  if (typeof data !== "object" || data === null) {
    throw new SkeltonError("Réponse inattendue de l'indexeur.");
  }
  const record = data as Record<string, unknown>;
  const count = (field: (typeof NUMBER_FIELDS)[number]): number => {
    const value = record[field];
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
      throw new SkeltonError(`Réponse de l'indexeur incomplète : champ « ${field} » manquant.`);
    }
    return value;
  };
  const dbPath = record["dbPath"];
  if (typeof dbPath !== "string" || dbPath.length === 0) {
    throw new SkeltonError("Réponse de l'indexeur incomplète : champ « dbPath » manquant.");
  }
  return {
    filesScanned: count("filesScanned"),
    filesIndexed: count("filesIndexed"),
    filesUnchanged: count("filesUnchanged"),
    filesRemoved: count("filesRemoved"),
    filesSkipped: count("filesSkipped"),
    filesWithErrors: count("filesWithErrors"),
    nodes: count("nodes"),
    edges: count("edges"),
    durationMs: count("durationMs"),
    dbPath,
  };
}

async function runBinary(args: string[]): Promise<string> {
  try {
    const { stdout } = await execFileAsync(indexerBinaryPath(), args, {
      maxBuffer: 64 * 1024 * 1024,
      windowsHide: true,
    });
    return stdout;
  } catch (error) {
    if (error instanceof SkeltonError) throw error;
    const stderr = (error as { stderr?: string }).stderr?.trim();
    throw new SkeltonError(`L'indexeur a échoué : ${stderr || String(error)}`);
  }
}

export async function runIndexer(root: string, options: IndexOptions = {}): Promise<IndexSummary> {
  const args = ["index", root];
  if (options.excludeTests) args.push("--exclude-tests");
  if (options.threads) args.push("--threads", String(options.threads));
  return parseSummary(await runBinary(args));
}

/** Files the indexer would index, with the same ignore rules (relative paths, '/' separators). */
export async function listProjectFiles(root: string, excludeTests: boolean): Promise<string[]> {
  const args = ["list", root];
  if (excludeTests) args.push("--exclude-tests");
  const stdout = await runBinary(args);
  return stdout
    .split(/\r?\n/)
    .filter((line) => line.length > 0)
    .map((line) => line.slice(line.indexOf("\t") + 1));
}
