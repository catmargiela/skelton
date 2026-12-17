/**
 * Read queries on the graph used by the MCP tools. Every function takes an open database
 * and returns plain objects; nothing here formats text.
 */
import type { DatabaseSync, SQLOutputValue } from "node:sqlite";

export interface NodeInfo {
  id: number;
  kind: string;
  name: string;
  qualifiedName: string;
  signature: string;
  doc: string;
  path: string;
  startLine: number;
  endLine: number;
  exported: number; // 0 no, 1 named, 2 default
  parentId: number | null;
  indexedAt: number; // when its file was indexed (unix seconds)
}

const NODE_COLUMNS = `n.id, n.kind, n.name, n.qualified_name, n.signature, n.doc, f.path,
  n.start_line, n.end_line, n.exported, n.parent_id, f.indexed_at`;
const NODE_FROM = "nodes n JOIN files f ON f.id = n.file_id";

function toNode(row: Record<string, SQLOutputValue>): NodeInfo {
  return {
    id: Number(row["id"]),
    kind: String(row["kind"]),
    name: String(row["name"]),
    qualifiedName: String(row["qualified_name"]),
    signature: String(row["signature"] ?? ""),
    doc: String(row["doc"] ?? ""),
    path: String(row["path"]),
    startLine: Number(row["start_line"]),
    endLine: Number(row["end_line"]),
    exported: Number(row["exported"]),
    parentId: row["parent_id"] === null ? null : Number(row["parent_id"]),
    indexedAt: Number(row["indexed_at"]),
  };
}

/** "getUserById" -> ["get", "user", "by", "id"]; same splitting as the indexer's search terms. */
export function searchWords(text: string, maxWords = 8): string[] {
  const spaced = text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2");
  return (spaced.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, maxWords);
}

/** FTS5 query where every word must match as a prefix. Words are quoted: no FTS syntax injection. */
function ftsQuery(words: string[]): string {
  return words.map((w) => `"${w.replaceAll('"', "")}"*`).join(" ");
}

export interface SearchResult {
  nodes: NodeInfo[];
  total: number;
}

/** Full-text search on names, qualified names, name words and doc comments. Exact names first. */
export function searchNodes(db: DatabaseSync, text: string, kind: string | null, limit: number): SearchResult {
  const words = searchWords(text);
  if (words.length === 0) return { nodes: [], total: 0 };
  // node:sqlite rejects named parameters a statement does not use: build each set exactly.
  const filter: Record<string, string> = kind ? { query: ftsQuery(words), kind } : { query: ftsQuery(words) };
  const where = `nodes_fts MATCH :query ${kind ? "AND n.kind = :kind" : ""}`;
  const totalRow = db
    .prepare(`SELECT COUNT(*) AS c FROM nodes_fts JOIN nodes n ON n.id = nodes_fts.rowid WHERE ${where}`)
    .get(filter);
  const rows = db
    .prepare(
      `SELECT ${NODE_COLUMNS} FROM nodes_fts
       JOIN nodes n ON n.id = nodes_fts.rowid JOIN files f ON f.id = n.file_id
       WHERE ${where}
       ORDER BY (n.name = :exact) DESC,
                (lower(n.name) = :squashed) DESC,               -- "restore elements" = restoreElements
                n.kind IN ('variable', 'file'),                 -- declarations before constants and files
                (f.path LIKE '%test%' OR f.path LIKE '%spec%'), -- application code before its tests
                bm25(nodes_fts, 10.0, 4.0, 2.0, 1.0), n.exported DESC, f.path
       LIMIT :limit`,
    )
    .all({ ...filter, exact: text, squashed: text.toLowerCase().replace(/[\s_\-.]+/g, ""), limit });
  return { nodes: rows.map(toNode), total: Number(totalRow?.["c"] ?? 0) };
}

/**
 * Symbols named by a reference: "add", "UserService.find" (qualified) or "src/lib/math.ts:add".
 * Several symbols can share a name: all are returned, exported ones first.
 */
export function findSymbols(db: DatabaseSync, reference: string): NodeInfo[] {
  const ref = reference.trim();
  const colon = ref.lastIndexOf(":");
  if (colon > 0 && /[./\\]/.test(ref.slice(0, colon))) {
    const filePart = ref.slice(0, colon).replaceAll("\\", "/");
    const name = ref.slice(colon + 1);
    return db
      .prepare(
        `SELECT ${NODE_COLUMNS} FROM ${NODE_FROM}
         WHERE (n.name = :name OR n.qualified_name = :name) AND (f.path = :file OR f.path LIKE '%/' || :file)
         ORDER BY n.start_line`,
      )
      .all({ name, file: filePart })
      .map(toNode);
  }
  return db
    .prepare(
      `SELECT ${NODE_COLUMNS} FROM ${NODE_FROM}
       WHERE n.kind <> 'file' AND (n.qualified_name = :ref OR n.name = :ref)
       ORDER BY (n.qualified_name = :ref) DESC, n.exported DESC, f.path, n.start_line`,
    )
    .all({ ref })
    .map(toNode);
}

export function nodeById(db: DatabaseSync, id: number): NodeInfo | null {
  const row = db.prepare(`SELECT ${NODE_COLUMNS} FROM ${NODE_FROM} WHERE n.id = ?`).get(id);
  return row ? toNode(row) : null;
}

export function childrenOf(db: DatabaseSync, id: number): NodeInfo[] {
  return db
    .prepare(`SELECT ${NODE_COLUMNS} FROM ${NODE_FROM} WHERE n.parent_id = ? ORDER BY n.start_line`)
    .all(id)
    .map(toNode);
}

/** Edge kinds that mean "uses": a caller depends on its callee. */
export const USE_EDGE_KINDS = ["calls", "instantiates", "renders"] as const;
const USE_KINDS_SQL = USE_EDGE_KINDS.map((k) => `'${k}'`).join(", ");

export interface LinkCounts {
  callers: number;
  callees: number;
}

export function linkCounts(db: DatabaseSync, id: number): LinkCounts {
  const row = db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM edges WHERE target_id = :id AND kind IN (${USE_KINDS_SQL})) AS callers,
         (SELECT COUNT(*) FROM edges WHERE source_id = :id AND kind IN (${USE_KINDS_SQL})) AS callees`,
    )
    .get({ id });
  return { callers: Number(row?.["callers"] ?? 0), callees: Number(row?.["callees"] ?? 0) };
}

/** Types/classes a symbol extends or implements, with the edge kind. */
export function heritageOf(db: DatabaseSync, id: number): { kind: string; node: NodeInfo }[] {
  return db
    .prepare(
      `SELECT e.kind AS edge_kind, ${NODE_COLUMNS}
       FROM edges e JOIN nodes n ON n.id = e.target_id JOIN files f ON f.id = n.file_id
       WHERE e.source_id = ? AND e.kind IN ('extends', 'implements') ORDER BY e.kind, n.name`,
    )
    .all(id)
    .map((row) => ({ kind: String(row["edge_kind"]), node: toNode(row) }));
}

/** Several nodes at once, by id. */
export function nodesByIds(db: DatabaseSync, ids: readonly number[]): Map<number, NodeInfo> {
  const result = new Map<number, NodeInfo>();
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const rows = db
      .prepare(`SELECT ${NODE_COLUMNS} FROM ${NODE_FROM} WHERE n.id IN (${chunk.map(() => "?").join(",")})`)
      .all(...chunk);
    for (const row of rows) result.set(Number(row["id"]), toNode(row));
  }
  return result;
}
