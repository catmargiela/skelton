/** Right column: the selected element, what it contains, and what it is linked to. */
import { useEffect, useRef, useState } from "react";

import type { LinkedNode, NodeDetail, NodeInfo } from "../../../src/shared/api-types.ts";
import { fetchDetail } from "../api.ts";
import { kindLabel, linkLabel } from "../labels.ts";

interface DetailPanelProps {
  projet: string;
  elementId: number;
  /** Changes after each new analysis: the links may have changed. */
  revision: number;
  onOpen: (node: NodeInfo) => void;
  onClose: () => void;
}

function lines(node: NodeInfo): string {
  return node.startLine === node.endLine ? `ligne ${node.startLine}` : `lignes ${node.startLine} à ${node.endLine}`;
}

function ElementButton({ node, onOpen, note }: { node: NodeInfo; onOpen: (n: NodeInfo) => void; note?: string }) {
  const name = node.kind === "file" ? node.path : node.qualifiedName;
  return (
    <button
      type="button"
      onClick={() => onOpen(node)}
      className="flex w-full items-baseline gap-2 rounded px-1.5 py-1 text-left hover:bg-paper dark:hover:bg-film"
    >
      <span className="min-w-0 flex-1 truncate font-mono text-[13px]">{name}</span>
      <span className="shrink-0 text-xs text-muted dark:text-ash">{note ?? kindLabel(node.kind)}</span>
    </button>
  );
}

/** Links grouped by what they mean ("Appelé par", "Importe"…); supposed links say so. */
interface LinkGroupsProps {
  links: LinkedNode[];
  total: number;
  direction: "incoming" | "outgoing";
  onOpen: (n: NodeInfo) => void;
}

function LinkGroups({ links, total, direction, onOpen }: LinkGroupsProps) {
  const groups = new Map<string, LinkedNode[]>();
  for (const link of links) groups.set(link.kind, [...(groups.get(link.kind) ?? []), link]);
  const cut = total > links.length && (
    <p className="mt-2 text-sm text-muted dark:text-ash">
      Seuls les {links.length} premiers liens sur {total} sont montrés.
    </p>
  );
  const sections = [...groups.entries()].map(([kind, items]) => (
    <section key={`${direction}-${kind}`} className="mt-5">
      <h3 className="mb-1 font-semibold">
        {linkLabel(kind, direction)} <span className="font-normal text-muted dark:text-ash">({items.length})</span>
      </h3>
      <ul>
        {items.map((l) => (
          <li key={l.node.id}>
            <ElementButton node={l.node} onOpen={onOpen} note={l.inferred ? "supposé" : kindLabel(l.node.kind)} />
          </li>
        ))}
      </ul>
    </section>
  ));
  return (
    <>
      {sections}
      {cut}
    </>
  );
}

export function DetailPanel({ projet, elementId, revision, onOpen, onClose }: DetailPanelProps) {
  const [detail, setDetail] = useState<NodeDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const panel = useRef<HTMLElement>(null);
  const title = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    fetchDetail(projet, elementId, controller.signal)
      .then(setDetail)
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : String(e));
      });
    return () => controller.abort();
  }, [projet, elementId, revision]);

  const node = detail?.node.id === elementId ? detail.node : null;

  // A new element: back to the top, and keyboard focus on its name (the clicked link is gone).
  // Not when the same element is refreshed after an analysis: reading or typing goes on.
  // By file and name: the id changes when the element's own file is analysed again.
  const shown = useRef<string | null>(null);
  useEffect(() => {
    const key = node ? `${node.path}\n${node.qualifiedName}` : null;
    if (!node || shown.current === key) return;
    shown.current = key;
    panel.current?.scrollTo({ top: 0 });
    title.current?.focus();
  }, [node]);

  // Escape closes the panel, unless the search dialog is open (it handles its own Escape).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("dialog[open]")) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <aside
      ref={panel}
      aria-label="Détail de l'élément choisi"
      aria-busy={!node && !error}
      className="flex h-full w-full shrink-0 flex-col md:w-96 overflow-y-auto border-l border-rule bg-sheet px-5 py-5 dark:border-seam dark:bg-plate"
    >
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm text-muted dark:text-ash">{node ? kindLabel(node.kind) : "…"}</p>
        <button type="button" onClick={onClose} className="text-sm text-muted hover:text-ink dark:text-ash dark:hover:text-bone">
          Fermer
        </button>
      </div>
      {error && <p role="alert" className="mt-4 text-sm">{error}</p>}
      {node && detail && (
        <>
          <h2 ref={title} tabIndex={-1} className="mt-1 break-words text-xl font-bold focus-visible:outline-none">{node.kind === "file" ? node.path.split("/").pop() : node.qualifiedName}</h2>
          <p className="mt-1 break-all text-sm text-muted dark:text-ash">
            {node.path}, {node.kind === "file" ? `${node.endLine} lignes` : lines(node)}
          </p>
          {node.signature && node.kind !== "file" && (
            <pre className="mt-4 overflow-x-auto whitespace-pre-wrap rounded-md bg-paper p-3 font-mono text-[13px] leading-snug dark:bg-film">
              {node.signature}
            </pre>
          )}
          {node.doc && <p className="mt-4 max-w-prose">{node.doc}</p>}
          {detail.parent && detail.parent.kind !== "file" && (
            <section className="mt-5">
              <h3 className="mb-1 font-semibold">Fait partie de</h3>
              <ElementButton node={detail.parent} onOpen={onOpen} />
            </section>
          )}
          {detail.children.length > 0 && (
            <section className="mt-5">
              <h3 className="mb-1 font-semibold">
                Contient <span className="font-normal text-muted dark:text-ash">({detail.children.length})</span>
              </h3>
              <ul>
                {detail.children.map((c) => (
                  <li key={c.id}><ElementButton node={c} onOpen={onOpen} /></li>
                ))}
              </ul>
            </section>
          )}
          <LinkGroups links={detail.outgoing} total={detail.outgoingTotal} direction="outgoing" onOpen={onOpen} />
          <LinkGroups links={detail.incoming} total={detail.incomingTotal} direction="incoming" onOpen={onOpen} />
          {detail.incomingTotal === 0 && node.kind !== "file" && (
            <p className="mt-5 text-sm text-muted dark:text-ash">
              Rien dans le projet ne l'utilise : c'est peut-être un point d'entrée, ou du code appelé autrement.
            </p>
          )}
        </>
      )}
    </aside>
  );
}
