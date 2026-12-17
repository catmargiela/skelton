/** Ctrl+K: find any file or symbol by name or by words of its name. */
import { useEffect, useRef, useState } from "react";

import type { NodeInfo } from "../../../src/shared/api-types.ts";
import { searchElements } from "../api.ts";
import { kindLabel } from "../labels.ts";

interface CommandPaletteProps {
  onPick: (node: NodeInfo) => void;
  onClose: () => void;
}

export function CommandPalette({ onPick, onClose }: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<NodeInfo[]>([]);
  const [active, setActive] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => input.current?.focus(), []);

  // Waits for a short pause in typing, and drops answers to older queries.
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      if (!query.trim()) {
        setResults([]);
        return;
      }
      searchElements(query, controller.signal)
        .then((r) => {
          setResults(r);
          setActive(0);
          setError(null);
        })
        .catch((e: unknown) => {
          if (!controller.signal.aborted) setError(e instanceof Error ? e.message : String(e));
        });
    }, 120);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  const pick = (node: NodeInfo | undefined) => {
    if (node) onPick(node);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") setActive((i) => Math.min(i + 1, results.length - 1));
    else if (e.key === "ArrowUp") setActive((i) => Math.max(i - 1, 0));
    else if (e.key === "Enter") pick(results[active]);
    else if (e.key === "Escape") onClose();
    else return;
    e.preventDefault();
  };

  return (
    <div className="fixed inset-0 z-20 flex items-start justify-center bg-ink/30 px-4 pt-[12vh] dark:bg-black/50" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Chercher un élément"
        className="w-full max-w-xl overflow-hidden rounded-lg border border-rule bg-sheet shadow-xl dark:border-seam dark:bg-plate"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <input
          ref={input}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Nom d'une fonction, d'une classe, d'un fichier…"
          aria-label="Recherche"
          aria-controls="resultats"
          aria-activedescendant={results[active] ? `resultat-${results[active].id}` : undefined}
          className="w-full border-b border-rule bg-transparent px-4 py-3 text-lg outline-none placeholder:text-muted dark:border-seam dark:placeholder:text-ash"
        />
        <ul id="resultats" role="listbox" className="max-h-[50vh] overflow-y-auto py-1">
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
        {error && <p className="px-4 py-3 text-sm">{error}</p>}
        {!error && query.trim() && results.length === 0 && (
          <p className="px-4 py-3 text-sm text-muted dark:text-ash">Aucun élément ne porte ce nom. Essaie un mot plus court.</p>
        )}
        {!query.trim() && (
          <p className="px-4 py-3 text-sm text-muted dark:text-ash">
            « user service » trouve UserService. Flèches pour choisir, Entrée pour ouvrir, Échap pour fermer.
          </p>
        )}
      </div>
    </div>
  );
}
