/**
 * `npm run installer`: builds everything and installs the `skelton` command for this user,
 * so it works from any folder. Run it again after an update; `npm run desinstaller` undoes it.
 */
import path from "node:path";

import { fail, run, step, works } from "./run.ts";

const ROOT = path.resolve(import.meta.dirname, "..");

function checkTools(): void {
  const [major = 0, minor = 0] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 18)) {
    fail(`Node.js ${process.versions.node} est trop ancien : installe Node.js 22.18 ou plus récent (nodejs.org).`);
  }
  if (!works("cmake", ["--version"])) {
    fail(
      "CMake est introuvable. Installe-le (cmake.org, ou « winget install Kitware.CMake » sous Windows), " +
        "ainsi qu'un compilateur C++ (Visual Studio Build Tools sous Windows, Xcode sous macOS), puis relance.",
    );
  }
}

checkTools();
step("Installation des dépendances…");
if (!run("npm", ["install"], ROOT)) fail("« npm install » a échoué (voir ci-dessus).");
step("Compilation de l'analyseur C++ (quelques minutes la première fois)…");
if (!run("npm", ["run", "build:indexer"], ROOT)) fail("La compilation de l'analyseur a échoué (voir ci-dessus).");
step("Préparation de la commande et de l'application web…");
if (!run("npm", ["run", "build"], ROOT)) fail("La préparation a échoué (voir ci-dessus).");
step("Installation de la commande « skelton »…");
// A link to this folder: an update here (git pull + npm run installer) updates the command.
if (!run("npm", ["install", "--global", "--install-links=false", "."], ROOT)) {
  fail("L'installation de la commande a échoué. Sous macOS/Linux, ton Node.js est peut-être installé pour tout le système : utilise nvm, fnm ou mise.");
}
if (!works("skelton", ["help"])) {
  fail("La commande est installée mais introuvable : ferme et rouvre ton terminal, puis tape « skelton help ».");
}
console.log(`
✓ skelton est installé. Dans n'importe quel dossier :
    skelton ui        ouvre le plan du projet dans ton navigateur
    skelton connect   branche skelton sur Claude Code (une seule fois)
    skelton help      toutes les commandes
Pour tout retirer : npm run desinstaller (dans ce dossier).`);
