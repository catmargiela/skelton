/** Loads one project's summary and map; "" is the project `skelton ui` was started with. */
import { useEffect, useState } from "react";

import type { ProjectMap, ProjectSummary } from "../../src/shared/api-types.ts";
import { fetchMap, fetchSummary } from "./api.ts";
import { buildGraph, type ProjectGraph } from "./graph/build-graph.ts";

export interface ProjectData {
  projet: string;
  summary: ProjectSummary;
  map: ProjectMap;
  graph: ProjectGraph;
}

export function useProjectData(projet: string): { data: ProjectData | null; error: string | null } {
  const [data, setData] = useState<ProjectData | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setError(null);
    Promise.all([fetchSummary(projet), fetchMap(projet)])
      .then(([summary, map]) => {
        if (!cancelled) setData({ projet, summary, map, graph: buildGraph(map) });
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [projet]);
  // While another project loads, the previous one is not shown as if it were the new one.
  return { data: data?.projet === projet ? data : null, error };
}
