import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { DATA_DIR_NAME } from "./paths.ts";

export type GitignoreResult = "added" | "present" | "no-git";

const IGNORE_LINE = `${DATA_DIR_NAME}/`;
const ACCEPTED = new Set([DATA_DIR_NAME, IGNORE_LINE, `/${DATA_DIR_NAME}`, `/${IGNORE_LINE}`]);

/**
 * `.skelton/.gitignore` containing "*": Git then ignores the folder wherever the repository
 * root is (monorepo sub-folder included), whatever the project's own .gitignore says.
 */
function ignoreDataDirItself(root: string): void {
  const dataDir = path.join(root, DATA_DIR_NAME);
  const selfIgnore = path.join(dataDir, ".gitignore");
  if (existsSync(dataDir) && !existsSync(selfIgnore)) writeFileSync(selfIgnore, "*\n");
}

/** Appends the line, keeping the file's own line endings (CRLF on many Windows projects). */
function appendLine(gitignorePath: string, content: string): void {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const separator = content.length === 0 || content.endsWith("\n") ? "" : eol;
  writeFileSync(gitignorePath, `${content}${separator}${IGNORE_LINE}${eol}`);
}

/**
 * Makes sure .skelton/ is never committed: always through `.skelton/.gitignore`, and also
 * visibly in the project's .gitignore when the project has one (or is a Git repository root).
 */
export function ensureGitignored(root: string): GitignoreResult {
  ignoreDataDirItself(root);
  const gitignorePath = path.join(root, ".gitignore");
  if (!existsSync(gitignorePath)) {
    if (!existsSync(path.join(root, ".git"))) return "no-git";
    writeFileSync(gitignorePath, `${IGNORE_LINE}\n`);
    return "added";
  }
  const content = readFileSync(gitignorePath, "utf8");
  const lines = content.replace(/^﻿/, "").split(/\r?\n/);
  if (lines.some((line) => ACCEPTED.has(line.trim()))) return "present";
  appendLine(gitignorePath, content);
  return "added";
}
