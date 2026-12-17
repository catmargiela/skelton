/**
 * Local web server for the app: JSON API under /api, the built web app for everything else.
 * Listens on 127.0.0.1 only and refuses other Host names (a web page elsewhere cannot read it).
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { openGraph } from "../core/graph-db.ts";
import { projectPaths } from "../core/paths.ts";
import { findElement, nodeDetail, projectMap, projectSummary, search } from "./graph-api.ts";
import { LiveUpdates } from "./live-updates.ts";
import { HttpError } from "./http-error.ts";
import { addProject, listEntries, projectRootFor, removeProject } from "./project-routes.ts";

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
};

const ALLOWED_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

export interface AppServerOptions {
  root: string;     // project opened at start (others come from the list of known projects)
  webDir: string;   // built web app (index.html + assets)
}


function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(text),
  });
  res.end(text);
}

function positiveInt(value: string | null, name: string, max: number): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new HttpError(400, `Paramètre « ${name} » invalide.`);
  return n;
}

function routeApi(db: DatabaseSync, root: string, url: URL): unknown {
  switch (url.pathname) {
    case "/api/projet":
      return projectSummary(db, root);
    case "/api/carte":
      return projectMap(db);
    case "/api/element": {
      const detail = nodeDetail(db, positiveInt(url.searchParams.get("id"), "id", Number.MAX_SAFE_INTEGER));
      if (!detail) throw new HttpError(404, "Élément introuvable (le projet a peut-être été réanalysé).");
      return detail;
    }
    case "/api/trouver": {
      const chemin = url.searchParams.get("chemin") ?? "";
      const found = findElement(db, chemin, url.searchParams.get("nom"));
      if (!found) throw new HttpError(404, "Élément introuvable : il a peut-être été renommé ou déplacé.");
      return found;
    }
    case "/api/chercher": {
      const q = (url.searchParams.get("q") ?? "").trim().slice(0, 200);
      const limit = url.searchParams.has("limite") ? positiveInt(url.searchParams.get("limite"), "limite", 100) : 30;
      return q ? search(db, q, limit) : [];
    }
    default:
      throw new HttpError(404, "Adresse d'API inconnue.");
  }
}

function serveGraphApi(root: string, url: URL, res: ServerResponse): void {
  const dbPath = projectPaths(root).dbPath;
  if (!existsSync(dbPath)) throw new HttpError(503, "Projet pas encore analysé : lance « skelton index ».");
  // Opened per request: always the latest index, no lock kept while the indexer writes.
  const db = openGraph(dbPath);
  try {
    sendJson(res, 200, routeApi(db, root, url));
  } finally {
    db.close();
  }
}

/** A file of the built app; unknown paths get index.html (the app reads its state from the URL). */
function serveStatic(webDir: string, url: URL, res: ServerResponse): void {
  const base = path.resolve(webDir);
  let decoded: string;
  try {
    decoded = decodeURIComponent(url.pathname);
  } catch {
    throw new HttpError(400, "Adresse mal formée.");
  }
  let file = path.resolve(base, `.${decoded}`);
  if (file !== base && !file.startsWith(base + path.sep)) throw new HttpError(403, "Chemin refusé.");
  if (!existsSync(file) || !statSync(file).isFile()) {
    // A missing script or style is an error; any other address is a page of the app.
    if (url.pathname.startsWith("/assets/")) throw new HttpError(404, "Fichier introuvable.");
    file = path.join(base, "index.html");
  }
  if (!existsSync(file)) {
    throw new HttpError(500, "Application web absente : lance « npm run build:web ».");
  }
  const body = readFileSync(file);
  const immutable = file.includes(`${path.sep}assets${path.sep}`); // hashed names from Vite
  res.writeHead(200, {
    "content-type": CONTENT_TYPES[path.extname(file)] ?? "application/octet-stream",
    "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    // Everything comes from this server; the layout worker is a blob:, React sets inline styles.
    "content-security-policy":
      "default-src 'self'; script-src 'self'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'",
  });
  res.end(body);
}

/**
 * Changes only from the app's own page. Browsers say where a request comes from
 * (Sec-Fetch-Site, Origin); a second barrier next to the JSON-only body.
 */
function requireSameOrigin(req: IncomingMessage): void {
  const site = req.headers["sec-fetch-site"];
  if (site !== undefined && site !== "same-origin") throw new HttpError(403, "Requête refusée : elle ne vient pas de skelton.");
  const origin = req.headers.origin;
  if (origin !== undefined && !ALLOWED_HOSTS.has(hostOf(origin))) {
    throw new HttpError(403, "Requête refusée : elle ne vient pas de skelton.");
  }
}

/** "http://127.0.0.1:4747" -> "127.0.0.1"; anything unreadable ("null") -> "". */
function hostOf(origin: string): string {
  try {
    return new URL(origin).hostname;
  } catch {
    return "";
  }
}

/** /api/projets accepts GET, POST (add) and DELETE (forget); everything else is read-only. */
async function route(
  options: AppServerOptions,
  live: LiveUpdates,
  req: IncomingMessage,
  url: URL,
  res: ServerResponse,
): Promise<void> {
  const method = req.method ?? "GET";
  if (url.pathname === "/api/projets") {
    if (method !== "GET") requireSameOrigin(req);
    if (method === "GET") return sendJson(res, 200, listEntries(options.root));
    if (method === "POST") return sendJson(res, 201, await addProject(req, options.root));
    if (method === "DELETE") return sendJson(res, 200, removeProject(url, options.root));
    throw new HttpError(405, "Méthode non autorisée.");
  }
  if (method !== "GET" && method !== "HEAD") throw new HttpError(405, "Méthode non autorisée.");
  if (url.pathname === "/api/evenements") return live.subscribe(projectRootFor(url, options.root), res);
  if (url.pathname.startsWith("/api/")) serveGraphApi(projectRootFor(url, options.root), url, res);
  else serveStatic(options.webDir, url, res);
}

async function handle(
  options: AppServerOptions,
  live: LiveUpdates,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  try {
    const host = (req.headers.host ?? "").replace(/:\d+$/, "");
    if (!ALLOWED_HOSTS.has(host)) throw new HttpError(403, "Hôte refusé.");
    await route(options, live, req, new URL(req.url ?? "/", "http://localhost"), res);
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    const message = error instanceof Error ? error.message : String(error);
    if (!res.headersSent) sendJson(res, status, { erreur: message });
    else res.end();
  }
}

/** Starts the server; port 0 picks a free port. Resolves with the server once it listens. */
export interface AppServer {
  port: number;
  /** Stops watching projects, ends the live streams, then closes the server. */
  close: () => Promise<void>;
}

export function startAppServer(options: AppServerOptions, port: number): Promise<AppServer> {
  const live = new LiveUpdates();
  const server = createServer((req, res) => void handle(options, live, req, res));
  const close = () =>
    new Promise<void>((resolve, reject) => {
      live.closeAll(); // open streams would otherwise keep the server from closing
      server.close((error) => (error ? reject(error) : resolve()));
    });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      const address = server.address();
      resolve({ port: typeof address === "object" && address ? address.port : port, close });
    });
  });
}
