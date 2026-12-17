/**
 * Reads source lines straight from the project files (the index stores positions, not code).
 */
import { readFileSync, statSync } from "node:fs";
import path from "node:path";

export interface SourceLines {
  lines: string[];          // the requested lines, without line breaks
  firstLine: number;        // 1-based number of lines[0]
  totalInRange: number;     // lines in the requested range (may exceed lines.length)
  changedSinceIndex: boolean;
}

/** Path inside the project, refusing anything that would escape it. */
export function projectFile(root: string, relPath: string): string | null {
  const absolute = path.resolve(root, relPath);
  const relative = path.relative(root, absolute);
  if (relative.startsWith("..") || path.isAbsolute(relative)) return null;
  return absolute;
}

/** Lines start..end (1-based, inclusive), at most maxLines of them. Null if the file is unreadable. */
export function readLines(
  root: string,
  relPath: string,
  start: number,
  end: number,
  maxLines: number,
  indexedAt: number,
): SourceLines | null {
  const file = projectFile(root, relPath);
  if (file === null) return null;
  let text: string;
  let mtimeMs: number;
  try {
    text = readFileSync(file, "utf8");
    mtimeMs = statSync(file).mtimeMs;
  } catch {
    return null;
  }
  const all = text.split(/\r?\n/);
  const from = Math.max(1, start);
  const to = Math.min(all.length, end);
  const count = Math.max(0, Math.min(to - from + 1, maxLines));
  return {
    lines: all.slice(from - 1, from - 1 + count),
    firstLine: from,
    totalInRange: Math.max(0, to - from + 1),
    changedSinceIndex: mtimeMs > (indexedAt + 1) * 1000,
  };
}

/** "17│ code" with line numbers aligned. */
export function numbered(source: SourceLines): string[] {
  const width = String(source.firstLine + source.lines.length - 1).length;
  return source.lines.map((line, i) => `${String(source.firstLine + i).padStart(width)}│ ${line}`);
}
