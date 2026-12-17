/**
 * `skelton mcp` (the server Claude Code starts) and `skelton connect` / `disconnect`
 * (register it in Claude Code with `claude mcp add`).
 */
import { spawnSync } from "node:child_process";
import path from "node:path";

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { SkeltonError } from "../core/errors.ts";
import { findProjectRoot } from "../mcp/project-root.ts";
import { createSkeltonServer } from "../mcp/server.ts";

export const SERVER_NAME = "skelton";
export type Scope = "user" | "local" | "project";

/** Starts the MCP server on stdin/stdout. Without a folder, the project is found from the current one. */
export async function mcpCommand(rootArg: string | undefined): Promise<void> {
  const root = rootArg ? path.resolve(rootArg) : findProjectRoot(process.cwd());
  const server = createSkeltonServer({ root });
  await server.connect(new StdioServerTransport());
  // Claude Code closes stdin when it quits. The transport does not notice, and the file watcher
  // would keep this process alive: stop explicitly.
  const stop = () => {
    void server.close().finally(() => process.exit(0));
  };
  process.stdin.once("end", stop);
  process.stdin.once("close", stop);
}

/** Arguments for `claude mcp add`: Claude Code will run `node <this CLI> mcp`. */
export function connectArgs(scope: Scope, cliPath: string, nodePath: string): string[] {
  return ["mcp", "add", "--scope", scope, SERVER_NAME, "--", nodePath, cliPath, "mcp"];
}

interface ClaudeResult {
  ok: boolean;
  output: string;
}

function runClaude(args: string[]): ClaudeResult {
  // On Windows `claude` is often a .cmd script, which only starts through a shell.
  const windows = process.platform === "win32";
  const quoted = windows ? args.map((a) => (/[\s"]/.test(a) ? `"${a.replaceAll('"', '\\"')}"` : a)) : args;
  const result = spawnSync("claude", quoted, { encoding: "utf8", shell: windows, windowsHide: true });
  if (result.error || (windows && result.status === 9009)) {
    throw new SkeltonError("Commande « claude » introuvable : Claude Code est-il installé et dans le PATH ?");
  }
  return { ok: result.status === 0, output: `${result.stdout}${result.stderr}`.trim() };
}

/**
 * Registers skelton in Claude Code. Scope "user" = every project (the server finds the
 * project from the folder Claude Code runs in); "local" = only the current folder.
 * Replaces a previous registration so re-running it is safe.
 */
export function connectCommand(scope: Scope, cliPath: string): void {
  runClaude(["mcp", "remove", "--scope", scope, SERVER_NAME]); // absent the first time: fine
  const added = runClaude(connectArgs(scope, path.resolve(cliPath), process.execPath));
  if (!added.ok) throw new SkeltonError(`Échec de « claude mcp add » : ${added.output}`);
}

export function disconnectCommand(scope: Scope | undefined): boolean {
  const args = ["mcp", "remove", SERVER_NAME];
  if (scope) args.splice(2, 0, "--scope", scope);
  return runClaude(args).ok;
}
