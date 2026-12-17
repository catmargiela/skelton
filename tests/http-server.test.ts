/**
 * The local server of the web app: API answers, static files, and its safety checks.
 */
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import { runIndexer } from "../src/core/indexer.ts";
import { rememberProject } from "../src/core/project-registry.ts";
import { type AppServer, startAppServer } from "../src/server/http-server.ts";
import type { NodeDetail, NodeInfo, ProjectEntry, ProjectMap, ProjectSummary } from "../src/shared/api-types.ts";
import { copyFixture } from "./helpers.ts";

interface Reply {
  status: number;
  type: string;
  body: string;
}

function get(port: number, pathname: string, host = "127.0.0.1"): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path: pathname, headers: { host: `${host}:${port}` } }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, type: String(res.headers["content-type"]), body }));
    });
    req.on("error", reject);
    req.end();
  });
}

function send(port: number, method: string, pathname: string, body?: unknown, type = "application/json"): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? "" : JSON.stringify(body);
    const req = request(
      { host: "127.0.0.1", port, path: pathname, method, headers: { host: `127.0.0.1:${port}`, "content-type": type } },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, type: String(res.headers["content-type"]), body: text }));
      },
    );
    req.on("error", reject);
    req.end(payload);
  });
}

async function getJson<T>(port: number, pathname: string): Promise<T> {
  const reply = await get(port, pathname);
  assert.equal(reply.status, 200, reply.body);
  return JSON.parse(reply.body) as T;
}

