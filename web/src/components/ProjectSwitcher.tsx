/**
 * Top of the sidebar: the current project, and a list to switch, add or forget projects.
 * Adding analyses the folder first, which can take a few seconds on a big project.
 */
import { useEffect, useId, useState } from "react";

import type { ProjectEntry } from "../../../src/shared/api-types.ts";
import { addProject, fetchProjects, forgetProject } from "../api.ts";

interface ProjectSwitcherProps {
  current: string;
  onSwitch: (id: string) => void;
}

const STATE_NOTE: Record<ProjectEntry["state"], string | null> = {
  ok: null,
  missing: "dossier introuvable",
  "not-indexed": "pas encore analysé",
};

function AddProjectForm({ onAdded }: { onAdded: (p: ProjectEntry) => void }) {
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputId = useId();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!path.trim() || busy) return;
    setBusy(true);
    setError(null);
    addProject(path)
      .then((p) => {
        setPath("");
        onAdded(p);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setBusy(false));
  };
  return (
    <form onSubmit={submit} className="mt-3 border-t border-rule pt-3 dark:border-seam">
      <label htmlFor={inputId} className="text-sm font-semibold">Ajouter un projet</label>
      <input
        id={inputId}
        value={path}
        onChange={(e) => setPath(e.target.value)}
        placeholder="C:\Users\moi\mon-projet"
        className="mt-1 w-full rounded border border-rule bg-paper px-2 py-1.5 font-mono text-[13px] dark:border-seam dark:bg-film"
      />
      <button
        type="submit"
        disabled={busy || !path.trim()}
        className="mt-2 rounded bg-glow px-3 py-1.5 text-sm font-semibold text-sheet disabled:opacity-50 dark:bg-lightbox dark:text-film"
      >
        {busy ? "Analyse en cours…" : "Analyser et ajouter"}
      </button>
      <p role="status" className="mt-2 text-sm">{error}</p>
    </form>
  );
}

export function ProjectSwitcher({ current, onSwitch }: ProjectSwitcherProps) {
  const [open, setOpen] = useState(false);
  const [projects, setProjects] = useState<ProjectEntry[]>([]);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    fetchProjects()
      .then((list) => {
        if (!cancelled) setProjects(list);
      })
      .catch(() => {
        if (!cancelled) setProjects([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  // "" stands for the project `skelton ui` opened; the address stays short for it.
  const currentId = current || projects.find((p) => p.isDefault)?.id;
  const forget = (id: string) => {
    void forgetProject(id).then(() => setProjects((list) => list.filter((p) => p.id !== id)));
  };

  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((o) => !o)}
        className="text-sm text-muted underline-offset-4 hover:underline dark:text-ash"
      >
        {open ? "Fermer la liste des projets" : "Changer de projet"}
      </button>
      {open && (
        <div id={listId} className="mt-2 rounded-md border border-rule p-3 dark:border-seam">
          <ul className="space-y-1">
            {projects.map((p) => (
              <li key={p.id} className="flex items-baseline gap-2">
                <button
                  type="button"
                  disabled={p.state !== "ok"}
                  aria-current={p.id === currentId ? "true" : undefined}
                  onClick={() => {
                    onSwitch(p.isDefault ? "" : p.id);
                    setOpen(false);
                  }}
                  title={p.root}
                  className={`min-w-0 flex-1 truncate text-left disabled:opacity-50 ${p.id === currentId ? "font-bold" : "hover:underline"}`}
                >
                  {p.name}
                  {STATE_NOTE[p.state] && <span className="ml-1 text-xs font-normal text-muted dark:text-ash">({STATE_NOTE[p.state]})</span>}
                </button>
                {!p.isDefault && p.id !== currentId && (
                  <button
                    type="button"
                    onClick={() => forget(p.id)}
                    title="Le retire de cette liste ; rien n'est supprimé sur le disque"
                    className="shrink-0 text-xs text-muted hover:underline dark:text-ash"
                  >
                    Retirer
                  </button>
                )}
              </li>
            ))}
          </ul>
          <AddProjectForm
            onAdded={(p) => {
              onSwitch(p.id);
              setOpen(false);
            }}
          />
        </div>
      )}
    </div>
  );
}
