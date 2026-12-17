import { existsSync } from "node:fs";
import path from "node:path";

import { DATA_DIR_NAME, DB_FILE_NAME } from "../core/paths.ts";

/**
 * Project folder for a server started somewhere inside it: the nearest folder (going up)
 * that has an index, else the nearest Git repository root, else the start folder itself.
 */
export function findProjectRoot(start: string): string {
  const absolute = path.resolve(start);
  let gitRoot: string | null = null;
  for (let dir = absolute; ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, DATA_DIR_NAME, DB_FILE_NAME))) return dir;
    if (gitRoot === null && existsSync(path.join(dir, ".git"))) gitRoot = dir;
    if (path.dirname(dir) === dir) break;
  }
  return gitRoot ?? absolute;
}
