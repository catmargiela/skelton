/** The whole page: which project, what is selected (kept in the address), the three columns. */
import { useCallback, useEffect, useRef, useState } from "react";

import type { NodeInfo } from "../../src/shared/api-types.ts";
import { ApiError, findElement } from "./api.ts";
import { CommandPalette } from "./components/CommandPalette.tsx";
import { DetailPanel } from "./components/DetailPanel.tsx";
import { Sidebar } from "./components/Sidebar.tsx";
import { GraphView } from "./graph/GraphView.tsx";
import { type ProjectData, useProjectData } from "./project-data.ts";
import { useTheme } from "./theme.ts";
import { currentViewState, writeViewState } from "./url-history.ts";
import { viewStateSearch } from "./url-state.ts";

/** Enough to show an element and name it in the address. */
type ElementRef = Pick<NodeInfo, "id" | "path" | "kind" | "qualifiedName">;

interface Selection {
  node: ElementRef;
  /** Analysis the element was found in: its details are fetched again after each new one. */
  revision: number;
}

function useShortcut(key: string, action: () => void): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === key) {
        e.preventDefault();
        action();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [key, action]);
}

/**
 * Selects what the address names, once its project is loaded: on load, after each
 * Back/Forward (`visit` changes) and after each new analysis (the element may have a new id,
 * or be gone). Answers to an older visit or another project are dropped.
 */
function useAddressSelection(
  data: ProjectData | null,
  visit: number,
  select: (node: NodeInfo | null, revision: number) => void,
): void {
  useEffect(() => {
    const address = currentViewState();
    if (!data || data.projet !== (address.projet ?? "")) return;
    if (!address.fichier) return select(null, data.revision);
    let current = true;
    const asked = viewStateSearch(address);
    // Dropped if the user opened something else meanwhile (the address changed).
    const stillAsked = () => current && viewStateSearch(currentViewState()) === asked;
    findElement(data.projet, address.fichier, address.nom).then(
      (node) => stillAsked() && select(node, data.revision),
      // Gone from the project: close. A passing failure (server busy) keeps what is shown.
      (e: unknown) => stillAsked() && e instanceof ApiError && e.status === 404 && select(null, data.revision),
    );
    return () => {
      current = false;
    };
  }, [data, visit, select]);
}

function Message({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <main className="grid h-full place-items-center p-8">
      <div className="max-w-md">
        <h1 className="text-xl font-bold">{title}</h1>
        {children}
      </div>
    </main>
  );
}

