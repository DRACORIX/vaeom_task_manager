// Dates civiles « AAAA-MM-JJ » manipulées en UTC pur : aucun décalage lié au fuseau du navigateur (ADR-005).
import type { Preferences } from "@vaeom/shared";

export type View = "cinq" | "trimestre" | "mois" | "semaine" | "jour";
/** Nombre de mois des vues en colonnes (3 mois, 5 mois). */
export const monthsOf = (v: View) => (v === "cinq" ? 5 : v === "trimestre" ? 3 : 1);

export const parse = (d: string) => new Date(`${d}T00:00:00Z`);
export const iso = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => iso(new Date(parse(d).getTime() + n * 864e5));
export const dow = (d: string) => (parse(d).getUTCDay() + 6) % 7; // lundi = 0 … dimanche = 6
/** Jour ISO : 1 = lundi … 7 = dimanche. */
export const isoDay = (d: string) => dow(d) + 1;
/** Réglages de semaine de la personne (préférences validées par le serveur). */
export type WeekPrefs = Pick<Preferences, "firstDayOfWeek" | "nonWorkingDays" | "workdaysOnly">;
/** Jour non travaillé selon les préférences (ex. samedi-dimanche, ou vendredi-samedi). */
export const isOffDay = (d: string, p: Pick<WeekPrefs, "nonWorkingDays">) => p.nonWorkingDays.includes(isoDay(d));
/** Jour affiché : tous, ou seulement les jours travaillés (« jours ouvrables seulement »). */
export const isShown = (d: string, p: WeekPrefs) => !p.workdaysOnly || !isOffDay(d, p);
/** Début de la semaine contenant d ; `first` = premier jour de la semaine (1 = lundi … 7 = dimanche). */
export const startOfWeek = (d: string, first = 1) => addDays(d, -((dow(d) - (first - 1) + 7) % 7));
export const startOfMonth = (d: string) => `${d.slice(0, 7)}-01`;
export function addMonths(d: string, n: number) {
  const x = parse(startOfMonth(d));
  x.setUTCMonth(x.getUTCMonth() + n);
  return iso(x);
}
export const range = (from: string, n: number) => Array.from({ length: n }, (_, i) => addDays(from, i));

/**
 * Jours de la vue semaine.
 * « lundi » (nom historique) : semaine civile commençant au premier jour choisi (lundi par défaut, ex. samedi).
 * « jour » : fenêtre glissante où le jour donné occupe la colonne `at` (0 = 1re colonne).
 * En « jours ouvrables seulement », les jours non travaillés sont sautés ; `at` est borné au nombre de colonnes.
 */
export function weekDays(d: string, mode: "lundi" | "jour", p: WeekPrefs, at = 0): string[] {
  const keep = (x: string) => isShown(x, p);
  if (mode === "lundi") return range(startOfWeek(d, p.firstDayOfWeek), 7).filter(keep);
  const n = weekColumns(p);
  let start = d;
  while (!keep(start)) start = addDays(start, 1);
  for (let i = Math.min(Math.max(0, at), n - 1); i > 0; i--) {
    start = addDays(start, -1);
    while (!keep(start)) start = addDays(start, -1);
  }
  const out: string[] = [];
  for (let x = start; out.length < n; x = addDays(x, 1)) if (keep(x)) out.push(x);
  return out;
}

/** Nombre de colonnes d'une semaine affichée : 7, ou le nombre de jours travaillés (au moins 1, garanti par le serveur). */
export const weekColumns = (p: WeekPrefs) => (p.workdaysOnly ? Math.max(1, 7 - p.nonWorkingDays.length) : 7);

/** Grille du mois : semaines complètes (5 ou 6 lignes) commençant au premier jour de la semaine. */
export function monthGrid(d: string, firstDay = 1): string[][] {
  const first = startOfMonth(d);
  const start = startOfWeek(first, firstDay);
  const next = addMonths(first, 1);
  const weeks: string[][] = [];
  for (let w = start; w < next; w = addDays(w, 7)) weeks.push(range(w, 7));
  return weeks;
}

