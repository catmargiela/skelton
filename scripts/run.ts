/**
 * Runs a command for the install scripts, showing its output; npm needs a shell on Windows.
 */
import { spawnSync } from "node:child_process";

export function run(command: string, args: string[], cwd: string): boolean {
  const result = spawnSync(command, args, { cwd, stdio: "inherit", shell: process.platform === "win32" });
  return result.status === 0;
}

/** Runs quietly; true when the command exists and succeeds. */
export function works(command: string, args: string[]): boolean {
  const result = spawnSync(command, args, { stdio: "ignore", shell: process.platform === "win32" });
  return result.status === 0;
}

export function step(text: string): void {
  console.log(`\n▸ ${text}`);
}

export function fail(text: string): never {
  console.error(`\n✗ ${text}`);
  process.exit(1);
}
