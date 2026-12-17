/** Follows the server's analyses of one project as they happen (see /api/evenements). */
import { useEffect, useRef, useState } from "react";

import { liveUpdatesUrl } from "./api.ts";

export type LiveState =
  | { kind: "watching" }
  | { kind: "analysing" }
  | { kind: "updated"; files: number; at: Date }
  | { kind: "problem"; message: string }
  | { kind: "offline" };

/** The event's data as an object, or null when it is not readable JSON. */
function payload(event: Event): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(String((event as MessageEvent).data));
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * `reload` runs after each analysis that changed the map, and after a lost connection comes
 * back (changes may have been missed); it resolves to false when the map could not be reloaded.
 */
export function useLiveUpdates(projet: string, reload: () => Promise<boolean>): LiveState {
  const [state, setState] = useState<LiveState>({ kind: "watching" });
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  useEffect(() => {
    let lost = false;
    const refresh = (files: number) =>
      reloadRef.current().then((ok) =>
        setState(ok ? { kind: "updated", files, at: new Date() }
                    : { kind: "problem", message: "le plan n'a pas pu être rechargé" }),
      );
    setState({ kind: "watching" });
    const source = new EventSource(liveUpdatesUrl(projet));
    source.addEventListener("open", () => {
      if (!lost) return;
      lost = false;
      setState({ kind: "watching" });
      void reloadRef.current();
    });
    source.addEventListener("analyse", () => setState({ kind: "analysing" }));
    source.addEventListener("analyse-finie", (event) => {
      const data = payload(event);
      if (data?.["change"] !== true) return setState({ kind: "watching" });
      void refresh(typeof data["fichiers"] === "number" ? data["fichiers"] : 0);
    });
    source.addEventListener("probleme", (event) => {
      const message = payload(event)?.["message"];
      setState({ kind: "problem", message: typeof message === "string" ? message : "erreur inconnue" });
    });
    // The browser retries by itself; meanwhile, say the map may be out of date.
    source.addEventListener("error", () => {
      lost = true;
      setState({ kind: "offline" });
    });
    return () => source.close();
  }, [projet]);
  return state;
}
