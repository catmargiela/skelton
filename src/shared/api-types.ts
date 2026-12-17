/**
 * Shapes exchanged between the local server and the web app (and used by the MCP tools).
 * No imports: the browser code type-checks this file too.
 */

/** One element of the graph: a file or a symbol declared in it. */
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

export interface ProjectSummary {
  name: string;
  root: string;
  indexedAt: string | null; // ISO date
  files: number;
  symbols: Record<string, number>; // by kind
  links: Record<string, number>; // by kind
  confidence: Record<string, number>;
}

/** One file on the map. Short keys: the map of a big project is sent in one piece. */
export interface MapFile {
  id: number;      // its node id
  path: string;
  lines: number;
  symbols: number;
  language: string;
}

/** A file importing another; i = inferred (an alias or a guess), otherwise read in the code. */
export interface MapLink {
  s: number;
  t: number;
  i?: 1;
}

export interface ProjectMap {
  files: MapFile[];
  links: MapLink[];
}

export interface LinkedNode {
  node: NodeInfo;
  kind: string;        // edge kind
  inferred: boolean;
}

export interface NodeDetail {
  node: NodeInfo;
  parent: NodeInfo | null;
  children: NodeInfo[];
  heritage: { kind: string; node: NodeInfo }[];
  incoming: LinkedNode[]; // who uses / imports it (the first ones if there are many)
  outgoing: LinkedNode[]; // what it uses / imports
  incomingTotal: number;  // all of them, even when the lists are cut
  outgoingTotal: number;
}

/** A project in the list of the web app. */
export interface ProjectEntry {
  id: string;
  name: string;
  root: string;
  lastSeen: string;
  state: "ok" | "missing" | "not-indexed";
  isDefault: boolean; // the one `skelton ui` was started with
}
