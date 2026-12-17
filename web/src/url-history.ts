/** Reads and writes the view state in the browser's address bar. */
import { readViewState, type ViewState, viewStateSearch } from "./url-state.ts";

export function currentViewState(): ViewState {
  return readViewState(window.location.search);
}

/**
 * Selections create a history entry (the Back button goes to the previous element);
 * hiding a folder only replaces the current one.
 */
export function writeViewState(state: ViewState, mode: "push" | "replace"): void {
  const search = viewStateSearch(state);
  if (search === window.location.search) return;
  const url = `${window.location.pathname}${search}`;
  if (mode === "push") window.history.pushState(null, "", url);
  else window.history.replaceState(null, "", url);
}
