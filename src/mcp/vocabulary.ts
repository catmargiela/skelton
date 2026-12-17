/**
 * Bridges a French question and English code without AI: word stems ("formaté" -> "format")
 * and a small vocabulary of common software terms ("prix" -> "price").
 */

/** French word (accents removed) -> English names commonly used in code. */
const FR_TO_EN: Record<string, string[]> = {
  prix: ["price", "cost"], tarif: ["price", "rate"], cout: ["cost"], montant: ["amount", "total"],
  facture: ["invoice", "bill"], paiement: ["payment", "pay"], payer: ["pay", "payment"],
  commande: ["order", "command"], panier: ["cart", "basket"], produit: ["product", "item"],
  article: ["item", "article"], client: ["client", "customer"], utilisateur: ["user"],
  compte: ["account"], connexion: ["login", "signin", "auth", "connection"], deconnexion: ["logout", "signout"],
  inscription: ["signup", "register"], mot: ["word"], passe: ["password"], identifiant: ["id", "login"],
  droit: ["permission", "role", "right"], role: ["role"], session: ["session"], jeton: ["token"],
  courriel: ["email", "mail"], email: ["email", "mail"], envoi: ["send"], envoyer: ["send"],
  recherche: ["search", "find", "query"], chercher: ["search", "find"], trier: ["sort"], tri: ["sort"],
  filtre: ["filter"], filtrer: ["filter"], liste: ["list"], tableau: ["table", "array", "grid"],
  formulaire: ["form"], bouton: ["button"], page: ["page"], ecran: ["screen", "view"], vue: ["view"],
  fenetre: ["window", "modal", "dialog"], menu: ["menu", "nav"], navigation: ["nav", "navigation", "router"],
  route: ["route", "router"], lien: ["link"], image: ["image", "img"], fichier: ["file"], dossier: ["folder", "dir"],
  telechargement: ["download", "upload"], televerser: ["upload"], importer: ["import"], exporter: ["export"],
  sauvegarde: ["save", "backup"], sauvegarder: ["save"], enregistrer: ["save", "store", "record"],
  supprimer: ["delete", "remove"], suppression: ["delete", "remove"], creer: ["create", "new"],
  creation: ["create"], modifier: ["update", "edit"], modification: ["update", "edit"], mise: ["update"],
  charger: ["load", "fetch"], chargement: ["load", "loading"], afficher: ["render", "show", "display"],
  affichage: ["render", "display"], valider: ["validate"], validation: ["validate", "validation"],
  erreur: ["error"], journal: ["log", "logger"], date: ["date"], heure: ["time", "hour"], temps: ["time"],
  calcul: ["compute", "calculate", "calc"], calculer: ["compute", "calculate"], total: ["total", "sum"],
  somme: ["sum", "total"], taxe: ["tax"], remise: ["discount"], livraison: ["delivery", "shipping"],
  adresse: ["address"], stock: ["stock", "inventory"], notification: ["notification", "notify"],
  message: ["message"], parametre: ["param", "setting", "config"], configuration: ["config", "settings"],
  reglage: ["setting", "settings"], base: ["db", "database"], donnees: ["data"], requete: ["query", "request"],
  cache: ["cache"], dessin: ["draw", "drawing"], dessiner: ["draw", "render"], element: ["element", "item"],
  forme: ["shape"], fleche: ["arrow"], texte: ["text"], couleur: ["color"], police: ["font"], taille: ["size"],
  historique: ["history"], annuler: ["undo", "cancel"], retablir: ["redo"], copier: ["copy"], coller: ["paste"],
  restaurer: ["restore"], partager: ["share"], traduction: ["i18n", "translation", "locale"], langue: ["locale", "lang"],
};

/** Removes accents: "formaté" -> "formate". */
function plain(word: string): string {
  return word.normalize("NFD").replace(/\p{M}/gu, "");
}

const SUFFIXES = ["ations", "ation", "ements", "ement", "ings", "ing", "ees", "ee", "es", "er", "ed", "s", "e"];

/** Rough stem, kept at 4+ letters: "formate" -> "format", "users" -> "user", "loading" -> "load". */
export function stem(word: string): string {
  for (const suffix of SUFFIXES) {
    if (word.endsWith(suffix) && word.length - suffix.length >= 4) return word.slice(0, -suffix.length);
  }
  return word;
}

/** Every spelling worth searching for one question word. */
export function alternatives(word: string): string[] {
  const base = plain(word);
  // "factures" -> "facture": a plain plural is tried before the stem, which may cut too much ("factur").
  const singular = base.length > 3 && base.endsWith("s") ? base.slice(0, -1) : base;
  const english = FR_TO_EN[base] ?? FR_TO_EN[singular] ?? FR_TO_EN[stem(base)] ?? [];
  return [...new Set([base, stem(base), ...english])];
}
