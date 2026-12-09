import { z } from "zod";

// ── Liste des tâches : tri, filtres enregistrés, séries compactées ──
// Le serveur fait foi : tri, filtres de dates (fuseau de l'installation, semaine du lundi) et compactage des séries sont
// calculés par lui ; ces schémas fixent ce que le client peut demander (listes fermées, bornes). Ce module n'importe rien
// de index.ts (qui le réexporte) : pas de cycle à l'évaluation.

/** Tris proposés ; `dir` = sens naturel (la plus récente en haut, la plus proche en haut, A → Z…). */
export const TASK_SORTS = [
  // Automatique : chaque colonne selon sa propre date, la plus récente en haut (« À faire » : ajout ; « En cours » : prise
  // en charge ; « Fait » : réalisation ; « Annulé » : annulation). C'est le tri par défaut.
  { id: "auto", label: "Automatique (selon la colonne)", dir: "desc" },
  { id: "ajout", label: "Date d'ajout", dir: "desc" },
  { id: "prise_en_charge", label: "Date de prise en charge", dir: "desc" },
  { id: "realisation", label: "Date de réalisation", dir: "desc" },
  { id: "echeance", label: "Échéance", dir: "asc" },
  { id: "date", label: "Jour prévu", dir: "asc" },
  { id: "modification", label: "Date de modification", dir: "desc" },
  { id: "titre", label: "Titre", dir: "asc" },
  { id: "importance", label: "Importance", dir: "desc" },
  { id: "duree", label: "Durée", dir: "desc" },
  { id: "etiquette", label: "Étiquette", dir: "asc" },
] as const;
export type TaskSortId = (typeof TASK_SORTS)[number]["id"];
export const TASK_SORT_IDS = TASK_SORTS.map((s) => s.id) as [TaskSortId, ...TaskSortId[]];
export const SortDir = z.enum(["asc", "desc"]);
export const TaskSort = z.object({ by: z.enum(TASK_SORT_IDS), dir: SortDir }).strict();
export type TaskSort = z.output<typeof TaskSort>;
/** Par défaut : automatique, chaque colonne selon sa date (la plus récente en haut). */
export const DEFAULT_TASK_SORT: TaskSort = { by: "auto", dir: "desc" };
export const naturalDir = (by: TaskSortId) => TASK_SORTS.find((s) => s.id === by)!.dir;

/** Périodes d'un filtre : dates calculées par le serveur (fuseau de l'installation, semaine du lundi au dimanche). */
export const TASK_PERIODS = [
  { id: "aujourdhui", label: "Aujourd'hui" },
  { id: "semaine", label: "Cette semaine" },
  { id: "mois", label: "Ce mois-ci" },
  { id: "avant_fin_mois", label: "Échéance avant la fin du mois" },
  { id: "en_retard", label: "En retard" },
  { id: "sans_date", label: "Sans date" },
] as const;
export type TaskPeriod = (typeof TASK_PERIODS)[number]["id"];
export const TASK_STATES = [
  { id: "a_faire", label: "À faire" },
  { id: "en_cours", label: "En cours" },
  { id: "fait", label: "Faite" },
  { id: "annulee", label: "Annulée" },
] as const;
export type TaskState = (typeof TASK_STATES)[number]["id"];

/** Filtres enregistrés au plus par personne ; longueur du nom ; étiquettes citées au plus par critère. */
export const MAX_TASK_FILTERS = 20;
export const TASK_FILTER_NAME_MAX = 60;
export const MAX_FILTER_LABELS = 50;

const Id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const unique = <T>(a: T[]) => new Set(a).size === a.length;
const Ids = z.array(Id).max(MAX_FILTER_LABELS, `${MAX_FILTER_LABELS} étiquettes au plus`).refine(unique, "étiquette en double");

/**
 * Critères d'un filtre, combinés (ET). Tout est facultatif : un critère vide ne filtre rien. Les étiquettes citées sont
 * celles de l'environnement du filtre (TaskFilterInput.teamId) : jamais de mélange personnel / équipe.
 */
export const TaskFilterCriteria = z
  .object({
    hideLabels: Ids.default([]), // masquer les tâches portant l'une de ces étiquettes
    onlyLabels: Ids.default([]), // n'afficher que les tâches portant l'une de ces étiquettes
    noLabel: z.boolean().default(false), // seulement les tâches sans aucune étiquette
    period: z.enum(TASK_PERIODS.map((p) => p.id) as [TaskPeriod, ...TaskPeriod[]]).nullable().default(null),
    states: z.array(z.enum(TASK_STATES.map((s) => s.id) as [TaskState, ...TaskState[]])).max(TASK_STATES.length).refine(unique, "état en double").default([]),
    // Ancien critère « équipe » (avant l'environnement du filtre) : accepté pour les onglets restés ouverts, null ou
    // l'équipe de l'environnement seulement ; le serveur l'enregistre toujours à null.
    teamId: Id.nullable().default(null),
    importantOnly: z.boolean().default(false),
    sort: TaskSort.nullable().default(null), // tri appliqué avec le filtre (sinon : le tri mémorisé)
    everyOccurrence: z.boolean().default(false), // séries : chaque occurrence au lieu d'une ligne par série
  })
  .strict()
  .refine((c) => !c.hideLabels.some((l) => c.onlyLabels.includes(l)), { message: "Une même étiquette ne peut pas être à la fois exclue et gardée uniquement", path: ["hideLabels"] })
  .refine((c) => !(c.noLabel && c.onlyLabels.length), { message: "« Sans étiquette » ne se combine pas avec « Garder uniquement » une étiquette", path: ["noLabel"] });
export type TaskFilterCriteria = z.output<typeof TaskFilterCriteria>;
export type TaskFilterCriteriaInput = z.input<typeof TaskFilterCriteria>;

/**
 * Filtre enregistré tel que servi. `teamId` = son environnement : null pour « Mes tâches », sinon l'équipe ; il ne
 * s'applique que là. `ignored` = ce qui n'est plus visible (étiquette supprimée, équipe quittée), ignoré.
 */
export type TaskFilter = {
  id: number; name: string; teamId: number | null; criteria: TaskFilterCriteria; isDefault: boolean; createdAt: string; updatedAt: string;
  ignored: { labels: number; team: boolean };
};

/** Ligne de série compactée (liste des tâches) : occurrences de la série retenues par les filtres, dont celles à venir. */
export type SeriesGroup = { total: number; upcoming: number };
/** Occurrences d'une série servies par page lors du dépliage. */
export const SERIES_PAGE = 50;

/**
 * Critères d'un filtre retirés pour cette fois (pastilles de la liste), sans modifier le filtre enregistré : paramètre
 * « ignorer » de GET /api/tasks, liste fermée de jetons. `e<id>` = une étiquette (exclue ou gardée).
 */
export const IGNORE_TOKENS = ["periode", "etats", "importantes", "sans_etiquette"] as const;
export type IgnoreToken = (typeof IGNORE_TOKENS)[number] | `e${number}`;
export const MAX_IGNORE_TOKENS = IGNORE_TOKENS.length + 2 * MAX_FILTER_LABELS;
export const IgnoreParam = z.string().max(2000).transform((v, ctx) => {
  const t = v.split(",").filter(Boolean);
  if (t.length > MAX_IGNORE_TOKENS || !t.every((x) => (IGNORE_TOKENS as readonly string[]).includes(x) || /^e[1-9]\d{0,15}$/.test(x))) {
    ctx.addIssue({ code: "custom", message: "Critère à ignorer inconnu" });
    return z.NEVER;
  }
  return [...new Set(t)] as IgnoreToken[];
});
