import { z } from "zod";

// ── Liste des tâches : tri, filtres enregistrés, séries compactées ──
// Le serveur fait foi : tri, filtres de dates (fuseau de l'installation, semaine du lundi) et compactage des séries sont
// calculés par lui ; ces schémas fixent ce que le client peut demander (listes fermées, bornes). Ce module n'importe rien
// de index.ts (qui le réexporte) : pas de cycle à l'évaluation.

/** Tris proposés ; `dir` = sens naturel (la plus récente en haut, la plus proche en haut, A → Z…). */
export const TASK_SORTS = [
  { id: "ajout", label: "Date d'ajout", dir: "desc" },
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
/** Par défaut : la dernière tâche ajoutée en haut. */
export const DEFAULT_TASK_SORT: TaskSort = { by: "ajout", dir: "desc" };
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

/** Critères d'un filtre, combinés (ET). Tout est facultatif : un critère vide ne filtre rien. */
export const TaskFilterCriteria = z
  .object({
    hideLabels: Ids.default([]), // masquer les tâches portant l'une de ces étiquettes
    onlyLabels: Ids.default([]), // n'afficher que les tâches portant l'une de ces étiquettes
    period: z.enum(TASK_PERIODS.map((p) => p.id) as [TaskPeriod, ...TaskPeriod[]]).nullable().default(null),
    states: z.array(z.enum(TASK_STATES.map((s) => s.id) as [TaskState, ...TaskState[]])).max(TASK_STATES.length).refine(unique, "état en double").default([]),
    teamId: Id.nullable().default(null), // seulement les tâches de cette équipe
    importantOnly: z.boolean().default(false),
    sort: TaskSort.nullable().default(null), // tri appliqué avec le filtre (sinon : le tri mémorisé)
    everyOccurrence: z.boolean().default(false), // séries : chaque occurrence au lieu d'une ligne par série
  })
  .strict()
  .refine((c) => !c.hideLabels.some((l) => c.onlyLabels.includes(l)), { message: "Une même étiquette ne peut pas être à la fois masquée et seule affichée", path: ["hideLabels"] });
export type TaskFilterCriteria = z.output<typeof TaskFilterCriteria>;
export type TaskFilterCriteriaInput = z.input<typeof TaskFilterCriteria>;

/** Filtre enregistré tel que servi : `ignored` = ce qui n'est plus visible (étiquette supprimée, équipe quittée), ignoré. */
export type TaskFilter = {
  id: number; name: string; criteria: TaskFilterCriteria; isDefault: boolean; createdAt: string; updatedAt: string;
  ignored: { labels: number; team: boolean };
};

/** Ligne de série compactée (liste des tâches) : occurrences de la série retenues par les filtres, dont celles à venir. */
export type SeriesGroup = { total: number; upcoming: number };
/** Occurrences d'une série servies par page lors du dépliage. */
export const SERIES_PAGE = 50;
