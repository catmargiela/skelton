/**
 * Read-only access to the graph database written by the C++ indexer.
 * The schema is defined in indexer/src/schema.sql.h.
 */
import { DatabaseSync } from "node:sqlite";

import { SkeltonError } from "./errors.ts";

/** Must match kSchemaVersion in indexer/src/database.h. */
export const SCHEMA_VERSION = 1;

export function openGraph(dbPath: string): DatabaseSync {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const row = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get();
  const version = Number(row?.["value"]);
  if (version !== SCHEMA_VERSION) {
    db.close();
    throw new SkeltonError(
      `Index au format ${version || "inconnu"}, attendu ${SCHEMA_VERSION} : relance « skelton index ».`,
    );
  }
  return db;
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
