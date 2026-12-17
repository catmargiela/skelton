/**
 * Read-only access to the graph database written by the C++ indexer.
 * The schema is defined in indexer/src/schema.sql.h.
 */
import { DatabaseSync } from "node:sqlite";

import { SkeltonError } from "./errors.ts";

/** Must match kSchemaVersion in indexer/src/database.h. */
export const SCHEMA_VERSION = 1;

function readSchemaVersion(db: DatabaseSync): number {
  try {
    return Number(db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()?.["value"]);
  } catch (error) {
    throw new SkeltonError(`Index illisible (${(error as Error).message}) : relance « skelton index ».`);
  }
}

export function openGraph(dbPath: string): DatabaseSync {
  let db: DatabaseSync;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
  } catch (error) {
    throw new SkeltonError(`Impossible d'ouvrir l'index ${dbPath} : ${(error as Error).message}`);
  }
  // Never leave the file open on failure: Windows would keep it locked.
  try {
    const version = readSchemaVersion(db);
    if (version !== SCHEMA_VERSION) {
      throw new SkeltonError(
        `Index au format ${version || "inconnu"}, attendu ${SCHEMA_VERSION} : relance « skelton index ».`,
      );
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

/** All meta key/value pairs (project_root, indexed_at, indexer_version, exclude_tests…). */
export function readMeta(db: DatabaseSync): Map<string, string> {
  const rows = db.prepare("SELECT key, value FROM meta").all();
  return new Map(rows.map((row) => [String(row["key"]), String(row["value"])]));
}

/** Runs a `SELECT label, COUNT(*)` query and returns { label: count }. */
export function countBy(db: DatabaseSync, sql: string): Record<string, number> {
  const result: Record<string, number> = {};
  for (const row of db.prepare(sql).all()) {
    result[String(row["label"])] = Number(row["count"]);
  }
  return result;
}
