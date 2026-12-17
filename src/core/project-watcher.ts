/**
 * Watches a project folder and re-runs the (incremental) analysis after changes.
 * Saves often come in bursts (formatter, several files, git checkout): changes are gathered
 * for a short moment, and one analysis at a time runs; changes during it start one more after.
 */
import { type FSWatcher, watch } from "node:fs";

import { type IndexSummary, runIndexer } from "./indexer.ts";

/** Folders whose changes never matter: skelton's own files, git, installed packages. */
const IGNORED = new Set([".skelton", ".git", "node_modules"]);
/** What the analysis reads (same list as the indexer), plus the files that decide what it skips
 * and how imports are resolved. A tsconfig.json "extends" target with another name is missed. */
const SOURCE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|py|go|rs|java|cs|kt|kts|php|rb)$/i;
const RULES = new Set([".gitignore", ".skeltonignore", "tsconfig.json", "jsconfig.json", "package.json", "go.mod", "Cargo.toml"]);
const QUIET_MS = 300;
/** Changes that never stop (a log, a build in watch mode) still get analysed this often. */
const MAX_WAIT_MS = 2000;
/** An answer waits at most this long for an analysis; then it uses the map as it is. */
const IDLE_LIMIT_MS = 5000;

export interface WatchEvents {
  /** An analysis starts (changes were seen). */
  onAnalysing?: () => void;
  /** An analysis finished; `changed` is false when no indexed file actually changed. */
  onAnalysed?: (summary: IndexSummary, changed: boolean) => void;
  onError?: (message: string) => void;
}

export interface ProjectWatcher {
  /** Resolves once no change is waiting and no analysis runs: answers are then up to date. */
  idle: () => Promise<void>;
  close: () => void;
}

/** True when a change at this path (relative, any separator) can matter to the analysis. */
export function isWatchedPath(relPath: string): boolean {
  const parts = relPath.split(/[\\/]/);
  if (parts.some((part) => IGNORED.has(part))) return false;
  const name = parts.at(-1) ?? "";
  // A folder renamed or deleted gives its own name: kept, since files inside it changed.
  return SOURCE.test(name) || RULES.has(name) || !name.includes(".");
}

export function watchProject(root: string, events: WatchEvents = {}, quietMs = QUIET_MS): ProjectWatcher {
  let timer: NodeJS.Timeout | null = null;
  let firstChange = 0; // when the changes now waiting began
  let running: Promise<void> | null = null;
  let again = false;
  let closed = false;

  const analyse = async (): Promise<void> => {
    events.onAnalysing?.();
    try {
      const summary = await runIndexer(root);
      events.onAnalysed?.(summary, summary.filesIndexed + summary.filesRemoved > 0);
    } catch (error) {
      events.onError?.(`analyse impossible : ${(error as Error).message}`);
    }
  };
  const start = (): void => {
    timer = null;
    firstChange = 0;
    if (closed) return;
    if (running) {
      again = true; // after the current one: it may have read the files before this change
      return;
    }
    running = analyse().finally(() => {
      running = null;
      if (again && !closed) {
        again = false;
        start();
      }
    });
  };
  const changed = (relPath: string | null): void => {
    if (closed || (relPath !== null && !isWatchedPath(relPath))) return;
    if (timer) clearTimeout(timer);
    const now = Date.now();
    if (firstChange === 0) firstChange = now;
    timer = setTimeout(start, Math.max(0, Math.min(quietMs, firstChange + MAX_WAIT_MS - now)));
  };

  let watcher: FSWatcher | null = null;
  try {
    watcher = watch(root, { recursive: true }, (_event, file) => changed(file === null ? null : String(file)));
    watcher.on("error", (error) => {
      events.onError?.(`suivi des fichiers arrêté : ${error.message}`);
      watcher?.close();
    });
  } catch (error) {
    // Linux can run out of folder watches on huge trees (fs.inotify.max_user_watches).
    events.onError?.(`suivi des fichiers impossible : ${(error as Error).message}`);
  }

  return {
    async idle() {
      const deadline = Date.now() + IDLE_LIMIT_MS;
      while ((timer || running) && Date.now() < deadline) {
        const wait = new Promise((resolve) => setTimeout(resolve, Math.min(quietMs, deadline - Date.now())));
        await (running ? Promise.race([running, wait]) : wait);
      }
    },
    close() {
      closed = true;
      if (timer) clearTimeout(timer);
      timer = null;
      watcher?.close();
    },
  };
}
