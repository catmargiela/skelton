/**
 * The map: one dot per file, one line per import. Sigma draws it with WebGL; ForceAtlas2
 * (in a worker, so the page stays responsive) pulls files that import each other together.
 */
import FA2Layout from "graphology-layout-forceatlas2/worker";
import { inferSettings } from "graphology-layout-forceatlas2";
import Sigma from "sigma";
import type { CameraState, EdgeDisplayData, NodeDisplayData } from "sigma/types";
import { useEffect, useId, useRef } from "react";

import type { Theme } from "../theme.ts";
import type { FileAttributes, LinkAttributes, ProjectGraph } from "./build-graph.ts";

type MapSigma = Sigma<FileAttributes, LinkAttributes>;

export interface GraphViewProps {
  data: ProjectGraph;
  selected: string | null;        // file node key
  hiddenFolders: ReadonlySet<string>;
  theme: Theme;
  onSelect: (key: string | null) => void;
}

const PALETTE = {
  light: { label: "#1b2a2f", faded: "#d3dad8", edge: "rgba(27,42,47,0.13)", focus: "#0a6f91" },
  dark: { label: "#dde6e3", faded: "#1d3139", edge: "rgba(221,230,227,0.10)", focus: "#5cc8e8" },
};

/** Long enough to settle, short enough not to keep the fan running: grows with the project. */
function layoutDuration(order: number): number {
  return Math.min(2000 + order * 0.6, 12000);
}

interface View {
  selected: string | null;
  neighbours: Set<string>;
  hiddenFolders: ReadonlySet<string>;
  theme: Theme;
}

function focusOn(instance: Sigma<FileAttributes, LinkAttributes>, key: string): void {
  const point = instance.getNodeDisplayData(key);
  if (!point) return;
  const camera = instance.getCamera();
  const duration = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 450;
  void camera.animate({ x: point.x, y: point.y, ratio: Math.min(camera.getState().ratio, 0.6) }, { duration });
}

const PAN_STEP = 0.1; // share of the visible area per arrow press

/**
 * Keyboard use of the map. Returns true when the key did something.
 * N / P walk through the files linked to the selection (or start from the biggest file).
 */
function handleMapKey(
  key: string,
  instance: Sigma<FileAttributes, LinkAttributes>,
  data: ProjectGraph,
  v: View,
  walk: Walk,
  onSelect: (key: string | null) => void,
): boolean {
  const camera = instance.getCamera();
  const state = camera.getState();
  const step = PAN_STEP * state.ratio;
  const duration = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 150;
  const moves: Record<string, Partial<typeof state>> = {
    ArrowLeft: { x: state.x - step },
    ArrowRight: { x: state.x + step },
    ArrowUp: { y: state.y + step },
    ArrowDown: { y: state.y - step },
  };
  const move = moves[key];
  if (move) {
    void camera.animate(move, { duration });
    return true;
  }
  if (key === "+" || key === "=") void camera.zoomIn({ duration });
  else if (key === "-") void camera.zoomOut({ duration });
  else if (key === "0") void camera.reset({ duration });
  else if (key === "n" || key === "p") onSelect(nextFile(data, v, walk, key === "p" ? -1 : 1));
  else if (key === "Enter" && v.selected === null) onSelect(nextFile(data, v, walk, 1));
  else return false;
  return true;
}

/** Going through the files linked to one file (the anchor) with N / P, one after the other. */
interface Walk {
  anchor: string | null;
  index: number;
  current: string | null;
}

function nextFile(data: ProjectGraph, v: View, walk: Walk, direction: 1 | -1): string | null {
  const { graph } = data;
  const visible = (n: string) => !v.hiddenFolders.has(graph.getNodeAttribute(n, "folder"));
  if (v.selected === null || !graph.hasNode(v.selected)) {
    let best: string | null = null;
    graph.forEachNode((n, a) => {
      if (visible(n) && (best === null || a.size > graph.getNodeAttribute(best, "size"))) best = n;
    });
    return best;
  }
  // Still on the file the last N / P chose: keep going around the same anchor.
  if (walk.current !== v.selected || walk.anchor === null || !graph.hasNode(walk.anchor)) {
    walk.anchor = v.selected;
    walk.index = direction === 1 ? -1 : 0;
  }
  const linked = graph.neighbors(walk.anchor).filter(visible).sort((a, b) =>
    graph.getNodeAttribute(a, "path").localeCompare(graph.getNodeAttribute(b, "path")),
  );
  if (linked.length === 0) return v.selected;
  walk.index = (walk.index + direction + linked.length) % linked.length;
  walk.current = linked[walk.index] ?? null;
  return walk.current;
}