describe("web app server", () => {
  let server: AppServer;
  let port = 0;
  let root = "";

  before(async () => {
    root = copyFixture("ts-basic");
    await runIndexer(root);
    rememberProject(root);
    const webDir = mkdtempSync(path.join(os.tmpdir(), "skelton-web-"));
    writeFileSync(path.join(webDir, "index.html"), "<!doctype html><title>skelton</title>");
    server = await startAppServer({ root, webDir }, 0);
    port = server.port;
  });
  after(() => server.close());

  it("summarises the project", async () => {
    const summary = await getJson<ProjectSummary>(port, "/api/projet");
    assert.equal(summary.files, 10);
    assert.equal(summary.symbols["class"], 4);
    assert.ok((summary.links["imports"] ?? 0) > 0);
    assert.ok(summary.indexedAt);
  });

  it("sends the map of files and their imports", async () => {
    const map = await getJson<ProjectMap>(port, "/api/carte");
    assert.equal(map.files.length, 10);
    const ids = new Set(map.files.map((f) => f.id));
    assert.ok(map.links.length > 0);
    assert.ok(map.links.every((l) => ids.has(l.s) && ids.has(l.t)), "links only between files on the map");
    const math = map.files.find((f) => f.path === "src/lib/math.ts");
    assert.ok(math && math.symbols >= 4 && math.language === "typescript");
  });

  it("details an element with its links, and searches", async () => {
    const [add] = await getJson<NodeInfo[]>(port, "/api/chercher?q=add");
    assert.equal(add?.qualifiedName, "add");
    const detail = await getJson<NodeDetail>(port, `/api/element?id=${add?.id}`);
    assert.equal(detail.parent?.kind, "file");
    assert.deepEqual(detail.incoming.map((l) => l.node.qualifiedName).sort(), ["UserService.total", "double"]);
    assert.equal(detail.incomingTotal, 2);
    assert.deepEqual(await getJson<NodeInfo[]>(port, "/api/chercher?q="), []);
  });

  it("finds an element again from its file and name (stable page addresses)", async () => {
    const method = await getJson<NodeInfo>(port, "/api/trouver?chemin=src/services/user-service.ts&nom=UserService.total");
    assert.equal(method.kind, "method");
    const file = await getJson<NodeInfo>(port, "/api/trouver?chemin=src/lib/math.ts");
    assert.equal(file.kind, "file");
    assert.equal((await get(port, "/api/trouver?chemin=src/lib/math.ts&nom=absent")).status, 404);
  });

  it("lists, adds and forgets projects; each one answers on its own", async () => {
    const other = copyFixture("ts-basic");
    const added = await send(port, "POST", "/api/projets", { chemin: other });
    assert.equal(added.status, 201, added.body);
    const entry = JSON.parse(added.body) as ProjectEntry;
    assert.equal(entry.state, "ok");
    const list = await getJson<ProjectEntry[]>(port, "/api/projets");
    assert.ok(list.some((p) => p.id === entry.id) && list.some((p) => p.isDefault && p.root === root));
    const summary = await getJson<ProjectSummary>(port, `/api/projet?projet=${entry.id}`);
    assert.equal(summary.root, other);
    assert.equal((await send(port, "DELETE", `/api/projets?projet=${entry.id}`)).status, 200);
    assert.equal((await get(port, `/api/projet?projet=${entry.id}`)).status, 404);
  });

  it("refuses to add a missing folder, a non-JSON body, or to forget the opened project", async () => {
    assert.match((await send(port, "POST", "/api/projets", { chemin: "/nulle/part/ici" })).body, /Dossier introuvable/);
    assert.equal((await send(port, "POST", "/api/projets", { chemin: root }, "text/plain")).status, 415);
    const list = await getJson<ProjectEntry[]>(port, "/api/projets");
    const opened = list.find((p) => p.isDefault);
    assert.equal((await send(port, "DELETE", `/api/projets?projet=${opened?.id}`)).status, 400);
    assert.equal((await send(port, "PUT", "/api/projet")).status, 405);
  });

  it("tells an open page when a file of its project changes", async () => {
    const events: string[] = [];
    const finished = new Promise<string>((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, path: "/api/evenements" }, (res) => {
        assert.equal(res.headers["content-type"], "text/event-stream; charset=utf-8");
        res.setEncoding("utf8");
        let buffer = "";
        res.on("data", (chunk: string) => {
          buffer += chunk;
          for (const match of buffer.matchAll(/event: ([\w-]+)\ndata: (.*)\n\n/g)) events.push(match[1] ?? "");
          const done = /event: analyse-finie\ndata: (.*)\n\n/.exec(buffer);
          if (done) {
            req.destroy();
            resolve(done[1] ?? "");
          }
        });
      });
      req.on("error", (error) => (error.message === "socket hang up" ? undefined : reject(error)));
      req.end();
      // Once the stream is open: a change the watcher must see.
      setTimeout(() => appendFileSync(path.join(root, "src/lib/math.ts"), "\nexport const live = 1;\n"), 300);
    });
    const data = JSON.parse(await finished) as { change: boolean; fichiers: number };
    assert.ok(events.includes("analyse"));
    assert.equal(data.change, true);
    assert.equal(data.fichiers, 1);
  });

  it("refuses project changes coming from another site", async () => {
    const fromElsewhere = (headers: Record<string, string>) =>
      new Promise<number>((resolve, reject) => {
        const req = request(
          { host: "127.0.0.1", port, path: "/api/projets", method: "POST",
            headers: { host: `127.0.0.1:${port}`, "content-type": "application/json", ...headers } },
          (res) => {
            res.resume();
            resolve(res.statusCode ?? 0);
          },
        );
        req.on("error", reject);
        req.end(JSON.stringify({ chemin: root }));
      });
    assert.equal(await fromElsewhere({ "sec-fetch-site": "cross-site" }), 403);
    assert.equal(await fromElsewhere({ origin: "https://evil.example" }), 403);
    assert.equal(await fromElsewhere({ origin: "null" }), 403);
  });

  it("answers API errors in JSON, in French", async () => {
    const missing = await get(port, "/api/element?id=99999999");
    assert.equal(missing.status, 404);
    assert.match(missing.body, /"erreur":"Élément introuvable/);
    assert.equal((await get(port, "/api/element?id=abc")).status, 400);
    assert.equal((await get(port, "/api/nimporte")).status, 404);
  });

  it("serves the app, and index.html for app routes", async () => {
    const page = await get(port, "/projet/quelque-chose");
    assert.equal(page.status, 200);
    assert.match(page.type, /text\/html/);
    assert.match(page.body, /<title>skelton<\/title>/);
  });

  it("answers 400 to a malformed address and 404 to a missing script", async () => {
    assert.equal((await get(port, "/%E0%A4%A")).status, 400);
    assert.equal((await get(port, "/assets/absent.js")).status, 404);
  });

  it("sends the page with a strict content policy", async () => {
    const reply = await new Promise<string>((resolve, reject) => {
      request({ host: "127.0.0.1", port, path: "/" }, (res) => {
        res.resume();
        resolve(String(res.headers["content-security-policy"]));
      }).on("error", reject).end();
    });
    assert.match(reply, /default-src 'self'/);
    assert.doesNotMatch(reply, /script-src[^;]*unsafe/);
  });

  it("refuses other host names and paths outside the app", async () => {
    assert.equal((await get(port, "/api/projet", "evil.example")).status, 403);
    // "%2f" survives URL normalisation, then decodes to "/../../": must not leave the app folder.
    assert.equal((await get(port, "/..%2f..%2f..%2fetc%2fpasswd")).status, 403);
    // Dots alone are normalised away by the URL parser: the app page, never the file.
    assert.doesNotMatch((await get(port, "/%2e%2e/%2e%2e/etc/passwd")).body, /root:/);
  });
});
