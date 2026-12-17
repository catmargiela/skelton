/**
 * Ranks graph nodes against a question written in plain words (French or English).
 * No AI: word matches on names, paths and doc comments, plus how much the code relies on them.
 */
import type { DatabaseSync } from "node:sqlite";

import { type NodeInfo, nodesByIds, searchWords } from "./graph-queries.ts";
import { USE_KINDS } from "./traversal.ts";
import { alternatives } from "./vocabulary.ts";

const STOPWORDS = new Set([
  // French
  "le", "la", "les", "un", "une", "des", "du", "de", "et", "ou", "en", "au", "aux", "ce", "cet", "cette",
  "ces", "qui", "que", "quoi", "est", "sont", "dans", "sur", "pour", "par", "avec", "sans", "comment",
  "où", "quand", "quel", "quelle", "quels", "quelles", "il", "elle", "on", "se", "sa", "son", "ses",
  "fait", "faire", "trouve", "code", "fonction", "fichier", "projet", "gère", "gere", "partie",
  "ça", "ca", "marche", "fonctionne", "quoi", "pourquoi", "tout", "tous",
  // English
  "the", "a", "an", "of", "to", "in", "on", "for", "and", "or", "is", "are", "how", "where", "what",
  "which", "does", "do", "with", "from", "by", "it", "this", "that", "function", "file", "handle", "handles",
]);

const MAX_QUESTION_WORDS = 12;
/** Candidates re-ranked by words matched: wide enough that common prefixes (get*, user*) don't crowd out the best one. */
const MAX_CANDIDATES = 400;

/** Two-letter words that do mean something in code; other short words match too much as prefixes. */
const SHORT_TERMS = new Set(["id", "ui", "db", "io", "ip", "os", "fs", "js", "ts", "ai", "3d", "2d"]);

/** Meaningful words of a question, without small words like "le", "comment", "the". */
export function questionWords(question: string): string[] {
  // Small words are dropped before capping, so a long question keeps its useful words.
  const words = searchWords(question, Infinity).filter((w) => (w.length >= 3 || SHORT_TERMS.has(w)) && !STOPWORDS.has(w));
  return [...new Set(words)].slice(0, MAX_QUESTION_WORDS);
}

/** A question word and the spellings that count as a match for it. */
export interface QuestionTerm {
  word: string;
  forms: string[];
}

export function questionTerms(question: string): QuestionTerm[] {
  return questionWords(question).map((word) => ({ word, forms: alternatives(word) }));
}

export interface Scored {
  node: NodeInfo;
  score: number;
  matched: string[]; // question words found (through any of their forms)
  callers: number;
}

const KIND_WEIGHT: Record<string, number> = {
  function: 3, method: 3, class: 3, interface: 2, type: 1.5, enum: 1.5, variable: 1, file: 0.5,
};

function matchedWords(node: NodeInfo, terms: QuestionTerm[]): string[] {
  const haystack = new Set([
    ...searchWords(node.qualifiedName, Infinity),
    ...searchWords(node.path, Infinity),
    ...searchWords(node.doc, Infinity),
  ]);
  const tokens = [...haystack];
  return terms.filter((term) => term.forms.some((f) => tokens.some((t) => t.startsWith(f)))).map((t) => t.word);
}

/** Candidates from a prefix search on any word, then ranked: more words matched first. */
export function rankForQuestion(db: DatabaseSync, terms: QuestionTerm[], limit: number): Scored[] {
  if (terms.length === 0) return [];
  const forms = [...new Set(terms.flatMap((t) => t.forms))];
  const query = forms.map((f) => `"${f.replaceAll('"', "")}"*`).join(" OR ");
  const rows = db
    .prepare(
      `SELECT n.id FROM nodes_fts JOIN nodes n ON n.id = nodes_fts.rowid
       WHERE nodes_fts MATCH ? ORDER BY bm25(nodes_fts, 10.0, 4.0, 2.0, 1.0) LIMIT ?`,
    )
    .all(query, MAX_CANDIDATES)
    .map((r) => Number(r["id"]));
  return scoreCandidates(db, rows, terms).slice(0, limit);
}

/** Number of users of each node, in one query per 500 ids. */
function callerCounts(db: DatabaseSync, ids: number[]): Map<number, number> {
  const counts = new Map<number, number>();
  const kinds = USE_KINDS.map((k) => `'${k}'`).join(", "); // fixed internal list
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const rows = db
      .prepare(
        `SELECT target_id AS id, COUNT(*) AS n FROM edges
         WHERE target_id IN (${chunk.map(() => "?").join(",")}) AND kind IN (${kinds}) GROUP BY target_id`,
      )
      .all(...chunk);
    for (const row of rows) counts.set(Number(row["id"]), Number(row["n"]));
  }
  return counts;
}

function scoreCandidates(db: DatabaseSync, ids: number[], terms: QuestionTerm[]): Scored[] {
  const nodes = loadNodes(db, ids);
  const callerCount = callerCounts(db, ids);
  return nodes
    .map((node) => {
      const matched = matchedWords(node, terms);
      const callers = callerCount.get(node.id) ?? 0;
      const isTest = /(^|\/)(tests?|__tests__|e2e)\/|\.(test|spec)\./.test(node.path);
      const score =
        matched.length * 10 +
        (KIND_WEIGHT[node.kind] ?? 1) +
        Math.log2(1 + callers) +
        (node.exported ? 1 : 0) -
        (isTest ? 5 : 0);
      return { node, score, matched, callers };
    })
    .sort((a, b) => b.score - a.score || a.node.path.localeCompare(b.node.path));
}

/** Nodes in the order of `ids` (search rank order). */
function loadNodes(db: DatabaseSync, ids: number[]): NodeInfo[] {
  const byId = nodesByIds(db, ids);
  return ids.flatMap((id) => byId.get(id) ?? []);
}
