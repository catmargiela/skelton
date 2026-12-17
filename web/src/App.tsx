/** The whole page: loads the project, keeps what is selected, wires the three columns together. */
import { useCallback, useEffect, useMemo, useState } from "react";

import type { NodeInfo, ProjectMap, ProjectSummary } from "../../src/shared/api-types.ts";
import { fetchMap, fetchSummary } from "./api.ts";
import { CommandPalette } from "./components/CommandPalette.tsx";
import { DetailPanel } from "./components/DetailPanel.tsx";
import { Sidebar } from "./components/Sidebar.tsx";
import { buildGraph } from "./graph/build-graph.ts";
import { GraphView } from "./graph/GraphView.tsx";
import { useTheme } from "./theme.ts";

type Loaded = { summary: ProjectSummary; map: ProjectMap };

function useProject(): { data: Loaded | null; error: string | null } {
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchSummary(), fetchMap()])
      .then(([summary, map]) => {
        if (!cancelled) setData({ summary, map });
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return { data, error };
}

function useCtrlK(open: () => void): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        open();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
}

export function App() {
  const { data, error } = useProject();
  const [theme, toggleTheme] = useTheme();
  const [elementId, setElementId] = useState<number | null>(null);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [hiddenFolders, setHiddenFolders] = useState<ReadonlySet<string>>(new Set());
  const [paletteOpen, setPaletteOpen] = useState(false);
  const projectGraph = useMemo(() => (data ? buildGraph(data.map) : null), [data]);

  const openPalette = useCallback(() => setPaletteOpen(true), []);
  useCtrlK(openPalette);

  /** Any element: show it in the panel and put its file in focus on the map. */
  const open = useCallback(
    (node: NodeInfo) => {
      setElementId(node.id);
      setSelectedFile(projectGraph?.idByPath.get(node.path) ?? null);
      setPaletteOpen(false);
    },
    [projectGraph],
  );

  const selectFile = useCallback((key: string | null) => {
    setSelectedFile(key);
    setElementId(key === null ? null : Number(key));
  }, []);

  const closePanel = useCallback(() => selectFile(null), [selectFile]);

  const toggleFolder = useCallback((name: string) => {
    setHiddenFolders((current) => {
      const next = new Set(current);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }, []);

  if (error) {
    return (
      <main className="grid h-full place-items-center p-8">
        <div className="max-w-md">
          <h1 className="text-xl font-bold">Le plan du projet n'a pas pu être chargé</h1>
          <p className="mt-2">{error}</p>
          <p className="mt-2 text-muted dark:text-ash">Vérifie que « skelton ui » tourne toujours dans le terminal, puis recharge la page.</p>
        </div>
      </main>
    );
  }
  if (!data || !projectGraph) {
    return <main className="grid h-full place-items-center text-muted dark:text-ash">Chargement du plan du projet…</main>;
  }
  return (
    <div className="flex h-full">
      <Sidebar
        summary={data.summary}
        folders={projectGraph.folders}
        hiddenFolders={hiddenFolders}
        onToggleFolder={toggleFolder}
        onOpenSearch={openPalette}
        theme={theme}
        onToggleTheme={toggleTheme}
      />
      <main className="relative min-w-0 flex-1">
        {data.map.files.length === 0 ? (
          <p className="grid h-full place-items-center px-8 text-center text-muted dark:text-ash">
            Aucun fichier TypeScript ou JavaScript trouvé dans ce dossier.
          </p>
        ) : (
          <GraphView data={projectGraph} selected={selectedFile} hiddenFolders={hiddenFolders} theme={theme} onSelect={selectFile} />
        )}
      </main>
      {elementId !== null && <DetailPanel elementId={elementId} onOpen={open} onClose={closePanel} />}
      {paletteOpen && <CommandPalette onPick={open} onClose={() => setPaletteOpen(false)} />}
    </div>
  );
}
