/**
 * Connects a real MCP client to a skelton server, in memory or through `skelton mcp`.
 */
import path from "node:path";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { createSkeltonServer } from "../src/mcp/server.ts";

export interface Connected {
  client: Client;
  close: () => Promise<void>;
}

export async function connectInMemory(root: string): Promise<Connected> {
  const server = createSkeltonServer({ root, log: () => {} });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return { client, close: async () => { await client.close(); await server.close(); } };
}

export async function connectStdio(cwd: string, args: string[] = []): Promise<Connected> {
  const cli = path.join(import.meta.dirname, "..", "src", "cli", "main.ts");
  // The SDK passes only a few safe variables to the child: give it the test settings folder too.
  const env = { ...getDefaultEnvironment(), SKELTON_HOME: process.env["SKELTON_HOME"] ?? "" };
  const transport = new StdioClientTransport({ command: process.execPath, args: [cli, "mcp", ...args], cwd, env, stderr: "pipe" });
  const client = new Client({ name: "test", version: "1" });
  await client.connect(transport);
  return { client, close: () => client.close() };
}

/** Calls a tool and returns its text, failing loudly on a malformed answer. */
export async function callText(client: Client, name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
  const result = await client.callTool({ name, arguments: args });
  const content = result.content as { type: string; text?: string }[];
  const first = content[0];
  if (!first || first.type !== "text" || typeof first.text !== "string") throw new Error("unexpected tool result");
  return { text: first.text, isError: result.isError === true };
}
