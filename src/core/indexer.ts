/**
 * Runs the C++ indexer (skelton-indexer) and reads its JSON summary.
 * The TypeScript side never parses code itself: it only talks to this program and to the database.
 */
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";

import { SkeltonError } from "./errors.ts";
import { indexerBinaryPath } from "./paths.ts";

const execFileAsync = promisify(execFile);

export type IndexPhase = "scan" | "parse" | "save" | "links";

export interface IndexProgress {
  phase: IndexPhase;
  done: number;
  total: number;
}

export interface IndexOptions {
  excludeTests?: boolean;
  threads?: number;
  /** Called as the indexer advances (files found, files read, saving, links). */
  onProgress?: (progress: IndexProgress) => void;
}

const PHASES: ReadonlySet<string> = new Set(["scan", "parse", "save", "links"]);

/** "progress parse 12 835" -> { phase, done, total }; anything else -> null. */
export function parseProgressLine(line: string): IndexProgress | null {
  const match = /^progress (\w+) (\d+) (\d+)$/.exec(line.trim());
  if (!match || !PHASES.has(match[1] ?? "")) return null;
  return { phase: match[1] as IndexPhase, done: Number(match[2]), total: Number(match[3]) };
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
  if (!options.onProgress) return parseSummary(await runBinary(args));
  args.push("--progress");
  return parseSummary(await runWithProgress(args, options.onProgress));
}

/** Like runBinary, but reads the indexer's progress lines from stderr as they come. */
function runWithProgress(args: string[], onProgress: (progress: IndexProgress) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(indexerBinaryPath(), args, { windowsHide: true });
    } catch (error) {
      reject(error);
      return;
    }
    const stdout: Buffer[] = [];
    const errors: string[] = [];
    let pending = "";
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      const lines = (pending + chunk).split(/\r?\n/);
      pending = lines.pop() ?? "";
      for (const line of lines) {
        const progress = parseProgressLine(line);
        if (progress) onProgress(progress);
        else if (line.trim()) errors.push(line);
      }
    });
    child.on("error", (error) => reject(new SkeltonError(`L'indexeur n'a pas pu démarrer : ${error.message}`)));
    child.on("close", (code) => {
      if (pending.trim() && !parseProgressLine(pending)) errors.push(pending);
      if (code === 0) resolve(Buffer.concat(stdout).toString("utf8"));
      else reject(new SkeltonError(`L'indexeur a échoué : ${errors.join("\n").trim() || `code ${code}`}`));
    });
  });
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
