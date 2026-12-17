/**
 * Queries about whole files: find a file from a partial path, its imports and importers.
 */
import type { DatabaseSync } from "node:sqlite";

export interface FileInfo {
  fileId: number;
  nodeId: number; // the "file" node
  path: string;
  language: string;
  lineCount: number;
  hasErrors: boolean;
  indexedAt: number; // unix seconds
}

const FILE_SELECT = `SELECT f.id AS file_id, n.id AS node_id, f.path, f.language, f.line_count, f.has_errors,
  f.indexed_at FROM files f JOIN nodes n ON n.file_id = f.id AND n.kind = 'file'`;

function toFile(row: Record<string, unknown>): FileInfo {
  return {
    fileId: Number(row["file_id"]),
    nodeId: Number(row["node_id"]),
    path: String(row["path"]),
    language: String(row["language"]),
    lineCount: Number(row["line_count"]),
    hasErrors: Number(row["has_errors"]) === 1,
    indexedAt: Number(row["indexed_at"]),
  };
}

/** Exact relative path first; otherwise every file whose path ends with the given one. */
export function findFiles(db: DatabaseSync, input: string): FileInfo[] {
  const wanted = input.trim().replaceAll("\\", "/").replace(/^\.\//, "");
  const exact = db.prepare(`${FILE_SELECT} WHERE f.path = ?`).all(wanted);
  if (exact.length > 0) return exact.map(toFile);
  return db
    .prepare(`${FILE_SELECT} WHERE lower(f.path) LIKE '%' || lower(?) ORDER BY length(f.path) LIMIT 10`)
    .all(wanted.startsWith("/") ? wanted : `/${wanted}`)
    .map(toFile)
    .concat(
      // a bare file name at the project root has no leading "/"
      db.prepare(`${FILE_SELECT} WHERE lower(f.path) = lower(?)`).all(wanted).map(toFile),
    );
}

export interface FileImports {
  internal: string[]; // project files this one imports
  external: string[]; // package specifiers (react, lodash…)
}

export function importsOf(db: DatabaseSync, file: FileInfo): FileImports {
  const internal = db
    .prepare(
      `SELECT DISTINCT tf.path FROM edges e JOIN nodes t ON t.id = e.target_id JOIN files tf ON tf.id = t.file_id
       WHERE e.source_id = ? AND e.kind = 'imports' ORDER BY tf.path`,
    )
    .all(file.nodeId)
    .map((r) => String(r["path"]));
  const external = db
    .prepare(
      `SELECT DISTINCT specifier FROM file_imports
       WHERE file_id = ? AND specifier NOT LIKE '.%' AND specifier NOT LIKE '@/%' AND specifier NOT LIKE '~/%'
       ORDER BY specifier`,
    )
    .all(file.fileId)
    .map((r) => String(r["specifier"]));
  return { internal, external };
}

export function importersOf(db: DatabaseSync, file: FileInfo): string[] {
  return db
    .prepare(
      `SELECT DISTINCT sf.path FROM edges e JOIN nodes s ON s.id = e.source_id JOIN files sf ON sf.id = s.file_id
       WHERE e.target_id = ? AND e.kind = 'imports' ORDER BY sf.path`,
    )
    .all(file.nodeId)
    .map((r) => String(r["path"]));
}
