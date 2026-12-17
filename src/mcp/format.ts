/**
 * Compact one-line descriptions of graph nodes, shared by the tools.
 */
import type { NodeInfo } from "./graph-queries.ts";
import { frenchKind } from "./kinds.ts";

/** Longer signatures are cut: definition(…) shows the code when the full one matters. */
const MAX_SIGNATURE_CHARS = 140;

export function location(node: Pick<NodeInfo, "path" | "startLine" | "endLine">): string {
  return `${node.path}:${lines(node)}`;
}

function lines(node: Pick<NodeInfo, "startLine" | "endLine">): string {
  return node.startLine === node.endLine ? `${node.startLine}` : `${node.startLine}-${node.endLine}`;
}

function exportTag(node: NodeInfo): string {
  return node.exported === 2 ? " · export default" : node.exported === 1 ? " · export" : "";
}

function shortSignature(node: NodeInfo): string {
  const signature = node.signature || node.name;
  return signature.length > MAX_SIGNATURE_CHARS ? `${signature.slice(0, MAX_SIGNATURE_CHARS - 1)}…` : signature;
}

export interface LineOptions {
  /** The file is already known from the context (file outline, class members): print lines only. */
  inFile?: boolean;
}

/**
 * "[fonction] add(a: number, b: number): number — src/lib/math.ts:2-4 · export"
 * or, with inFile: "[methode] find(id: string): User | undefined — l.17-20"
 */
export function nodeLine(node: NodeInfo, options: LineOptions = {}): string {
  if (node.kind === "file") return `[fichier] ${node.path} (${node.endLine} lignes)`;
  const signature = shortSignature(node);
  const owner = node.qualifiedName.includes(".") ? node.qualifiedName.slice(0, node.qualifiedName.lastIndexOf(".")) : "";
  const ownerTag = owner && !options.inFile ? ` (dans ${owner})` : "";
  const where = options.inFile ? `l.${lines(node)}` : location(node);
  return `[${frenchKind(node.kind)}] ${signature}${ownerTag} — ${where}${exportTag(node)}`;
}

/** Shortest useful label: "[fonction] UserService.total — src/services/user-service.ts:22-25". */
export function shortLine(node: NodeInfo): string {
  if (node.kind === "file") return `[fichier] ${node.path}`;
  return `[${frenchKind(node.kind)}] ${node.qualifiedName} — ${location(node)}`;
}

/** Name only, for compact lists: "UserService.total", or the path of a file. */
export function shortName(node: NodeInfo): string {
  return node.kind === "file" ? node.path : node.qualifiedName;
}

const EDGE_VERBS: Record<string, string> = {
  calls: "appelle",
  instantiates: "crée",
  renders: "affiche",
  extends: "hérite de",
  implements: "implémente",
  imports: "importe",
};

export function edgeVerb(kind: string): string {
  return EDGE_VERBS[kind] ?? kind;
}

export function confidenceLabel(confidence: string): string {
  return confidence === "INFERRED" ? "DÉDUIT" : "EXTRAIT";
}
