/**
 * The map: one dot per file, one line per import. Sigma draws it with WebGL; ForceAtlas2
 * (in a worker, so the page stays responsive) pulls files that import each other together.
 */
import FA2Layout from "graphology-layout-forceatlas2/worker";
import { inferSettings } from "graphology-layout-forceatlas2";
import Sigma from "sigma";
import type { EdgeDisplayData, NodeDisplayData } from "sigma/types";
import { useEffect, useRef } from "react";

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

export function GraphView({ data, selected, hiddenFolders, theme, onSelect }: GraphViewProps) {
  const container = useRef<HTMLDivElement>(null);
  const sigma = useRef<MapSigma | null>(null);
  const view = useRef<View>({ selected, neighbours: new Set(), hiddenFolders, theme });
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
    instance.on("clickStage", () => select.current(null));
    sigma.current = instance;

    const layout = new FA2Layout(graph, { settings: { ...inferSettings(graph), barnesHutOptimize: graph.order > 1500 } });
    layout.start();
    const timer = window.setTimeout(() => layout.stop(), layoutDuration(graph.order));
    return () => {
      window.clearTimeout(timer);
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

  // The camera moves only when the selection changes, not when a folder is hidden or the theme switches.
  useEffect(() => {
    const instance = sigma.current;
    if (!instance || !selected || !data.graph.hasNode(selected)) return;
    const point = instance.getNodeDisplayData(selected);
    if (!point) return;
    const camera = instance.getCamera();
    const duration = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 450;
    void camera.animate({ x: point.x, y: point.y, ratio: Math.min(camera.getState().ratio, 0.6) }, { duration });
  }, [data, selected]);

  return (
    <div
      ref={container}
      className="radiograph absolute inset-0"
      role="img"
      aria-label="Carte des fichiers du projet et de leurs imports"
    />
  );
}
