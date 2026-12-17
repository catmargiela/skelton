/**
 * What the web app asks for, read from the graph database: project summary, the map of
 * files and their imports, one element in detail, and search.
 */
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { countBy, readMeta } from "../core/graph-db.ts";
import { childrenOf, heritageOf, nodeById, nodesByIds, searchNodes } from "../mcp/graph-queries.ts";
import type { LinkedNode, MapLink, NodeDetail, NodeInfo, ProjectMap, ProjectSummary } from "../shared/api-types.ts";


export function projectSummary(db: DatabaseSync, root: string): ProjectSummary {
  const meta = readMeta(db);
  const indexedAt = Number(meta.get("indexed_at") ?? 0);
  return {
    name: path.basename(root),
    root,
    indexedAt: indexedAt > 0 ? new Date(indexedAt * 1000).toISOString() : null,
    files: Number(db.prepare("SELECT COUNT(*) AS n FROM files").get()?.["n"] ?? 0),
    symbols: countBy(db, "SELECT kind AS label, COUNT(*) AS count FROM nodes WHERE kind <> 'file' GROUP BY kind"),
    links: countBy(db, "SELECT kind AS label, COUNT(*) AS count FROM edges WHERE kind <> 'contains' GROUP BY kind"),
    confidence: countBy(db, "SELECT confidence AS label, COUNT(*) AS count FROM edges WHERE kind <> 'contains' GROUP BY confidence"),
  };
}




/** Files and the imports between them. Symbol-level links are shown on demand (detail panel). */
export function projectMap(db: DatabaseSync): ProjectMap {
  const files = db
    .prepare(
      `SELECT n.id, f.path, f.line_count, f.language,
              (SELECT COUNT(*) FROM nodes c WHERE c.file_id = f.id AND c.kind <> 'file') AS symbols
       FROM files f JOIN nodes n ON n.file_id = f.id AND n.kind = 'file'
       ORDER BY f.path`,
    )
    .all()
    .map((r) => ({
      id: Number(r["id"]),
      path: String(r["path"]),
      lines: Number(r["line_count"]),
      symbols: Number(r["symbols"]),
      language: String(r["language"]),
    }));
  const links = db
    .prepare("SELECT source_id, target_id, confidence FROM edges WHERE kind = 'imports' ORDER BY id")
    .all()
    .map((r): MapLink => {
      const link: MapLink = { s: Number(r["source_id"]), t: Number(r["target_id"]) };
      if (r["confidence"] === "INFERRED") link.i = 1;
      return link;
    });
  return { files, links };
}



/** Shown in the panel; a hub used by thousands of elements is cut. */
const MAX_LINKED = 200;

function linked(db: DatabaseSync, id: number, direction: "incoming" | "outgoing"): LinkedNode[] {
  const [near, far] = direction === "incoming" ? ["target_id", "source_id"] : ["source_id", "target_id"];
  const rows = db
    .prepare(
      `SELECT ${far} AS other, kind, confidence FROM edges
       WHERE ${near} = ? AND kind NOT IN ('contains') ORDER BY kind, ${far} LIMIT ${MAX_LINKED}`,
    )
    .all(id);
  const byId = nodesByIds(db, rows.map((r) => Number(r["other"])));
  return rows.flatMap((r) => {
    const node = byId.get(Number(r["other"]));
    return node ? [{ node, kind: String(r["kind"]), inferred: r["confidence"] === "INFERRED" }] : [];
  });
}

function countLinks(db: DatabaseSync, id: number, direction: "incoming" | "outgoing"): number {
  const near = direction === "incoming" ? "target_id" : "source_id";
  const row = db.prepare(`SELECT COUNT(*) AS n FROM edges WHERE ${near} = ? AND kind <> 'contains'`).get(id);
  return Number(row?.["n"] ?? 0);
}

export function nodeDetail(db: DatabaseSync, id: number): NodeDetail | null {
  const node = nodeById(db, id);
  if (!node) return null;
  return {
    node,
    parent: node.parentId === null ? null : nodeById(db, node.parentId),
    children: childrenOf(db, id),
    heritage: heritageOf(db, id),
    incoming: linked(db, id, "incoming"),
    outgoing: linked(db, id, "outgoing"),
    incomingTotal: countLinks(db, id, "incoming"),
    outgoingTotal: countLinks(db, id, "outgoing"),
  };
}

export function search(db: DatabaseSync, text: string, limit: number): NodeInfo[] {
  return searchNodes(db, text, null, limit).nodes;
}

/**
 * An element from a stable reference (file path, and qualified name for a symbol): node ids
 * change when a file is analysed again, so the page address uses this instead.
 */
export function findElement(db: DatabaseSync, filePath: string, qualifiedName: string | null): NodeInfo | null {
  const row = qualifiedName
    ? db
        .prepare(
          `SELECT n.id FROM nodes n JOIN files f ON f.id = n.file_id
           WHERE f.path = ? AND n.qualified_name = ? AND n.kind <> 'file' ORDER BY n.start_line LIMIT 1`,
        )
        .get(filePath, qualifiedName)
    : db.prepare("SELECT n.id FROM nodes n JOIN files f ON f.id = n.file_id WHERE f.path = ? AND n.kind = 'file'").get(filePath);
  return row ? nodeById(db, Number(row["id"])) : null;
}
