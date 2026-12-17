/** French words for what the database stores in English. */
const KINDS: Record<string, [string, string]> = {
  file: ["fichier", "fichiers"],
  function: ["fonction", "fonctions"],
  method: ["méthode", "méthodes"],
  class: ["classe", "classes"],
  interface: ["interface", "interfaces"],
  type: ["type", "types"],
  enum: ["énumération", "énumérations"],
  variable: ["constante", "constantes"],
  namespace: ["paquet", "paquets"],
};

export function kindLabel(kind: string, count = 1): string {
  const pair = KINDS[kind];
  if (!pair) return kind;
  return count > 1 ? pair[1] : pair[0];
}

/** How element A relates to B, read from A's side ("appelle B") or B's side ("appelé par A"). */
const LINKS: Record<string, [string, string]> = {
  imports: ["Importe", "Importé par"],
  calls: ["Appelle", "Appelé par"],
  instantiates: ["Crée", "Créé par"],
  renders: ["Affiche", "Affiché par"],
  extends: ["Hérite de", "Étendu par"],
  implements: ["Implémente", "Implémenté par"],
};

export function linkLabel(kind: string, direction: "outgoing" | "incoming"): string {
  const pair = LINKS[kind];
  if (!pair) return kind;
  return direction === "outgoing" ? pair[0] : pair[1];
}

export function formatCount(n: number): string {
  return n.toLocaleString("fr-FR");
}
