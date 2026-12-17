# skelton

**skelton** dessine le plan de ton projet : ses fonctions, ses classes, ses fichiers, et qui
appelle qui. Ce plan sert à deux choses :

- **à Claude Code**, pour trouver le bon morceau de code en une ou deux questions au lieu
  d'ouvrir les fichiers un par un ;
- **à toi**, pour comprendre ton projet d'un coup d'œil dans une page web (étape 5).

Tout se passe sur ton ordinateur : aucune IA, aucun envoi sur Internet, aucun coût.

> État actuel : **étape 6 sur 10**. L'analyse des projets TypeScript, JavaScript, Python, Go, Rust, Java, Kotlin, C#, PHP et Ruby fonctionne
> (`index`, `status`), Claude Code peut interroger le plan (`connect`) et tu peux le voir dans
> ton navigateur (`ui`). Le reste arrive étape par étape.

## Ce qu'il faut sur ton ordinateur

Pour l'instant, skelton se compile depuis ses sources. Il faut :

1. **Node.js 22.18 ou plus récent** — <https://nodejs.org> (prendre la version « LTS »).
2. **CMake** et un **compilateur C++** :
   - Windows : installer « Visual Studio Build Tools » avec l'option « Développement Desktop en C++ » ;
   - macOS : taper `xcode-select --install` dans le Terminal ;
   - Linux : installer les paquets `cmake` et `g++` (ou `clang`).

À l'étape 8, une seule commande installera tout, sans compiler.

## Installer

Dans un terminal, dans le dossier de skelton :

```
npm run installer
```

Cette commande vérifie ce qu'il faut sur ton ordinateur, compile l'analyseur (quelques minutes
la première fois), prépare l'application web et installe la commande **`skelton`** : ensuite, tu
peux la taper depuis n'importe quel dossier. Si elle n'est pas reconnue tout de suite, ferme et
rouvre ton terminal.

Après une mise à jour de skelton, relance simplement `npm run installer`.

## Désinstaller

```
npm run desinstaller
```

Débranche skelton de Claude Code et retire la commande. Rien n'est supprimé dans tes projets :
la commande affiche les dossiers `.skelton/` et la liste des projets, si tu veux faire le ménage.

## Utiliser

Remplace `C:\chemin\vers\mon-projet` par le dossier de ton projet.

**Analyser un projet** :

```
skelton index C:\chemin\vers\mon-projet
```

skelton crée un dossier caché `.skelton/` dans ton projet, qui contient le plan
(un fichier de base de données). Il l'ajoute aussi au `.gitignore` pour qu'il ne soit
jamais envoyé sur GitHub. Relancer la commande ne réanalyse que les fichiers modifiés :
moins d'une seconde pour un fichier, même sur un projet de 15 000 fichiers. Pendant
l'analyse, une ligne montre où elle en est.

**Voir l'état du plan** :

```
skelton status C:\chemin\vers\mon-projet
```

Exemple de résultat :

```
Projet : C:\chemin\vers\mon-projet
Dernière indexation : il y a 2 min (17/12/2026 14:02:11)
Fichiers : 10 (6 typescript, 3 tsx, 1 javascript)
Éléments : 25 — 9 fonctions, 5 méthodes, 4 classes, 2 interfaces, 2 types, 2 variables, 1 énumération
Liens : 24 — 9 appels, 9 imports, 2 héritages, 2 composants affichés, 1 implémentation, 1 création d'objet
Confiance des liens : 23 EXTRAITS, 1 DÉDUIT
Base de données : 108 Ko
Changements depuis : aucun, l'index est à jour
```

### Voir le plan dans ton navigateur

```
skelton ui C:\chemin\vers\ton\projet
```

Ton navigateur s'ouvre sur la carte du projet : un point par fichier (plus il est gros, plus
le fichier déclare de choses), une couleur par dossier, un trait quand un fichier en importe un
autre. Clique sur un point, ou tape **Ctrl+K** pour chercher une fonction, une classe ou un
fichier : le panneau de droite montre ce qu'il contient, qui l'utilise et ce qu'il utilise.
Clique sur un dossier à gauche pour le masquer. Laisse le terminal ouvert ; **Ctrl+C** arrête.

**Le plan suit tes modifications** : quand tu enregistres un fichier, la page se met à jour
toute seule en moins d'une seconde, sans bouger la vue. Une ligne sous le nom du projet dit
quand a eu lieu la dernière mise à jour.

- **Plusieurs projets** : chaque projet analysé s'ajoute à une liste. « Changer de projet »
  permet de passer de l'un à l'autre, d'en ajouter un en collant le chemin de son dossier, ou
  d'en retirer un de la liste (rien n'est supprimé sur le disque).
