/**
 * `npm run desinstaller`: unplugs skelton from Claude Code and removes the `skelton` command.
 * Project analyses (.skelton/ folders) and the list of projects are left in place, and listed.
 */
import { existsSync } from "node:fs";
import path from "node:path";

import { listProjects, settingsDir } from "../src/core/project-registry.ts";
import { run, step, works } from "./run.ts";

const ROOT = path.resolve(import.meta.dirname, "..");

step("Débranchement de Claude Code…");
if (!run("node", [path.join(ROOT, "src", "cli", "main.ts"), "disconnect"], ROOT)) {
  console.log("  (Claude Code introuvable ou skelton déjà débranché : rien à faire.)");
}
step("Retrait de la commande « skelton »…");
run("npm", ["uninstall", "--global", "skelton"], ROOT);
const still = works("skelton", ["help"]);

const analysed = listProjects().filter((p) => existsSync(path.join(p.root, ".skelton")));
console.log(still ? "\n✗ La commande « skelton » répond encore : ferme et rouvre ton terminal pour vérifier." : "\n✓ skelton est désinstallé.");
console.log("\nRien n'a été supprimé dans tes projets. Si tu veux faire le ménage à la main :");
for (const p of analysed) console.log(`  - ${path.join(p.root, ".skelton")}`);
console.log(`  - ${settingsDir()} (la liste des projets)`);
console.log(`  - ${ROOT} (skelton lui-même)`);
