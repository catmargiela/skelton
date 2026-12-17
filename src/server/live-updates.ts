/**
 * Tells open pages when their project's map changed, so they reload it (Server-Sent Events:
 * one-way, built into browsers, no extra dependency). A project's folder is watched only
 * while at least one page shows it.
 */
import type { ServerResponse } from "node:http";

import { type ProjectWatcher, watchProject } from "../core/project-watcher.ts";

const HEARTBEAT_MS = 25_000; // keeps proxies and sleeping laptops from dropping the stream

interface Watched {
  watcher: ProjectWatcher | null;
  pages: Set<ServerResponse>;
  /** Why the folder is not followed, for pages that subscribe later. */
  problem: string | null;
}

function send(res: ServerResponse, event: string, data: unknown): void {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export class LiveUpdates {
  private readonly projects = new Map<string, Watched>();

  /** Keeps `res` open and sends it the events of the project at `root`. */
  subscribe(root: string, res: ServerResponse): void {
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      connection: "keep-alive",
    });
    res.write("retry: 3000\n\n"); // the browser reconnects by itself after a server restart
    const existing = this.projects.get(root);
    const watched = existing ?? { watcher: null, pages: new Set<ServerResponse>(), problem: null };
    watched.pages.add(res); // before watching: a failure to start is reported to this page
    if (!existing) this.watch(root, watched);
    else if (watched.problem) send(res, "probleme", { message: watched.problem });
    const heartbeat = setInterval(() => res.write(": ok\n\n"), HEARTBEAT_MS);
    res.on("close", () => {
      clearInterval(heartbeat);
      watched.pages.delete(res);
      if (watched.pages.size === 0) {
        watched.watcher?.close();
        this.projects.delete(root);
      }
    });
  }

  closeAll(): void {
    for (const watched of this.projects.values()) {
      watched.watcher?.close();
      const pages = [...watched.pages];
      watched.pages.clear(); // an analysis finishing now must not write to ended streams
      for (const res of pages) res.end();
    }
    this.projects.clear();
  }

  private watch(root: string, watched: Watched): void {
    const toAll = (event: string, data: unknown) => {
      for (const res of watched.pages) send(res, event, data);
    };
    this.projects.set(root, watched);
    watched.watcher = watchProject(root, {
      onAnalysing: () => toAll("analyse", {}),
      onAnalysed: (summary, changed) =>
        toAll("analyse-finie", {
          change: changed,
          fichiers: summary.filesIndexed + summary.filesRemoved,
          dureeMs: summary.durationMs,
        }),
      onError: (message) => {
        watched.problem = message;
        toAll("probleme", { message });
      },
    });
  }

}