- **L'adresse de la page garde ce que tu regardes** (projet, élément, dossiers masqués) : tu
  peux la mettre en favori ou la recharger. Le bouton Retour du navigateur revient à
  l'élément précédent.
- **Sur téléphone ou petite fenêtre**, le menu passe en haut et le détail s'ouvre en bas.
- **Au clavier** (après Tab jusqu'à la carte) : flèches pour déplacer, + et − pour zoomer,
  0 pour tout voir, N et P pour passer d'un fichier lié au suivant.

Tout reste sur ton ordinateur : la page n'est accessible que depuis ta machine.

### Brancher skelton sur Claude Code

```
skelton connect
```

C'est tout : dans **chaque** projet où tu ouvres Claude Code, skelton met le plan à jour au
démarrage, puis après chaque modification de fichier (Claude voit donc aussi le code qu'il
vient d'écrire), et Claude Code peut lui poser ces questions :

| Outil | Ce qu'il répond |
|---|---|
| `explorer` | « Comment marche… ? » — à partir d'une question en mots (français ou anglais), les éléments les plus pertinents, leurs voisins et les fichiers clés |
| `chercher` | « Où est le code qui parle de… ? » — les éléments dont le nom ou le commentaire correspond |
| `definition` | « Montre-moi cette fonction » — sa signature, sa doc, qui l'utilise, un extrait du code |
| `fichier_resume` | « Que contient ce fichier ? » — son plan, ses imports, qui l'importe |
| `appelants` / `appeles` | « Qui utilise ça ? » / « Qu'est-ce que ça utilise ? », niveau par niveau |
| `impact` | « Qu'est-ce qui peut casser si je change ça ? », regroupé par fichier |
| `chemin` | « Comment A finit par atteindre B ? » — la plus courte chaîne de liens |

Chaque lien est marqué EXTRAIT ou DÉDUIT (voir « Ce que le plan contient » plus bas).
« profondeur » règle le nombre de niveaux suivis.

Les réponses sont courtes (environ 2 000 tokens au plus par défaut) : Claude Code peut demander
plus s'il en a besoin. Vérifier que c'est branché : `claude mcp list`.
Pour débrancher : `skelton disconnect`.

### Options

| Option | Effet |
|---|---|
| `--exclude-tests` | Ignore les fichiers de tests (`*.test.ts`, `*.spec.ts`, dossiers `tests/`, `__tests__/`…) |
| `--json` | Donne le résultat en JSON (pour d'autres programmes) |
| `--threads 4` | Limite le nombre de cœurs du processeur utilisés |
| `--scope local` | (`connect`) Branche skelton seulement pour le dossier où tu lances la commande |

### Exclure des dossiers

Crée un fichier `.skeltonignore` à la racine de ton projet, avec un dossier ou un motif
par ligne (même écriture que `.gitignore`) :

```
generated/
*.stories.tsx
```

Sont déjà ignorés d'office : `node_modules`, `dist`, `build`, `.next`, `coverage`,
les fichiers `.d.ts` et `.min.js`, et tout ce que liste le `.gitignore` du projet.

## Ce que le plan contient

- **Éléments** : fichiers, fonctions (y compris `const f = () => …` et les composants React),
  classes, méthodes, interfaces, types, énumérations, constantes du fichier.
- **Liens** : imports entre fichiers, appels de fonctions, `new MaClasse()`,
  composants affichés en JSX (`<Prix />`), héritage (`extends`, `implements`).
- **Confiance** de chaque lien :
  - **EXTRAIT** : lu directement dans le code (un import explicite, un appel dans le même fichier…) ;
  - **DÉDUIT** : supposé (un nom unique dans tout le projet, un alias `@/` deviné…).

## Vitesse mesurée

| Projet | Fichiers | Première analyse | Rien n'a changé | Un fichier modifié |
|---|---|---|---|---|
| excalidraw | 835 | 0,7 s | 0,1 s | 0,13 s |
| vscode | 15 700 | 22 s | 0,1 s | 4 s (sera amélioré à l'étape 6) |

## Pour les développeurs

- `indexer/` : l'analyseur en C++ (tree-sitter + SQLite). `skelton-indexer extract <fichier>`
  montre ce qu'il trouve dans un fichier.
- `src/cli/` : la commande `skelton` ; `src/mcp/` : le serveur MCP et ses outils ;
  `src/server/` : le serveur local de l'application web.
- `web/` : l'application web (React, Tailwind, Sigma.js). Pour la modifier en direct :
  `skelton ui <projet> --no-open` dans un terminal, `npm run dev:web` dans un autre.
- `npm test` lance les tests, `npm run typecheck` vérifie les types.
- La compilation et les tests tournent automatiquement sur Windows, macOS et Linux à chaque
  envoi sur GitHub (`.github/workflows/ci.yml`).
