/** Follows the server's analyses of one project as they happen (see /api/evenements). */
import { useEffect, useRef, useState } from "react";

import { liveUpdatesUrl } from "./api.ts";

export type LiveState =
  | { kind: "watching" }
  | { kind: "analysing" }
  | { kind: "updated"; files: number; at: Date }
  | { kind: "problem"; message: string }
  | { kind: "offline" };

interface Finished {
  change: boolean;
  fichiers: number;
}

/** `onChanged` runs after each analysis that changed the map. */
export function useLiveUpdates(projet: string, onChanged: () => void): LiveState {
  const [state, setState] = useState<LiveState>({ kind: "watching" });
  const changed = useRef(onChanged);
  changed.current = onChanged;
  useEffect(() => {
    setState({ kind: "watching" });
    const source = new EventSource(liveUpdatesUrl(projet));
    source.addEventListener("open", () => setState((s) => (s.kind === "offline" ? { kind: "watching" } : s)));
    source.addEventListener("analyse", () => setState({ kind: "analysing" }));
    source.addEventListener("analyse-finie", (event) => {
      const data = JSON.parse((event as MessageEvent<string>).data) as Finished;
      if (!data.change) return setState({ kind: "watching" });
      setState({ kind: "updated", files: data.fichiers, at: new Date() });
      changed.current();
    });
    source.addEventListener("probleme", (event) => {
      setState({ kind: "problem", message: (JSON.parse((event as MessageEvent<string>).data) as { message: string }).message });
    });
    // The browser retries by itself; meanwhile, say the map may be out of date.
    source.addEventListener("error", () => setState({ kind: "offline" }));
    return () => source.close();
  }, [projet]);
  return state;
}
