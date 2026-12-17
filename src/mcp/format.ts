/**
 * Compact one-line descriptions of graph nodes, shared by the tools.
 */
import type { NodeInfo } from "./graph-queries.ts";
import { frenchKind } from "./kinds.ts";

export function location(node: Pick<NodeInfo, "path" | "startLine" | "endLine">): string {
  return node.startLine === node.endLine
    ? `${node.path}:${node.startLine}`
    : `${node.path}:${node.startLine}-${node.endLine}`;
}

function exportTag(node: NodeInfo): string {
  return node.exported === 2 ? " · export default" : node.exported === 1 ? " · export" : "";
}

/** "[fonction] add(a: number, b: number): number — src/lib/math.ts:2-4 · export" */
export function nodeLine(node: NodeInfo): string {
  if (node.kind === "file") return `[fichier] ${node.path} (${node.endLine} lignes)`;
  const label = node.signature || node.qualifiedName;
  const qualified = node.qualifiedName !== node.name && !label.includes(node.qualifiedName)
    ? ` (${node.qualifiedName})`
    : "";
  return `[${frenchKind(node.kind)}] ${label}${qualified} — ${location(node)}${exportTag(node)}`;
}
