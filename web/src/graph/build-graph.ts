/** Turns the server's map into a graphology graph with first positions, sizes and colours. */
import Graph from "graphology";

import type { MapFile, ProjectMap } from "../../../src/shared/api-types.ts";
import { chooseDepth, type Folder, folderLegend, folderOf, OTHER_COLOR } from "./folders.ts";

export interface FileAttributes {
  x: number;
  y: number;
  size: number;
  color: string;
  label: string;
  path: string;
  folder: string;
  lines: number;
  symbols: number;
  [key: string]: unknown;
}

export interface LinkAttributes {
  inferred: boolean;
  size: number;
  color: string;
  [key: string]: unknown;
}

export interface ProjectGraph {
  graph: Graph<FileAttributes, LinkAttributes>;
  folders: Folder[];
  depth: number;
  idByPath: Map<string, string>;
  /** Built from a previous map of the same project: positions were kept. */
  carried: boolean;
  /** Files without a previous position (0 on a first build counts every file as placed). */
  added: number;
}

function fileName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** Bigger dot for a file that declares more; log scale so one huge file doesn't dwarf the rest. */
function fileSize(file: MapFile): number {
  return 2.5 + Math.log2(1 + file.symbols) * 1.3;
}

/** Deterministic pseudo-random numbers: the same project gives the same first picture. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** Where each file of the previous map ended up, by path (ids change when a file changes). */
function previousPositions(previous: ProjectGraph | undefined): Map<string, { x: number; y: number }> {
  const positions = new Map<string, { x: number; y: number }>();
  previous?.graph.forEachNode((_key, a) => positions.set(a.path, { x: a.x, y: a.y }));
  return positions;
}

export function buildGraph(map: ProjectMap, previous?: ProjectGraph): ProjectGraph {
  const kept = previousPositions(previous);
  let added = 0;
  const depth = chooseDepth(map.files.map((f) => f.path));
  const folders = folderLegend(map.files.map((f) => f.path), depth);
  const colorOf = new Map(folders.map((f) => [f.name, f.color]));
  const random = seeded(map.files.length);
  // Each folder starts as a cloud around its own point on a circle; the layout then pulls linked files together.
  const centres = new Map(
    folders.map((f, i) => {
      const angle = (2 * Math.PI * i) / folders.length;
      const radius = Math.sqrt(map.files.length) * 6;
      return [f.name, { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius, spread: Math.sqrt(f.files) * 4 }];
    }),
  );
  const graph = new Graph<FileAttributes, LinkAttributes>({ type: "directed", multi: false });
  const idByPath = new Map<string, string>();
  for (const file of map.files) {
    const folder = folderOf(file.path, depth);
    const centre = centres.get(folder) ?? { x: 0, y: 0, spread: 10 };
    const key = String(file.id);
    idByPath.set(file.path, key);
    const place = kept.get(file.path);
    if (previous && !place) added += 1;
    graph.addNode(key, {
      x: place?.x ?? centre.x + (random() - 0.5) * centre.spread,
      y: place?.y ?? centre.y + (random() - 0.5) * centre.spread,
      size: fileSize(file),
      color: colorOf.get(folder) ?? OTHER_COLOR,
      label: fileName(file.path),
      path: file.path,
      folder,
      lines: file.lines,
      symbols: file.symbols,
    });
  }
  for (const link of map.links) {
    const s = String(link.s);
    const t = String(link.t);
    if (s === t || !graph.hasNode(s) || !graph.hasNode(t) || graph.hasEdge(s, t)) continue;
    graph.addEdge(s, t, { inferred: link.i === 1, size: 0.6, color: "" });
  }
  return { graph, folders, depth, idByPath, carried: previous !== undefined, added };
}
