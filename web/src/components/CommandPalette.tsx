/**
 * Ctrl+K: find any file or symbol by name or by words of its name.
 * A native modal <dialog>: the browser keeps focus inside it and closes it with Escape.
 */
import { useEffect, useRef, useState } from "react";

import type { NodeInfo } from "../../../src/shared/api-types.ts";
import { searchElements } from "../api.ts";
import { kindLabel } from "../labels.ts";

interface CommandPaletteProps {
  projet: string;
  onPick: (node: NodeInfo) => void;
  onClose: () => void;
}

/** Results always belong to the query that produced them, so Enter never opens a stale one. */
interface Answer {
  query: string;
  results: NodeInfo[];
  error: string | null;
}

interface Search {
  results: NodeInfo[];
  error: string | null;
  pending: boolean; // the shown query has no answer yet
}

function useSearch(projet: string, query: string): Search {
  const [answer, setAnswer] = useState<Answer>({ query: "", results: [], error: null });
  useEffect(() => {
    const q = query.trim();
    if (!q) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      searchElements(projet, q, controller.signal)
        .then((results) => setAnswer({ query, results, error: null }))
        .catch((e: unknown) => {
          if (!controller.signal.aborted) setAnswer({ query, results: [], error: e instanceof Error ? e.message : String(e) });
        });
    }, 120); // waits for a short pause in typing
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [projet, query]);
  if (answer.query === query) return { results: answer.results, error: answer.error, pending: false };
  return { results: [], error: null, pending: query.trim() !== "" };
}

function statusText(query: string, search: Search): string {
  if (!query.trim()) return "« user service » trouve UserService. Flèches pour choisir, Entrée pour ouvrir, Échap pour fermer.";
  if (search.error) return search.error;
  if (search.pending) return "Recherche…";
  if (search.results.length === 0) return "Aucun élément ne porte ce nom. Essaie un mot plus court.";
  return `${search.results.length} résultat${search.results.length > 1 ? "s" : ""}.`;
}

export function CommandPalette({ projet, onPick, onClose }: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const search = useSearch(projet, query);
  const { results } = search;

  // Opens as a modal; gives focus back to where it was when it closes.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.showModal();
    return () => previous?.focus();
  }, []);

  useEffect(() => setActive(0), [results]);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active, results]);

  const pick = (node: NodeInfo | undefined) => {
    if (node) onPick(node);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") setActive((i) => Math.min(i + 1, results.length - 1));
    else if (e.key === "ArrowUp") setActive((i) => Math.max(i - 1, 0));
    else if (e.key === "Enter") pick(results[active]);
    else return;
    e.preventDefault();
  };

  const activeId = results[active] ? `resultat-${results[active].id}` : undefined;
  return (
    <dialog
      ref={dialog}
      aria-label="Chercher un élément"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialog.current) onClose(); // click on the backdrop
      }}
      className="mx-auto mt-[12vh] w-full max-w-xl overflow-hidden rounded-lg border border-rule bg-sheet p-0 text-ink shadow-xl backdrop:bg-ink/30 dark:border-seam dark:bg-plate dark:text-bone dark:backdrop:bg-black/50"
    >
      <input
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Nom d'une fonction, d'une classe, d'un fichier…"
        role="combobox"
        aria-label="Recherche"
        aria-expanded={results.length > 0}
        aria-autocomplete="list"
        aria-controls="resultats"
        aria-activedescendant={activeId}
        className="w-full border-b border-rule bg-transparent px-4 py-3 text-lg placeholder:text-muted focus-visible:outline-offset-[-2px] dark:border-seam dark:placeholder:text-ash"
      />
      <ul ref={list} id="resultats" role="listbox" aria-label="Résultats" className="max-h-[50vh] overflow-y-auto py-1">
        {results.map((node, i) => (
          <li
            key={node.id}
            id={`resultat-${node.id}`}
            role="option"
            aria-selected={i === active}
            onMouseEnter={() => setActive(i)}
            onClick={() => pick(node)}
            className={`cursor-pointer px-4 py-2 ${i === active ? "bg-paper dark:bg-film" : ""}`}
          >
            <div className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate font-mono text-[14px]">{node.kind === "file" ? node.path : node.qualifiedName}</span>
              <span className="shrink-0 text-xs text-muted dark:text-ash">{kindLabel(node.kind)}</span>
            </div>
            {node.kind !== "file" && <div className="truncate text-xs text-muted dark:text-ash">{node.path}</div>}
          </li>
        ))}
      </ul>
      <p role="status" className="px-4 py-3 text-sm text-muted dark:text-ash">
        {statusText(query, search)}
      </p>
    </dialog>
  );
}
