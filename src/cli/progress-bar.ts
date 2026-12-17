/**
 * One terminal line that follows the analysis: "Lecture des fichiers  [██████░░░░]  412 / 835".
 * Only on a real terminal: in a log file or a pipe, nothing is drawn.
 */
import type { IndexProgress } from "../core/indexer.ts";

const WIDTH = 24;
const REDRAW_MS = 80;
const number = new Intl.NumberFormat("fr-FR");

/** The text of the line for one progress report (no terminal codes: tested as is). */
export function progressText({ phase, done, total }: IndexProgress): string {
  if (phase === "scan") return `Recherche des fichiers… ${number.format(total)} trouvés`;
  if (phase === "save") return "Enregistrement du plan…";
  if (phase === "links") return "Calcul des liens entre les fichiers…";
  const filled = total > 0 ? Math.round((done / total) * WIDTH) : 0;
  const bar = `${"█".repeat(filled)}${"░".repeat(WIDTH - filled)}`;
  return `Lecture des fichiers  ${bar}  ${number.format(done)} / ${number.format(total)}`;
}

export interface ProgressLine {
  update: (progress: IndexProgress) => void;
  /** Erases the line, so the summary starts on a clean one. */
  clear: () => void;
}

export function progressLine(stream: NodeJS.WriteStream = process.stderr): ProgressLine | null {
  if (!stream.isTTY) return null;
  let last = 0;
  let drawn = false;
  const draw = (text: string) => {
    stream.write(`\r\x1b[2K${text.slice(0, Math.max(10, (stream.columns || 80) - 1))}`);
    drawn = true;
  };
  return {
    update(progress) {
      const now = Date.now();
      const finalStep = progress.phase !== "parse" || progress.done === progress.total;
      if (!finalStep && now - last < REDRAW_MS) return;
      last = now;
      draw(progressText(progress));
    },
    clear() {
      if (drawn) stream.write("\r\x1b[2K");
      drawn = false;
    },
  };
}
