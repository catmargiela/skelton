import { existsSync } from "node:fs";
import path from "node:path";

import { SkeltonError } from "./errors.ts";

/** Folder created in each indexed project. */
export const DATA_DIR_NAME = ".skelton";
export const DB_FILE_NAME = "graph.db";

export interface ProjectPaths {
  root: string;
  dataDir: string;
  dbPath: string;
}

export function projectPaths(root: string): ProjectPaths {
  const absoluteRoot = path.resolve(root);
  const dataDir = path.join(absoluteRoot, DATA_DIR_NAME);
  return { root: absoluteRoot, dataDir, dbPath: path.join(dataDir, DB_FILE_NAME) };
}

// src/core/ (or dist/core/ once built) -> package root.
const PACKAGE_ROOT = path.resolve(import.meta.dirname, "..", "..");

/** Location of the compiled C++ indexer. SKELTON_INDEXER overrides it (tests, custom builds). */
export function indexerBinaryPath(): string {
  const override = process.env["SKELTON_INDEXER"];
  if (override) {
    if (!existsSync(override)) {
      throw new SkeltonError(`SKELTON_INDEXER pointe vers un fichier introuvable : ${override}`);
    }
    return override;
  }
  const exe = process.platform === "win32" ? "skelton-indexer.exe" : "skelton-indexer";
  const built = path.join(PACKAGE_ROOT, "indexer", "build", "bin", exe);
  if (existsSync(built)) return built;
  throw new SkeltonError(
    "L'indexeur C++ n'est pas encore compilé. Lance d'abord : npm run build:indexer",
  );
}