export function App() {
  const [theme, toggleTheme] = useTheme();
  const [projet, setProjet] = useState(() => currentViewState().projet ?? "");
  const [hiddenFolders, setHiddenFolders] = useState<ReadonlySet<string>>(() => new Set(currentViewState().masques));
  const [selection, setSelection] = useState<Selection | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [visit, setVisit] = useState(0); // counts Back/Forward moves
  const { data, error, live } = useProjectData(projet);
  const projetRef = useRef(projet);
  projetRef.current = projet;

  // The only popstate listener: project and folders from the address; the selection follows.
  useEffect(() => {
    const onPop = () => {
      const state = currentViewState();
      const next = state.projet ?? "";
      if (next !== projetRef.current) setSelection(null); // never show an element of another project
      setProjet(next);
      setHiddenFolders(new Set(state.masques));
      setVisit((v) => v + 1);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const showSelection = useCallback(
    (node: ElementRef | null, revision = 0) => setSelection(node ? { node, revision } : null),
    [],
  );
  useAddressSelection(data, visit, showSelection);

  /** Opening an element is a step in the history: Back returns to the previous one. */
  const open = useCallback(
    (node: ElementRef | null) => {
      showSelection(node);
      setPaletteOpen(false);
      const fichier = node?.path ?? null;
      const nom = node && node.kind !== "file" ? node.qualifiedName : null;
      writeViewState({ projet: projet || null, fichier, nom, masques: [...hiddenFolders] }, "push");
    },
    [projet, hiddenFolders, showSelection],
  );

  const selectFile = useCallback(
    (key: string | null) => {
      const attrs = key && data?.graph.graph.hasNode(key) ? data.graph.graph.getNodeAttributes(key) : null;
      open(attrs ? { id: Number(key), path: attrs.path, kind: "file", qualifiedName: attrs.path } : null);
    },
    [data, open],
  );
  const closePanel = useCallback(() => open(null), [open]);

  const switchProject = useCallback((id: string) => {
    setProjet(id);
    setSelection(null);
    setHiddenFolders(new Set());
    writeViewState({ projet: id || null, fichier: null, nom: null, masques: [] }, "push");
  }, []);

  const toggleFolder = useCallback(
    (name: string) => {
      const next = new Set(hiddenFolders);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      setHiddenFolders(next);
      const { fichier, nom } = currentViewState();
      writeViewState({ projet: projet || null, fichier, nom, masques: [...next] }, "replace");
    },
    [hiddenFolders, projet],
  );

  const openPalette = useCallback(() => setPaletteOpen(true), []);
  useShortcut("k", openPalette);

  if (error) {
    return (
      <Message title="Le plan du projet n'a pas pu être chargé">
        <p className="mt-2">{error}</p>
        <p className="mt-2 text-muted dark:text-ash">Vérifie que « skelton ui » tourne toujours dans le terminal, puis recharge la page.</p>
        {projet && (
          <button type="button" onClick={() => switchProject("")} className="mt-4 underline underline-offset-4">
            Revenir au projet ouvert au démarrage
          </button>
        )}
      </Message>
    );
  }
  if (!data) return <Message title="Chargement du plan du projet…" />;

  const selectedFile = selection ? (data.graph.idByPath.get(selection.node.path) ?? null) : null;
  return (
    <div className="flex h-full flex-col md:flex-row">
      <div className="flex items-center justify-between border-b border-rule bg-sheet px-4 py-2 md:hidden dark:border-seam dark:bg-plate">
        <button type="button" aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)} className="font-semibold">
          {menuOpen ? "Fermer le menu" : data.summary.name}
        </button>
        <button type="button" onClick={openPalette} className="text-sm text-muted dark:text-ash">Chercher</button>
      </div>
      <div className={`${menuOpen ? "flex min-h-0 flex-1" : "hidden"} md:static md:flex md:flex-none`}>
        <Sidebar
          projet={projet}
          onSwitchProject={(id) => {
            switchProject(id);
            setMenuOpen(false);
          }}
          summary={data.summary}
          folders={data.graph.folders}
          hiddenFolders={hiddenFolders}
          onToggleFolder={toggleFolder}
          onOpenSearch={openPalette}
          theme={theme}
          onToggleTheme={toggleTheme}
          live={live}
        />
      </div>
      {/* On a phone the panel covers the bottom of the screen: the map stops above it. */}
      <main className={`relative min-h-0 min-w-0 flex-1 ${selection ? "mb-[55vh] md:mb-0" : ""} ${menuOpen ? "hidden md:block" : ""}`}>
        {data.map.files.length === 0 ? (
          <p className="grid h-full place-items-center px-8 text-center text-muted dark:text-ash">
            Aucun fichier TypeScript ou JavaScript trouvé dans ce dossier.
          </p>
        ) : (
          <GraphView data={data.graph} selected={selectedFile} hiddenFolders={hiddenFolders} theme={theme} onSelect={selectFile} />
        )}
      </main>
      {selection && (
        <div className="fixed inset-x-0 bottom-0 z-10 h-[55vh] shadow-2xl md:static md:h-auto md:shadow-none">
          <DetailPanel projet={projet} elementId={selection.node.id} revision={selection.revision} onOpen={open} onClose={closePanel} />
        </div>
      )}
      {paletteOpen && <CommandPalette projet={projet} onPick={open} onClose={() => setPaletteOpen(false)} />}
    </div>
  );
}
