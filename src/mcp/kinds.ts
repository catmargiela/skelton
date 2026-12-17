/**
 * Symbol kinds: French names used in the tool parameters <-> names stored in the database.
 */
export const KIND_BY_FRENCH = {
  fonction: "function",
  methode: "method",
  classe: "class",
  interface: "interface",
  type: "type",
  enum: "enum",
  variable: "variable",
  paquet: "namespace",
  fichier: "file",
} as const;

export type FrenchKind = keyof typeof KIND_BY_FRENCH;

export const FRENCH_KINDS = Object.keys(KIND_BY_FRENCH) as [FrenchKind, ...FrenchKind[]];

const FRENCH_BY_KIND: Record<string, string> = Object.fromEntries(
  Object.entries(KIND_BY_FRENCH).map(([french, kind]) => [kind, french]),
);

export function frenchKind(kind: string): string {
  return FRENCH_BY_KIND[kind] ?? kind;
}
