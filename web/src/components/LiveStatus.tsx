/** One line under the project name: is the map following the files on disk? */
import type { LiveState } from "../live-updates.ts";

function text(state: LiveState): string {
  switch (state.kind) {
    case "watching":
      return "Suit les changements de fichiers";
    case "analysing":
      return "Analyse des changements…";
    case "updated": {
      const time = state.at.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
      return `Mis à jour à ${time} (${state.files} fichier${state.files > 1 ? "s" : ""})`;
    }
    case "problem":
      return `Mise à jour automatique arrêtée : ${state.message}`;
    case "offline":
      return "skelton ne répond plus : relance « skelton ui » pour voir les changements";
  }
}

export function LiveStatus({ state }: { state: LiveState }) {
  const healthy = state.kind !== "problem" && state.kind !== "offline";
  return (
    // Only trouble is announced to screen readers: every save would otherwise be read out twice.
    <p aria-live={healthy ? "off" : "polite"} className="mt-1 flex items-start gap-2 text-sm text-muted dark:text-ash">
      <span
        aria-hidden="true"
        className={`mt-1.5 size-2 shrink-0 rounded-full ${
          healthy ? "bg-glow dark:bg-lightbox" : "border border-muted dark:border-ash"
        } ${state.kind === "analysing" ? "motion-safe:animate-pulse" : ""}`}
      />
      <span>{text(state)}</span>
    </p>
  );
}
