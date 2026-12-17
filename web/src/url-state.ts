/**
 * What the page shows, kept in its address so it can be bookmarked, shared or reloaded:
 * ?projet=<id>&fichier=<path>&nom=<qualified name>&masques=<folder>,<folder>
 * Elements are named by file and name, which survive a new analysis (internal ids do not).
 * No browser objects here (tested under Node); url-history.ts talks to the address bar.
 */
export interface ViewState {
  projet: string | null;
  fichier: string | null;
  nom: string | null;
  masques: string[];
}

export function readViewState(search: string): ViewState {
  const params = new URLSearchParams(search);
  const masques = params.get("masques");
  return {
    projet: params.get("projet"),
    fichier: params.get("fichier"),
    nom: params.get("nom"),
    masques: masques ? masques.split(",").filter(Boolean) : [],
  };
}

export function viewStateSearch(state: ViewState): string {
  const params = new URLSearchParams();
  if (state.projet) params.set("projet", state.projet);
  if (state.fichier) params.set("fichier", state.fichier);
  if (state.fichier && state.nom) params.set("nom", state.nom);
  if (state.masques.length > 0) params.set("masques", state.masques.join(","));
  const text = params.toString();
  return text ? `?${text}` : "";
}
