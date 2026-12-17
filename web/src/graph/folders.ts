/**
 * Files are coloured by folder. The level is chosen per project: "src/…" alone says nothing,
 * so we go down until the project splits into a handful of folders.
 */
export const FOLDER_COLORS = [
  "#4c9be8", "#e07b39", "#3fae7a", "#c566c9", "#d4b03a",
  "#4fb8b8", "#e05d6f", "#8c7ae6", "#93a83a", "#b08968",
];
export const OTHER_COLOR = "#8a9a9e";
export const ROOT_FOLDER = "(racine)";

export function folderOf(path: string, depth: number): string {
  const parts = path.split("/").slice(0, -1);
  return parts.length === 0 ? ROOT_FOLDER : parts.slice(0, depth).join("/");
}

/**
 * Smallest depth (1 to 3) where the project splits into at least 4 folders, none holding
 * more than half the files ("packages/" alone would colour everything the same).
 */
export function chooseDepth(paths: readonly string[]): number {
  let best = { depth: 3, share: Infinity };
  for (let depth = 1; depth <= 3; depth++) {
    const counts = new Map<string, number>();
    for (const p of paths) counts.set(folderOf(p, depth), (counts.get(folderOf(p, depth)) ?? 0) + 1);
    const share = Math.max(0, ...counts.values()) / Math.max(1, paths.length);
    if (counts.size >= 4 && share <= 0.5) return depth;
    if (counts.size >= 4 && share < best.share) best = { depth, share };
  }
  return best.depth;
}

export interface Folder {
  name: string;
  files: number;
  color: string;
}

/** Folders by size; the 10 biggest get a colour, the rest share grey. */
export function folderLegend(paths: readonly string[], depth: number): Folder[] {
  const counts = new Map<string, number>();
  for (const p of paths) counts.set(folderOf(p, depth), (counts.get(folderOf(p, depth)) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name, files], i) => ({ name, files, color: FOLDER_COLORS[i] ?? OTHER_COLOR }));
}
