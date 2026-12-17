import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { DATA_DIR_NAME } from "./paths.ts";

export type GitignoreResult = "added" | "present" | "no-git";

const IGNORE_LINE = `${DATA_DIR_NAME}/`;

/**
 * Makes sure the project's .gitignore excludes .skelton/ so the index is never committed.
 * Leaves projects that use neither Git nor a .gitignore untouched.
 */
export function ensureGitignored(root: string): GitignoreResult {
  const gitignorePath = path.join(root, ".gitignore");
  if (!existsSync(gitignorePath)) {
    if (!existsSync(path.join(root, ".git"))) return "no-git";
    writeFileSync(gitignorePath, `${IGNORE_LINE}\n`);
    return "added";
  }
  const content = readFileSync(gitignorePath, "utf8");
  const accepted = new Set([DATA_DIR_NAME, IGNORE_LINE, `/${DATA_DIR_NAME}`, `/${IGNORE_LINE}`]);
  if (content.split(/\r?\n/).some((line) => accepted.has(line.trim()))) return "present";
  const separator = content.length === 0 || content.endsWith("\n") ? "" : "\n";
  writeFileSync(gitignorePath, `${content}${separator}${IGNORE_LINE}\n`);
  return "added";
}
