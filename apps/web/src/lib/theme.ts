import { THEME_IDS } from "@vaeom/shared";

type ThemeId = (typeof THEME_IDS)[number];
const KEY = "vaeom.theme";

/**
 * Applique le thème (attribut data-theme de <html> ; Sable = sans attribut). La préférence fait foi côté serveur ;
 * la copie locale sert seulement à afficher le bon thème dès le chargement, avant la réponse du serveur.
 */
export function applyTheme(t: ThemeId) {
  if (t === "sable") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.dataset.theme = t;
  try {
    localStorage.setItem(KEY, t);
  } catch {
    /* stockage indisponible : sans conséquence */
  }
}

/** Au démarrage : dernier thème connu sur ce navigateur (valeur inconnue ignorée). */
export function restoreTheme() {
  try {
    const t = localStorage.getItem(KEY);
    if (t && (THEME_IDS as readonly string[]).includes(t)) applyTheme(t as ThemeId);
  } catch {
    /* rien */
  }
}
