/** The whole page: which project, what is selected (kept in the address), the three columns. */
import { useCallback, useEffect, useState } from "react";

import type { NodeInfo } from "../../src/shared/api-types.ts";
import { findElement } from "./api.ts";
import { CommandPalette } from "./components/CommandPalette.tsx";
import { DetailPanel } from "./components/DetailPanel.tsx";
import { Sidebar } from "./components/Sidebar.tsx";
import { GraphView } from "./graph/GraphView.tsx";
import { type ProjectData, useProjectData } from "./project-data.ts";
import { useTheme } from "./theme.ts";
import { currentViewState, writeViewState } from "./url-history.ts";

/** Enough to show an element and name it in the address. */
type ElementRef = Pick<NodeInfo, "id" | "path" | "kind" | "qualifiedName">;

interface Selection {
  node: ElementRef;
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

/** Selects what the address names (on load and with Back/Forward), once the project is loaded. */
function useAddressSelection(data: ProjectData | null, select: (node: NodeInfo | null) => void): void {
  useEffect(() => {
    if (!data) return;
    const apply = () => {
      const { fichier, nom } = currentViewState();
      if (!fichier) return select(null);
      findElement(data.projet, fichier, nom).then(select, () => select(null));
    };
    apply();
    window.addEventListener("popstate", apply);
    return () => window.removeEventListener("popstate", apply);
  }, [data, select]);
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
  const { data, error } = useProjectData(projet);

  useEffect(() => {
    const onPop = () => {
      const state = currentViewState();
      setProjet(state.projet ?? "");
      setHiddenFolders(new Set(state.masques));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const showSelection = useCallback((node: ElementRef | null) => setSelection(node ? { node } : null), []);
  useAddressSelection(data, showSelection);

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
      <div className={`${menuOpen ? "fixed inset-0 top-11 z-10 flex" : "hidden"} md:static md:flex`}>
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
        />
      </div>
      {/* On a phone the panel covers the bottom of the screen: the map stops above it. */}
      <main className={`relative min-h-0 min-w-0 flex-1 ${selection ? "mb-[55vh] md:mb-0" : ""}`}>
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
          <DetailPanel projet={projet} elementId={selection.node.id} onOpen={open} onClose={closePanel} />
        </div>
      )}
      {paletteOpen && <CommandPalette projet={projet} onPick={open} onClose={() => setPaletteOpen(false)} />}
    </div>
  );
}
