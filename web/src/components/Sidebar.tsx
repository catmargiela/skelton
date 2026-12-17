/** Left column: the project, what it contains, and the folder colours (click to hide a folder). */
import type { ProjectSummary } from "../../../src/shared/api-types.ts";
import type { Folder } from "../graph/folders.ts";
import type { LiveState } from "../live-updates.ts";
import { formatCount, kindLabel } from "../labels.ts";
import type { Theme } from "../theme.ts";
import { LiveStatus } from "./LiveStatus.tsx";
import { ProjectSwitcher } from "./ProjectSwitcher.tsx";

interface SidebarProps {
  projet: string;
  onSwitchProject: (id: string) => void;
  summary: ProjectSummary;
  folders: Folder[];
  hiddenFolders: ReadonlySet<string>;
  onToggleFolder: (name: string) => void;
  onOpenSearch: () => void;
  theme: Theme;
  onToggleTheme: () => void;
  live: LiveState;
}

const SHOWN_FOLDERS = 14;
const KIND_ORDER = ["class", "function", "method", "interface", "type", "enum", "variable", "namespace"];

function indexedLabel(iso: string | null): string {
  if (!iso) return "jamais analysé";
  return `analysé le ${new Date(iso).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" })}`;
}

export function Sidebar(props: SidebarProps) {
  const { summary, folders, hiddenFolders } = props;
  const inferred = summary.confidence["INFERRED"] ?? 0;
  const totalLinks = Object.values(summary.links).reduce((a, b) => a + b, 0);
  return (
    <aside className="flex h-full w-full shrink-0 md:w-72 flex-col gap-6 overflow-y-auto border-r border-rule bg-sheet px-5 py-5 dark:border-seam dark:bg-plate">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">{summary.name}</h1>
        <p className="mt-1 text-sm text-muted dark:text-ash">{indexedLabel(summary.indexedAt)}</p>
        <LiveStatus state={props.live} />
        <div className="mt-2">
          <ProjectSwitcher current={props.projet} onSwitch={props.onSwitchProject} />
        </div>
      </header>

      <button
        type="button"
        onClick={props.onOpenSearch}
        className="flex items-center justify-between rounded-md border border-rule px-3 py-2 text-left text-muted hover:border-glow hover:text-ink dark:border-seam dark:text-ash dark:hover:border-lightbox dark:hover:text-bone"
      >
        <span>Chercher un élément</span>
        <kbd className="font-mono text-xs">Ctrl K</kbd>
      </button>

      <section aria-labelledby="contenu">
        <h2 id="contenu" className="mb-2 font-semibold">Ce que contient le projet</h2>
        <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-sm">
          <dt>{kindLabel("file", summary.files)}</dt>
          <dd className="text-right tabular-nums">{formatCount(summary.files)}</dd>
          {KIND_ORDER.filter((k) => summary.symbols[k]).map((k) => (
            <div key={k} className="contents">
              <dt>{kindLabel(k, summary.symbols[k])}</dt>
              <dd className="text-right tabular-nums">{formatCount(summary.symbols[k] ?? 0)}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-sm text-muted dark:text-ash">
          {formatCount(totalLinks)} lien{totalLinks > 1 ? "s" : ""}, dont {formatCount(inferred)}{" "}
          {inferred > 1 ? "supposés" : "supposé"} plutôt que lu{inferred > 1 ? "s" : ""} dans le code.
        </p>
      </section>

      <section aria-labelledby="dossiers">
        <h2 id="dossiers" className="mb-2 font-semibold">Dossiers</h2>
        <ul className="space-y-0.5 text-sm">
          {folders.slice(0, SHOWN_FOLDERS).map((f) => {
            const hidden = hiddenFolders.has(f.name);
            return (
              <li key={f.name}>
                <button
                  type="button"
                  aria-pressed={!hidden}
                  title={hidden ? "Afficher ce dossier" : "Masquer ce dossier"}
                  onClick={() => props.onToggleFolder(f.name)}
                  className={`flex w-full items-center gap-2 rounded px-1.5 py-1 text-left hover:bg-paper dark:hover:bg-film ${hidden ? "opacity-40" : ""}`}
                >
                  <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: f.color }} />
                  <span className="min-w-0 flex-1 truncate">{f.name}</span>
                  <span className="tabular-nums text-muted dark:text-ash">{formatCount(f.files)}</span>
                </button>
              </li>
            );
          })}
        </ul>
        {folders.length > SHOWN_FOLDERS && (
          <p className="mt-1 text-sm text-muted dark:text-ash">
            et {folders.length - SHOWN_FOLDERS} autres dossiers, en gris sur la carte.
          </p>
        )}
      </section>

      <button
        type="button"
        onClick={props.onToggleTheme}
        className="mt-auto self-start text-sm text-muted underline-offset-4 hover:underline dark:text-ash"
      >
        {props.theme === "dark" ? "Passer en mode clair" : "Passer en mode sombre"}
      </button>
    </aside>
  );
}
