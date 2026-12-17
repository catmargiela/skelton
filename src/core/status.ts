/**
 * State of a project's index: what is in it, and what changed on disk since.
 */
import { existsSync, type Stats, statSync } from "node:fs";
import path from "node:path";

import { countBy, openGraph, readMeta } from "./graph-db.ts";
import { listProjectFiles } from "./indexer.ts";
import { projectPaths } from "./paths.ts";

/** The indexer skips bigger files; they must not show up as "new" forever. */
const MAX_FILE_BYTES = 1024 * 1024;

export interface PendingChanges {
  added: string[];
  modified: string[];
  deleted: string[];
}

export interface IndexedStatus {
  indexed: true;
  root: string;
  dbPath: string;
  dbSizeBytes: number;
  indexedAt: Date | null; // null if the index does not record it
  indexerVersion: string;
  files: number;
  filesWithErrors: number;
  languages: Record<string, number>;
  nodesByKind: Record<string, number>;
  edgesByKind: Record<string, number>;
  edgesByConfidence: Record<string, number>;
  changes: PendingChanges;
}

export type ProjectStatus = { indexed: false; root: string } | IndexedStatus;

interface FileRow {
  path: string;
  indexedAt: number;
}

/** File info, or null if it vanished (deleted meanwhile, broken link). */
function statOrNull(absolute: string): Stats | null {
  try {
    return statSync(absolute);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function findChanges(root: string, files: FileRow[], excludeTests: boolean): Promise<PendingChanges> {
  const changes: PendingChanges = { added: [], modified: [], deleted: [] };
  const known = new Set<string>();
  for (const file of files) {
    known.add(file.path);
    const stats = statOrNull(path.join(root, file.path));
    if (stats === null) {
      changes.deleted.push(file.path);
    } else if (stats.mtimeMs > (file.indexedAt + 1) * 1000) {
      changes.modified.push(file.path);
    }
  }
  for (const relPath of await listProjectFiles(root, excludeTests)) {
    if (known.has(relPath)) continue;
    const stats = statOrNull(path.join(root, relPath));
    if (stats !== null && stats.size <= MAX_FILE_BYTES) changes.added.push(relPath);
  }
  return changes;
}

/** The first files with syntax errors (they are indexed anyway), to name them to the user. */
export function filesWithSyntaxErrors(dbPath: string, limit = 5): string[] {
  const db = openGraph(dbPath);
  try {
    return db
      .prepare("SELECT path FROM files WHERE has_errors = 1 ORDER BY path LIMIT ?")
      .all(limit)
      .map((row) => String(row["path"]));
  } finally {
    db.close();
  }
}

export async function getStatus(rootArg: string): Promise<ProjectStatus> {
  const { root, dbPath } = projectPaths(rootArg);
  if (!existsSync(dbPath)) return { indexed: false, root };

  const db = openGraph(dbPath);
  try {
    const meta = readMeta(db);
    const files = db
      .prepare("SELECT path, indexed_at FROM files")
      .all()
      .map((row) => ({ path: String(row["path"]), indexedAt: Number(row["indexed_at"]) }));
    const errorRow = db.prepare("SELECT COUNT(*) AS count FROM files WHERE has_errors = 1").get();
    return {
      indexed: true,
      root,
      dbPath,
      dbSizeBytes: statSync(dbPath).size,
      indexedAt: meta.has("indexed_at") ? new Date(Number(meta.get("indexed_at")) * 1000) : null,
      indexerVersion: meta.get("indexer_version") ?? "?",
      files: files.length,
      filesWithErrors: Number(errorRow?.["count"] ?? 0),
      languages: countBy(db, "SELECT language AS label, COUNT(*) AS count FROM files GROUP BY language"),
      nodesByKind: countBy(
        db,
        "SELECT kind AS label, COUNT(*) AS count FROM nodes WHERE kind <> 'file' GROUP BY kind",
      ),
      edgesByKind: countBy(db, "SELECT kind AS label, COUNT(*) AS count FROM edges GROUP BY kind"),
      edgesByConfidence: countBy(
        db,
        "SELECT confidence AS label, COUNT(*) AS count FROM edges WHERE kind <> 'contains' GROUP BY confidence",
      ),
      changes: await findChanges(root, files, meta.get("exclude_tests") === "1"),
    };
  } finally {
    db.close();
  }
}
