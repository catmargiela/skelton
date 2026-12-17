/**
 * Walks the graph from one node: who uses it (backward) or what it uses (forward),
 * level by level, remembering how each node was reached and the weakest link on the way.
 */
import type { DatabaseSync } from "node:sqlite";

export type Direction = "backward" | "forward";
export type Confidence = "EXTRACTED" | "INFERRED";

/** "A uses B" links: a change in B can break A. */
export const USE_KINDS = ["calls", "instantiates", "renders"] as const;
/** Everything that makes a node depend on another (inheritance and imports included). */
export const DEPENDENCY_KINDS = [...USE_KINDS, "extends", "implements", "imports"] as const;

export interface Reached {
  id: number;
  depth: number;
  via: number;            // node it was reached from (the start node for depth 1)
  edgeKind: string;       // kind of the last link
  confidence: Confidence; // weakest link on the path from the start
}

export interface Traversal {
  reached: Reached[];   // in BFS order, start node excluded
  truncated: boolean;   // stopped at maxNodes
}

interface EdgeRow {
  from: number;
  to: number;
  kind: string;
  confidence: Confidence;
}

/** Links leaving (forward) or arriving at (backward) a set of nodes, in one query per level. */
function edgesAround(db: DatabaseSync, ids: number[], direction: Direction, kinds: readonly string[]): EdgeRow[] {
  const [near, far] = direction === "forward" ? ["source_id", "target_id"] : ["target_id", "source_id"];
  const rows: EdgeRow[] = [];
  const kindList = kinds.map((k) => `'${k}'`).join(", "); // fixed internal list, never user input
  // SQLite limits bound parameters per statement: query in chunks.
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const sql = `SELECT ${near} AS near, ${far} AS far, kind, confidence FROM edges
                 WHERE ${near} IN (${chunk.map(() => "?").join(",")}) AND kind IN (${kindList})
                 ORDER BY ${near}, kind, ${far}`;
    for (const r of db.prepare(sql).all(...chunk)) {
      rows.push({ from: Number(r["near"]), to: Number(r["far"]), kind: String(r["kind"]), confidence: r["confidence"] as Confidence });
    }
  }
  return rows;
}

export function weakest(a: Confidence, b: Confidence): Confidence {
  return a === "INFERRED" || b === "INFERRED" ? "INFERRED" : "EXTRACTED";
}

export function traverse(
  db: DatabaseSync,
  start: number,
  direction: Direction,
  kinds: readonly string[],
  maxDepth: number,
  maxNodes = 5000,
): Traversal {
  const seen = new Map<number, Reached>();
  const pathConfidence = new Map<number, Confidence>([[start, "EXTRACTED"]]);
  let frontier = [start];
  for (let depth = 1; depth <= maxDepth && frontier.length > 0; depth++) {
    const next: number[] = [];
    for (const edge of edgesAround(db, frontier, direction, kinds)) {
      if (edge.to === start) continue;
      const confidence = weakest(pathConfidence.get(edge.from) ?? "EXTRACTED", edge.confidence);
      const known = seen.get(edge.to);
      if (known) {
        // Same level, surer link: keep the surer one (whatever the order the links came in).
        if (known.depth === depth && known.confidence === "INFERRED" && confidence === "EXTRACTED") {
          seen.set(edge.to, { ...known, via: edge.from, edgeKind: edge.kind, confidence });
          pathConfidence.set(edge.to, confidence);
        }
        continue;
      }
      if (seen.size >= maxNodes) return { reached: [...seen.values()], truncated: true };
      seen.set(edge.to, { id: edge.to, depth, via: edge.from, edgeKind: edge.kind, confidence });
      pathConfidence.set(edge.to, confidence);
      next.push(edge.to);
    }
    frontier = next;
  }
  return { reached: [...seen.values()], truncated: false };
}

export interface PathStep {
  id: number;
  edgeKind: string | null;      // link that leads to this node (null for the first)
  confidence: Confidence | null;
  reversed: boolean;            // the link goes from this node to the previous one
}

/**
 * Shortest chain of links from `from` to `to`. Follows links forward first ("A uses … uses B");
 * if there is none, any direction ("A and B both use C").
 */
export function shortestPath(
  db: DatabaseSync, from: number, to: number, kinds: readonly string[], maxDepth = 10,
): PathStep[] | null {
  return search(db, from, to, kinds, maxDepth, false) ?? search(db, from, to, kinds, maxDepth, true);
}

function search(
  db: DatabaseSync, from: number, to: number, kinds: readonly string[], maxDepth: number, undirected: boolean,
): PathStep[] | null {
  const parent = new Map<number, { prev: number; kind: string; confidence: Confidence; reversed: boolean }>();
  const visited = new Set([from]);
  let frontier = [from];
  for (let depth = 0; depth < maxDepth && frontier.length > 0 && visited.size < 50_000; depth++) {
    const steps = edgesAround(db, frontier, "forward", kinds).map((e) => ({ ...e, reversed: false }));
    if (undirected) steps.push(...edgesAround(db, frontier, "backward", kinds).map((e) => ({ ...e, reversed: true })));
    const next: number[] = [];
    for (const step of steps) {
      if (visited.has(step.to)) continue;
      visited.add(step.to);
      parent.set(step.to, { prev: step.from, kind: step.kind, confidence: step.confidence, reversed: step.reversed });
      if (step.to === to) return unwind(parent, from, to);
      next.push(step.to);
    }
    frontier = next;
  }
  return null;
}

function unwind(
  parent: Map<number, { prev: number; kind: string; confidence: Confidence; reversed: boolean }>,
  from: number,
  to: number,
): PathStep[] {
  const steps: PathStep[] = [];
  for (let id = to; id !== from; ) {
    const p = parent.get(id);
    if (!p) break;
    steps.push({ id, edgeKind: p.kind, confidence: p.confidence, reversed: p.reversed });
    id = p.prev;
  }
  steps.push({ id: from, edgeKind: null, confidence: null, reversed: false });
  return steps.reverse();
}
