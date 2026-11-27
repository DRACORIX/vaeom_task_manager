// Onglet resté ouvert sur l'interface d'avant une mise à jour : les fichiers des pages chargées à la demande ont changé
// de nom (empreinte), l'ancien n'existe plus (le serveur répond 404). Un rechargement suffit pour obtenir la nouvelle
// interface ; il n'est tenté qu'une fois par minute et par onglet (garde dans sessionStorage), jamais en boucle.

const KEY = "vaeom:rechargement";
const WINDOW_MS = 60_000;

type Store = Pick<Storage, "getItem" | "setItem">;

/** Recharge la page si aucun rechargement automatique n'a eu lieu dans la dernière minute ; vrai s'il est lancé. */
export function reloadOnce(store: Store | null, reload: () => void, now = Date.now()): boolean {
  try {
    const last = Number(store?.getItem(KEY) ?? 0);
    if (Number.isFinite(last) && now - last < WINDOW_MS) return false;
    store?.setItem(KEY, String(now));
  } catch {
    // Stockage indisponible (navigation privée stricte) : sans garde possible, pas de rechargement automatique.
    return false;
  }
  reload();
  return true;
}

const sessionStore = (): Store | null => {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
};

/** Écoute l'échec de chargement d'un module (événement Vite) : rechargement unique, sinon l'erreur suit son cours. */
export function installPreloadReload(win: Window = window) {
  win.addEventListener("vite:preloadError", (event) => {
    if (reloadOnce(sessionStore(), () => win.location.reload())) event.preventDefault();
  });
}
