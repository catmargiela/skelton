/** Loads one project's summary and map, and reloads them when the server analysed it again. */
import { useCallback, useEffect, useRef, useState } from "react";

import type { ProjectMap, ProjectSummary } from "../../src/shared/api-types.ts";
import { fetchMap, fetchSummary } from "./api.ts";
import { buildGraph, type ProjectGraph } from "./graph/build-graph.ts";
import { type LiveState, useLiveUpdates } from "./live-updates.ts";

export interface ProjectData {
  projet: string; // "" is the project `skelton ui` was started with
  summary: ProjectSummary;
  map: ProjectMap;
  graph: ProjectGraph;
  /** Counts reloads of the same project after changes on disk. */
  revision: number;
}

interface Loaded {
  data: ProjectData | null;
  error: string | null;
  live: LiveState;
}

export function useProjectData(projet: string): Loaded {
  const [data, setData] = useState<ProjectData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const current = useRef<ProjectData | null>(null);
  current.current = data;
  const request = useRef(0); // only the latest load may land

  /** Resolves to false when it failed (a failed reload keeps the map shown so far). */
  const load = useCallback((reload: boolean): Promise<boolean> => {
    const id = ++request.current;
    const previous = reload && current.current?.projet === projet ? current.current : null;
    if (!reload) setError(null);
    return Promise.all([fetchSummary(projet), fetchMap(projet)])
      .then(([summary, map]) => {
        if (id !== request.current) return true;
        // After a change, files keep their place on the map; only new ones need one.
        const graph = buildGraph(map, previous?.graph);
        setData({ projet, summary, map, graph, revision: previous ? previous.revision + 1 : 0 });
        return true;
      })
      .catch((e: unknown) => {
        if (id === request.current && !previous) setError(e instanceof Error ? e.message : String(e));
        return false;
      });
  }, [projet]);

  useEffect(() => {
    void load(false);
    return () => {
      request.current += 1; // a late answer for this project must not land on the next one
    };
  }, [load]);
  const live = useLiveUpdates(projet, () => load(true));

  // While another project loads, the previous one is not shown as if it were the new one.
  return { data: data?.projet === projet ? data : null, error, live };
}
