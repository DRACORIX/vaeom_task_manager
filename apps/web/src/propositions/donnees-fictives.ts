import type { Label, Person } from "@vaeom/shared";

/**
 * Données fictives des maquettes (/propositions, développement uniquement) : générées dans le navigateur,
 * déterministes (même graine, mêmes tâches), jamais envoyées ni lues sur l'API.
 */
export type FakeStatus = "a_faire" | "en_cours" | "fait" | "annule";
export type FakeTask = {
  id: number;
  title: string;
  description: string;
  status: FakeStatus;
  date: string | null;
  deadline: string | null;
  important: boolean;
  priority: 1 | 2 | 3 | 4;
  estimate: number | null;
  labels: Label[];
  people: Person[];
  team: string | null;
  archived: boolean;
};

export const STATUS_LABEL: Record<FakeStatus, string> = { a_faire: "À faire", en_cours: "En cours", fait: "Fait", annule: "Annulée" };

const label = (id: number, name: string, icon: Label["icon"], fill: string | null, outline: string | null = null, pattern: Label["pattern"] = "aucun"): Label =>
  ({ id, name, icon, emoji: null, fill, outline, pattern, patternColor: fill ?? outline ?? "#665b50", text: "auto", color: fill ?? outline ?? "#665b50" });

export const FAKE_LABELS: Label[] = [
  label(1, "Client", "handshake", "#1d5fc4"),
  label(2, "Comptabilité", "calculator", "#2e6538"),
  label(3, "Urgent", "flame", null, "#a3261d"),
  label(4, "Juridique", "scale", "#6b4fa0"),
  label(5, "Réunion", "users", "#f6d3b3"),
  label(6, "Informatique", "code", "#0a5c7a"),
  label(7, "Achats", "shopping-cart", "#eae0cf", null, "points"),
  label(8, "Déplacement", "car", "#b45309"),
];

const PEOPLE_NAMES: [string, string][] = [
  ["Camille Bernard", "#1d5fc4"], ["Hugo Martin", "#2e6538"], ["Inès Petit", "#a8410e"], ["Lucas Moreau", "#6b4fa0"],
  ["Léa Fontaine", "#0a5c7a"], ["Nathan Roux", "#7a1f2e"], ["Sarah Lambert", "#b45309"], ["Tom Garnier", "#584e44"],
];
export const FAKE_PEOPLE: Person[] = PEOPLE_NAMES.map(([name, color], i) => ({
  id: i + 1, name, color, avatar: null, initials: name.split(" ").map((w) => w[0]).join(""),
}));

export const FAKE_TEAMS = ["Accueil", "Comptabilité", "Direction"];

const VERBS = ["Relancer", "Préparer", "Vérifier", "Envoyer", "Classer", "Réviser", "Planifier", "Commander", "Mettre à jour", "Rédiger", "Signer", "Archiver"];
const OBJECTS = [
  "le devis du client Arnaud", "la facture de mars", "le contrat de maintenance", "le compte rendu de réunion", "les congés d'été",
  "la note de frais", "le bon de commande papeterie", "le rapprochement bancaire", "la présentation trimestrielle", "le planning des astreintes",
  "le dossier de subvention", "la déclaration de TVA", "les accès du nouvel arrivant", "le badge du parking", "l'inventaire du stock",
  "la sauvegarde du serveur", "le courrier recommandé", "l'attestation d'assurance", "le procès-verbal d'assemblée", "le tableau des échéances",
  "la convention de stage", "le registre des visiteurs", "la mise à jour des imprimantes", "le budget prévisionnel", "l'état des lieux",
];
const NOTES = [
  "Voir avec la comptabilité avant d'envoyer.", "Pièces jointes dans le dossier partagé.", "Appeler le matin, avant 11 h.",
  "Deux exemplaires signés.", "Attendre le retour du fournisseur.", "", "", "Priorité de la semaine.",
];

/** Générateur pseudo-aléatoire à graine (mulberry32) : les maquettes affichent toujours les mêmes tâches. */
function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const iso = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (base: string, n: number) => {
  const d = new Date(`${base}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
};
export const today = () => iso(new Date());

export function makeFakeTasks(count = 300, seed = 2026): FakeTask[] {
  const r = rng(seed);
  const pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)]!;
  const base = today();
  const out: FakeTask[] = [];
  for (let i = 0; i < count; i++) {
    const s = r();
    const status: FakeStatus = s < 0.45 ? "a_faire" : s < 0.68 ? "en_cours" : s < 0.93 ? "fait" : "annule";
    const dated = r() < 0.78;
    const date = dated ? addDays(base, Math.round((r() - 0.35) * 60)) : null;
    const deadline = r() < 0.35 ? addDays(date ?? base, Math.round(r() * 20)) : null;
    const nLabels = r() < 0.25 ? 0 : r() < 0.75 ? 1 : 2;
    const labels = [...new Set(Array.from({ length: nLabels }, () => pick(FAKE_LABELS)))];
    const nPeople = r() < 0.3 ? 0 : r() < 0.8 ? 1 : 2 + Math.floor(r() * 3);
    const people = [...new Set(Array.from({ length: nPeople }, () => pick(FAKE_PEOPLE)))];
    const priority = (r() < 0.08 ? 1 : r() < 0.3 ? 2 : r() < 0.75 ? 3 : 4) as FakeTask["priority"];
    out.push({
      id: 1000 + i,
      title: `${pick(VERBS)} ${pick(OBJECTS)}`,
      description: pick(NOTES),
      status,
      date,
      deadline,
      important: priority === 1 || labels.some((l) => l.name === "Urgent"),
      priority,
      estimate: r() < 0.5 ? pick([15, 30, 45, 60, 90, 120, 240]) : null,
      labels,
      people,
      team: r() < 0.4 ? pick(FAKE_TEAMS) : null,
      archived: status === "fait" && r() < 0.3,
    });
  }
  return out;
}

/** Les 300 tâches communes à toutes les maquettes d'une page (calculées une fois). */
let cache: FakeTask[] | null = null;
export const fakeTasks = () => (cache ??= makeFakeTasks());

export const shortDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** Minuscules sans accents (même règle que la recherche actuelle). */
export const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
