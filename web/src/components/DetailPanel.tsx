/** Right column: the selected element, what it contains, and what it is linked to. */
import { useEffect, useState } from "react";

import type { LinkedNode, NodeDetail, NodeInfo } from "../../../src/shared/api-types.ts";
import { fetchDetail } from "../api.ts";
import { kindLabel, linkLabel } from "../labels.ts";

interface DetailPanelProps {
  elementId: number;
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
function LinkGroups({ links, direction, onOpen }: { links: LinkedNode[]; direction: "incoming" | "outgoing"; onOpen: (n: NodeInfo) => void }) {
  const groups = new Map<string, LinkedNode[]>();
  for (const link of links) groups.set(link.kind, [...(groups.get(link.kind) ?? []), link]);
  return [...groups.entries()].map(([kind, items]) => (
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
}

export function DetailPanel({ elementId, onOpen, onClose }: DetailPanelProps) {
  const [detail, setDetail] = useState<NodeDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    fetchDetail(elementId, controller.signal)
      .then(setDetail)
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : String(e));
      });
    return () => controller.abort();
  }, [elementId]);

  const node = detail?.node.id === elementId ? detail.node : null;
  return (
    <aside
      aria-label="Détail de l'élément choisi"
      className="flex h-full w-96 shrink-0 flex-col overflow-y-auto border-l border-rule bg-sheet px-5 py-5 dark:border-seam dark:bg-plate"
    >
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm text-muted dark:text-ash">{node ? kindLabel(node.kind) : "…"}</p>
        <button type="button" onClick={onClose} className="text-sm text-muted hover:text-ink dark:text-ash dark:hover:text-bone">
          Fermer
        </button>
      </div>
      {error && <p className="mt-4 text-sm">{error}</p>}
      {node && detail && (
        <>
          <h2 className="mt-1 break-words text-xl font-bold">{node.kind === "file" ? node.path.split("/").pop() : node.qualifiedName}</h2>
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
          <LinkGroups links={detail.outgoing} direction="outgoing" onOpen={onOpen} />
          <LinkGroups links={detail.incoming} direction="incoming" onOpen={onOpen} />
          {detail.incoming.length === 0 && node.kind !== "file" && (
            <p className="mt-5 text-sm text-muted dark:text-ash">
              Rien dans le projet ne l'utilise : c'est peut-être un point d'entrée, ou du code appelé autrement.
            </p>
          )}
        </>
      )}
    </aside>
  );
}
