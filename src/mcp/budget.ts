/**
 * Keeps tool answers within a token budget.
 *
 * Tokens are estimated at ~4 characters each (no tokenizer is shipped): close enough
 * to keep answers short, not an exact count.
 */
export const DEFAULT_BUDGET = 2000;
export const MIN_BUDGET = 200;
export const MAX_BUDGET = 20_000;

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * Collects lines until the budget is spent. The caller adds lines in order of
 * importance; once full, further lines are only counted, and `finish()` says how
 * many were left out.
 */
export class BudgetedText {
  private readonly lines: string[] = [];
  private used = 0;
  private omitted = 0;
  private readonly limit: number;

  constructor(budgetTokens: number) {
    // Keep room for the closing "… N more" line.
    this.limit = Math.max(MIN_BUDGET, budgetTokens) - 30;
  }

  /** Adds a line if it fits. Returns false when the budget is spent. */
  add(line: string): boolean {
    const cost = estimateTokens(line) + 1;
    if (this.omitted > 0 || this.used + cost > this.limit) {
      this.omitted += 1;
      return false;
    }
    this.lines.push(line);
    this.used += cost;
    return true;
  }

  /** Counts items that were not even formatted (e.g. rows beyond a query limit). */
  skip(count: number): void {
    this.omitted += count;
  }

  get isFull(): boolean {
    return this.omitted > 0;
  }

  finish(hint = "augmente « budget » pour voir la suite"): string {
    const tail = this.omitted > 0 ? [`… ${this.omitted} ligne(s) de plus non affichée(s) — ${hint}.`] : [];
    return [...this.lines, ...tail].join("\n");
  }
}