export function GraphView({ data, selected, hiddenFolders, theme, onSelect }: GraphViewProps) {
  const container = useRef<HTMLDivElement>(null);
  const sigma = useRef<MapSigma | null>(null);
  const view = useRef<View>({ selected, neighbours: new Set(), hiddenFolders, theme });
  const walk = useRef<Walk>({ anchor: null, index: -1, current: null });
  // Kept across reloads of the same project, so an update on disk does not move the view.
  const camera = useRef<CameraState | null>(null);
  const focused = useRef<string | null>(null); // path of the file the camera last went to
  const select = useRef(onSelect);
  select.current = onSelect;

  // One Sigma instance per project graph.
  useEffect(() => {
    if (!container.current) return;
    const { graph } = data;
    const nodeReducer = (key: string, display: NodeDisplayData): Partial<NodeDisplayData> => {
      const v = view.current;
      const colors = PALETTE[v.theme];
      const attrs = graph.getNodeAttributes(key);
      const result: Partial<NodeDisplayData> = { ...display, labelColor: colors.label };
      if (v.hiddenFolders.has(attrs.folder)) return { ...result, visibility: "hidden", labelVisibility: "hidden" };
      if (v.selected === null) return result;
      if (key === v.selected) {
        return { ...result, color: colors.focus, labelVisibility: "visible", zIndex: 2, size: display.size * 1.6 };
      }
      if (v.neighbours.has(key)) return { ...result, labelVisibility: "visible", zIndex: 1 };
      return { ...result, color: colors.faded, labelVisibility: "hidden", zIndex: 0 };
    };
    const edgeReducer = (key: string, display: EdgeDisplayData): Partial<EdgeDisplayData> => {
      const v = view.current;
      const colors = PALETTE[v.theme];
      const [s, t] = graph.extremities(key);
      const folderOf = (n: string) => graph.getNodeAttribute(n, "folder");
      if (v.hiddenFolders.has(folderOf(s)) || v.hiddenFolders.has(folderOf(t))) return { ...display, visibility: "hidden" };
      const inferred = graph.getEdgeAttribute(key, "inferred");
      if (v.selected === null) return { ...display, color: colors.edge, opacity: inferred ? 0.5 : 1 };
      if (s === v.selected || t === v.selected) return { ...display, color: colors.focus, size: 1.6, zIndex: 1 };
      return { ...display, visibility: "hidden" };
    };
    const instance: MapSigma = new Sigma<FileAttributes, LinkAttributes>(graph, container.current, {
      nodeReducer,
      edgeReducer,
      settings: { labelDensity: 0.6, labelRenderedSizeThreshold: 7, hideEdgesOnMove: graph.size > 20000, minCameraRatio: 0.02, maxCameraRatio: 4 },
    });
    instance.on("clickNode", ({ node }) => select.current(node));
    // The map area also changes size without the window resizing (phone panel opening).
    const resizer = new ResizeObserver(() => {
      instance.resize();
      instance.refresh();
    });
    resizer.observe(container.current);
    instance.on("clickStage", () => select.current(null));
    sigma.current = instance;

    // A reload keeps every file and the view in place, unless the previous layout was cut short
    // (then positions are half-way and the view is not worth keeping): a full layout again.
    const continuing = data.carried && camera.current !== null;
    if (continuing && camera.current) instance.getCamera().setState(camera.current);
    let settled = false;
    const duration = continuing
      ? data.added > 0 ? Math.min(1500, layoutDuration(graph.order)) : 0
      : layoutDuration(graph.order);
    const layout = new FA2Layout(graph, { settings: { ...inferSettings(graph), barnesHutOptimize: graph.order > 1500 } });
    if (duration > 0) layout.start();
    const timer = window.setTimeout(() => {
      layout.stop();
      settled = true;
      // Files kept moving while the layout ran: centre the selection again where it ended up.
      const selected = view.current.selected;
      if (selected && !continuing) focusOn(instance, selected);
    }, duration);
    return () => {
      camera.current = settled ? instance.getCamera().getState() : null;
      window.clearTimeout(timer);
      resizer.disconnect();
      layout.kill();
      instance.kill();
      sigma.current = null;
    };
  }, [data]);

  // Selection, hidden folders and theme only change how things are drawn.
  useEffect(() => {
    const neighbours = new Set<string>();
    if (selected && data.graph.hasNode(selected)) data.graph.forEachNeighbor(selected, (n) => neighbours.add(n));
    view.current = { selected, neighbours, hiddenFolders, theme };
    sigma.current?.refresh();
  }, [data, selected, hiddenFolders, theme]);

  // The camera moves only when another file is selected (or another project opened), not when a
  // folder is hidden, the theme switches, or the files are analysed again.
  useEffect(() => {
    const instance = sigma.current;
    const path = selected && data.graph.hasNode(selected) ? data.graph.getNodeAttribute(selected, "path") : null;
    if (!instance) return;
    if (selected && path && (path !== focused.current || !data.carried)) focusOn(instance, selected);
    focused.current = path;
  }, [data, selected]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const instance = sigma.current;
    // Ctrl / Cmd / Alt combinations belong to the browser (zoom, Back, print…).
    if (!instance || e.ctrlKey || e.metaKey || e.altKey) return;
    if (handleMapKey(e.key.length === 1 ? e.key.toLowerCase() : e.key, instance, data, view.current, walk.current, select.current)) e.preventDefault();
  };

  const help = useId();
  return (
    <>
      <div
        ref={container}
        tabIndex={0}
        onKeyDown={onKeyDown}
        className="radiograph absolute inset-0 focus-visible:outline-offset-[-3px]"
        role="application"
        aria-roledescription="carte"
        aria-label="Carte des fichiers du projet et de leurs imports"
        aria-describedby={help}
      />
      <p id={help} className="sr-only">
        Flèches : déplacer la carte. Plus et moins : zoomer. Zéro : tout voir. N et P : passer d'un fichier lié au suivant ou au précédent.
        Entrée sur la carte sans sélection : choisir le fichier le plus important.
      </p>
    </>
  );
}
