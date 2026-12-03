// Verdict du scan ZAP (job natif de ci.yml), à partir du rapport JSON et de .zap/rules.tsv.
// Même règle que zap-baseline avec fail_action : toute alerte d'une règle non ignorée fait échouer, sauf la règle 10049
// (mise en cache), qui n'échoue que si une PAGE est déclarée stockable et cachable (régression S-16 : index.html gardé
// un an par le navigateur). Les fichiers statiques à nom haché (/assets/) sont faits pour être gardés longtemps, et
// « Non-Storable Content » est le comportement voulu (no-store) : signalés, sans échec.
// Usage : node .github/scripts/zap-verdict.mjs report_json.json .zap/rules.tsv
import console from "node:console";
import { readFileSync } from "node:fs";
import process from "node:process";
import { pathToFileURL } from "node:url";

const CACHE = "10049";
const STOCKABLE_CACHABLE = "10049-3";
// Fichier statique : dossier /assets/ (noms hachés) ou extension de ressource. Tout le reste est une page ou une API.
const STATIQUE = /\/assets\/|\.(?:m?js|css|map|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|webmanifest|txt)(?:[?#]|$)/i;

/** Lit .zap/rules.tsv : identifiant de règle -> IGNORE | WARN | FAIL (les lignes OUTOFSCOPE sont traitées par ZAP). */
export function lireRegles(tsv) {
  const regles = new Map();
  for (const ligne of tsv.split(/\r?\n/)) {
    const [id, action] = ligne.split("\t").map((c) => c?.trim());
    if (!id || id.startsWith("#") || !action || action === "OUTOFSCOPE") continue;
    regles.set(id, action.toUpperCase());
  }
  return regles;
}

/** Rend { echecs, avertissements } (listes de messages) pour un rapport ZAP au format JSON traditionnel. */
export function verdict(rapport, regles) {
  const echecs = [];
  const avertissements = [];
  const sites = Array.isArray(rapport?.site) ? rapport.site : [];
  if (sites.length === 0) echecs.push("rapport ZAP vide ou illisible : aucun site analysé");
  for (const site of sites) {
    for (const a of site.alerts ?? []) {
      const id = String(a.pluginid ?? "");
      if (String(a.confidence) === "0") continue; // marquée faux positif
      if (regles.get(id) === "IGNORE") continue;
      const instances = Array.isArray(a.instances) ? a.instances : [];
      const nom = `${id} ${a.alertRef && a.alertRef !== id ? `(${a.alertRef}) ` : ""}${a.name ?? a.alert ?? ""}`.trim();
      if (id === CACHE && regles.get(id) !== "FAIL") {
        const cachable = a.alertRef === STOCKABLE_CACHABLE || /storable and cacheable/i.test(a.name ?? a.alert ?? "");
        const pages = cachable ? instances.filter((i) => !STATIQUE.test(String(i.uri ?? ""))) : [];
        if (pages.length > 0) {
          echecs.push(`${nom} : page gardée en cache, attendu Cache-Control: no-store : ${pages.map((i) => i.uri).join(", ")}`);
        } else {
          avertissements.push(`${nom} : ${instances.length} réponse(s), sans page en cache`);
        }
        continue;
      }
      echecs.push(`${nom} : ${instances.map((i) => i.uri).join(", ") || "sans URL"}`);
    }
  }
  return { echecs, avertissements };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [rapportFichier, reglesFichier] = process.argv.slice(2);
  if (!rapportFichier || !reglesFichier) {
    console.error("usage : node zap-verdict.mjs <report_json.json> <rules.tsv>");
    process.exit(2);
  }
  let rapport;
  try {
    rapport = JSON.parse(readFileSync(rapportFichier, "utf8"));
  } catch (e) {
    console.error(`::error::rapport ZAP introuvable ou illisible (${rapportFichier}) : ${e.message}`);
    process.exit(1);
  }
  const { echecs, avertissements } = verdict(rapport, lireRegles(readFileSync(reglesFichier, "utf8")));
  for (const m of avertissements) console.log(`::warning::ZAP ${m}`);
  for (const m of echecs) console.log(`::error::ZAP ${m}`);
  console.log(`ZAP : ${echecs.length} échec(s), ${avertissements.length} avertissement(s)`);
  process.exit(echecs.length > 0 ? 1 : 0);
}
