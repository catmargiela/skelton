/**
 * `skelton ui`: indexes the project, starts the local web app and opens it in the browser.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

import { SkeltonError } from "../core/errors.ts";
import { ensureGitignored } from "../core/gitignore.ts";
import { runIndexer } from "../core/indexer.ts";
import { progressLine } from "./progress-bar.ts";
import { tryRememberProject } from "../core/project-registry.ts";
import { startAppServer } from "../server/http-server.ts";

export const DEFAULT_PORT = 4747;

// src/cli/ (or dist/cli/) -> package root -> dist/web, where Vite builds the app.
export const WEB_DIR = path.resolve(import.meta.dirname, "..", "..", "dist", "web");

export function parsePort(value: string | undefined): number {
  if (value === undefined) return DEFAULT_PORT;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new SkeltonError("--port doit être un nombre entre 1 et 65535.");
  return port;
}

/** Opens a URL with the system's default browser; failure only costs a message. */
function openBrowser(url: string): void {
  const [command, args] =
    process.platform === "win32" ? ["cmd", ["/c", "start", "", url]]
    : process.platform === "darwin" ? ["open", [url]]
    : ["xdg-open", [url]];
  const child = spawn(command, args, { stdio: "ignore", detached: true, windowsHide: true });
  child.on("error", () => console.log(`Ouvre cette adresse dans ton navigateur : ${url}`));
  child.unref();
}

export async function uiCommand(root: string, port: number, open: boolean): Promise<void> {
  if (!existsSync(path.join(WEB_DIR, "index.html"))) {
    throw new SkeltonError("L'application web n'est pas encore construite. Lance d'abord : npm run build:web");
  }
  console.log("Mise à jour du plan du projet…");
  const line = progressLine();
  try {
    await runIndexer(root, { onProgress: line?.update });
  } finally {
    line?.clear();
  }
  const listProblem = tryRememberProject(root);
  if (listProblem) console.log(`Attention : ${listProblem}.`);
  try {
    ensureGitignored(root);
  } catch (error) {
    console.log(`Attention : .gitignore non mis à jour (${(error as Error).message}).`);
  }
  let server;
  try {
    server = await startAppServer({ root, webDir: WEB_DIR }, port);
  } catch (error) {
    if ((error as { code?: string }).code !== "EADDRINUSE") throw error;
    server = await startAppServer({ root, webDir: WEB_DIR }, 0); // port taken: any free one
  }
  const address = server.address();
  const actualPort = typeof address === "object" && address ? address.port : port;
  const url = `http://127.0.0.1:${actualPort}/`;
  console.log(`skelton est ouvert sur ${url}`);
  console.log("Laisse cette fenêtre ouverte ; Ctrl+C pour arrêter.");
  if (open) openBrowser(url);
}
