/**
 * Watches a project folder and re-runs the (incremental) analysis after changes.
 * Saves often come in bursts (formatter, several files, git checkout): changes are gathered
 * for a short moment, and one analysis at a time runs; changes during it start one more after.
 */
import { type FSWatcher, watch } from "node:fs";

import { type IndexSummary, runIndexer } from "./indexer.ts";

/** Folders whose changes never matter: skelton's own files, git, installed packages. */
const IGNORED = new Set([".skelton", ".git", "node_modules"]);
const QUIET_MS = 300;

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
  return !relPath.split(/[\\/]/).some((part) => IGNORED.has(part));
}

export function watchProject(root: string, events: WatchEvents = {}, quietMs = QUIET_MS): ProjectWatcher {
  let timer: NodeJS.Timeout | null = null;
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
    timer = setTimeout(start, quietMs);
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
      while (timer || running) {
        if (running) await running;
        else await new Promise((resolve) => setTimeout(resolve, quietMs));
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