/** Jours visibles d'une vue (pour charger tâches et fériés). */
export function visibleDays(view: View, d: string, firstDay = 1): string[] {
  if (view === "jour") return [d];
  if (view === "semaine") return range(startOfWeek(d, firstDay), 7);
  if (view === "trimestre" || view === "cinq") {
    const a = startOfMonth(d);
    const end = addDays(addMonths(a, monthsOf(view)), -1);
    return range(a, Math.round((parse(end).getTime() - parse(a).getTime()) / 864e5) + 1);
  }
  return monthGrid(d, firstDay).flat();
}

export function shift(view: View, d: string, dir: 1 | -1) {
  if (view === "jour") return addDays(d, dir);
  if (view === "semaine") return addDays(d, 7 * dir);
  return addMonths(d, dir);
}

const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", ...o });
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const dayName = (d: string, style: "long" | "short" = "short") => cap(fmt({ weekday: style }).format(parse(d)).replace(".", ""));
export const dayNum = (d: string) => parse(d).getUTCDate();
export const longDate = (d: string) => cap(fmt({ weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(parse(d)));

export function periodLabel(view: View, d: string, firstDay = 1) {
  if (view === "jour") return longDate(d);
  if (view === "trimestre" || view === "cinq") {
    const a = parse(startOfMonth(d));
    const b = parse(addMonths(d, monthsOf(view) - 1));
    const y = a.getUTCFullYear() === b.getUTCFullYear();
    return cap(`${fmt({ month: "long", ...(y ? {} : { year: "numeric" }) }).format(a)} – ${fmt({ month: "long", year: "numeric" }).format(b)}`);
  }
  if (view === "mois") return cap(fmt({ month: "long", year: "numeric" }).format(parse(d)));
  return spanLabel(startOfWeek(d, firstDay), addDays(startOfWeek(d, firstDay), 6));
}

/** « Semaine du 3 au 9 novembre 2026 » ; « Du 19 nov. au 25 novembre 2026 » pour une fenêtre glissante. */
export function spanLabel(a: string, b: string, week = true) {
  const sameMonth = a.slice(0, 7) === b.slice(0, 7);
  const left = sameMonth ? String(dayNum(a)) : fmt({ day: "numeric", month: "short" }).format(parse(a));
  return `${week ? "Semaine du" : "Du"} ${left} au ${fmt({ day: "numeric", month: "long", year: "numeric" }).format(parse(b))}`;
}

/** Heure murale actuelle dans le fuseau de l'instance (« 14:25 »). */
export const nowTime = (tz: string) => new Intl.DateTimeFormat("fr-FR", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
export const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export const monthTitle = (d: string) => cap(fmt({ month: "long", year: "numeric" }).format(parse(d)));

/** Répartit des créneaux qui se chevauchent en couloirs côte à côte (pour les afficher superposés sans se cacher). */
export function lanes<T extends { start: number; end: number }>(items: T[]): (T & { lane: number; lanes: number })[] {
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end);
  const out: (T & { lane: number; lanes: number })[] = [];
  let cluster: (T & { lane: number; lanes: number })[] = [];
  let clusterEnd = -1;
  const flush = () => {
    const n = Math.max(1, ...cluster.map((c) => c.lane + 1));
    for (const c of cluster) c.lanes = n;
    out.push(...cluster);
    cluster = [];
  };
  for (const it of sorted) {
    if (it.start >= clusterEnd && cluster.length) flush();
    const ends: number[] = [];
    for (const c of cluster) ends[c.lane] = Math.max(ends[c.lane] ?? -1, c.end);
    let lane = ends.findIndex((e) => e <= it.start);
    if (lane < 0) lane = ends.length;
    cluster.push({ ...it, lane, lanes: 1 });
    clusterEnd = Math.max(clusterEnd, it.end);
  }
  if (cluster.length) flush();
  return out;
}
