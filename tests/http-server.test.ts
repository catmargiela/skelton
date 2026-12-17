/**
 * The local server of the web app: API answers, static files, and its safety checks.
 */
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import type { AddressInfo, Server } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import { runIndexer } from "../src/core/indexer.ts";
import { startAppServer } from "../src/server/http-server.ts";
import type { NodeDetail, NodeInfo, ProjectMap, ProjectSummary } from "../src/shared/api-types.ts";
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

async function getJson<T>(port: number, pathname: string): Promise<T> {
  const reply = await get(port, pathname);
  assert.equal(reply.status, 200, reply.body);
  return JSON.parse(reply.body) as T;
}

describe("web app server", () => {
  let server: Server;
  let port = 0;

  before(async () => {
    const root = copyFixture("ts-basic");
    await runIndexer(root);
    const webDir = mkdtempSync(path.join(os.tmpdir(), "skelton-web-"));
    writeFileSync(path.join(webDir, "index.html"), "<!doctype html><title>skelton</title>");
    server = await startAppServer({ root, webDir }, 0);
    port = (server.address() as AddressInfo).port;
  });
  after(() => new Promise<void>((resolve) => server.close(() => resolve())));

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
