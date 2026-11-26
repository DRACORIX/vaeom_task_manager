import { z } from "zod";

// ── Tâches récurrentes (ADR-009) ────────────────────────────────────
// Règle fermée, validée par un schéma strict : aucune RRULE libre venant du client. Les dates sont des dates civiles
// « AAAA-MM-JJ » (ADR-005), calculées en numéros de jour (UTC pur) : aucune dérive aux changements d'heure.
// Ce module n'importe rien de index.ts (qui le réexporte) : pas de cycle à l'évaluation.

/** Occurrences au plus d'une fin « après N fois ». */
export const MAX_OCCURRENCES = 1000;
/** Bornes de l'intervalle selon la fréquence. */
export const RECURRENCE_INTERVAL_MAX = { jour: 31, semaine: 52, mois: 12, an: 10 } as const;
/** Années permises pour une série (début et fin) : au-delà, la date est refusée ou ramenée à SERIES_MAX_DATE. */
export const SERIES_MIN_DATE = "2000-01-01";
export const SERIES_MAX_DATE = "2199-12-31";

const DAY_MS = 864e5;
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
/** Numéro de jour (jours depuis le 1970-01-01) d'une date civile. */
export const dayNumber = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10))) / DAY_MS;
/** Date civile d'un numéro de jour. */
export const fromDayNumber = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);
/** Date civile réelle (pas de 31 avril) dans les années permises. */
export const isSeriesDate = (d: string) => DATE_RE.test(d) && d >= SERIES_MIN_DATE && d <= SERIES_MAX_DATE && fromDayNumber(dayNumber(d)) === d;
/** Jour ISO (1 = lundi … 7 = dimanche) d'un numéro de jour : le 1970-01-01 était un jeudi. */
export const isoWeekday = (n: number) => ((((n + 3) % 7) + 7) % 7) + 1;
const daysInMonth = (y: number, m0: number) => new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();
const dn = (y: number, m0: number, d: number) => Date.UTC(y, m0, d) / DAY_MS;

const SeriesDate = z.string().refine(isSeriesDate, "date AAAA-MM-JJ entre 2000 et 2199");
const Weekday = z.number().int().min(1).max(7);
export const RecurrenceEnd = z.discriminatedUnion("type", [
  z.object({ type: z.literal("jamais") }).strict(),
  z.object({ type: z.literal("date"), until: SeriesDate }).strict(),
  z.object({ type: z.literal("nombre"), count: z.number().int().min(1).max(MAX_OCCURRENCES) }).strict(),
]);
/**
 * Mensuel : le jour du mois (31 = dernier jour d'un mois plus court), le n-ième jour de semaine (1er à 4e, ou -1 = dernier),
 * ou le premier / dernier jour ouvré du mois.
 */
export const MonthlyRule = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("jour"), day: z.number().int().min(1).max(31) }).strict(),
  z.object({ mode: z.literal("rang"), nth: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(-1)]), weekday: Weekday }).strict(),
  z.object({ mode: z.literal("ouvre"), which: z.enum(["premier", "dernier"]) }).strict(),
]);
export const Recurrence = z.discriminatedUnion("freq", [
  z.object({ freq: z.literal("jour"), interval: z.number().int().min(1).max(RECURRENCE_INTERVAL_MAX.jour), workdaysOnly: z.boolean().default(false), end: RecurrenceEnd }).strict(),
  z.object({
    freq: z.literal("semaine"),
    interval: z.number().int().min(1).max(RECURRENCE_INTERVAL_MAX.semaine),
    weekdays: z.array(Weekday).min(1, "Choisissez au moins un jour").max(7).refine((a) => new Set(a).size === a.length, "jour en double").transform((a) => [...a].sort((x, y) => x - y)),
    end: RecurrenceEnd,
  }).strict(),
  z.object({ freq: z.literal("mois"), interval: z.number().int().min(1).max(RECURRENCE_INTERVAL_MAX.mois), monthly: MonthlyRule, end: RecurrenceEnd }).strict(),
  z.object({ freq: z.literal("an"), interval: z.number().int().min(1).max(RECURRENCE_INTERVAL_MAX.an), end: RecurrenceEnd }).strict(),
]);
export type Recurrence = z.output<typeof Recurrence>;
export type RecurrenceInput = z.input<typeof Recurrence>;
export type RecurrenceFreq = Recurrence["freq"];

/** Jour non travaillé (numéro de jour) : jours non travaillés de la personne, ou lun-ven pour une équipe, et jours fériés. */
export type OffDay = (n: number) => boolean;

/** Problème de cohérence entre la règle et sa date de début (message clair), sinon null. */
export function recurrenceProblem(r: Recurrence, start: string): string | null {
  if (!isSeriesDate(start)) return "Une tâche récurrente demande une date entre 2000 et 2199";
  if (r.end.type === "date" && r.end.until < start) return "La fin de la répétition doit suivre la date de la tâche";
  return null;
}

/**
 * Dates de la règle, dans l'ordre, entre max(start, from) et to inclus, au plus `max`. Chaque fréquence saute directement
 * à la première période utile (une série ancienne ne se reparcourt pas depuis son début) ; le nombre de tours est borné
 * par l'écart from → to, même si aucune date ne convient (ex. tous les 7 jours, jours ouvrés seulement, un samedi).
 */
export function recurrenceDates(r: Recurrence, start: string, o: { from?: string; to: string; max: number; isOff?: OffDay }): string[] {
  const out: string[] = [];
  const s = dayNumber(start);
  const lo = Math.max(s, o.from ? dayNumber(o.from) : s);
  const hi = dayNumber(o.to < SERIES_MAX_DATE ? o.to : SERIES_MAX_DATE);
  const max = Math.max(0, Math.min(o.max, MAX_OCCURRENCES * 100));
  const off = o.isOff ?? (() => false);
  const push = (d: number) => {
    if (d >= lo && d <= hi) out.push(fromDayNumber(d));
    return out.length >= max;
  };
  if (!max || lo > hi) return out;
  const n = r.interval;
  if (r.freq === "jour") {
    for (let d = s + Math.ceil((lo - s) / n) * n; d <= hi; d += n) if ((!r.workdaysOnly || !off(d)) && push(d)) break;
    return out;
  }
  if (r.freq === "semaine") {
    const w0 = s - (isoWeekday(s) - 1); // lundi de la semaine de début
    const wLo = lo - (isoWeekday(lo) - 1);
    for (let k = Math.ceil((wLo - w0) / 7 / n) * n; w0 + k * 7 <= hi; k += n) {
      for (const wd of r.weekdays) if (push(w0 + k * 7 + wd - 1)) return out;
    }
    return out;
  }
  const sy = Number(start.slice(0, 4));
  const sm = Number(start.slice(5, 7)) - 1;
  const loDate = fromDayNumber(lo);
  if (r.freq === "an") {
    const sd = Number(start.slice(8, 10));
    for (let k = Math.ceil((Number(loDate.slice(0, 4)) - sy) / n) * n; dn(sy + k, sm, 1) <= hi; k += n) {
      if (push(dn(sy + k, sm, Math.min(sd, daysInMonth(sy + k, sm))))) break; // 29 février → 28 hors année bissextile
    }
    return out;
  }
  const mLo = (Number(loDate.slice(0, 4)) - sy) * 12 + Number(loDate.slice(5, 7)) - 1 - sm;
  for (let k = Math.ceil(mLo / n) * n; ; k += n) {
    const y = sy + Math.floor((sm + k) / 12);
    const m = (sm + k) % 12;
    if (dn(y, m, 1) > hi) break;
    const d = dateInMonth(r.monthly, y, m, off);
    if (d !== null && push(d)) break;
  }
  return out;
}

function dateInMonth(m: z.output<typeof MonthlyRule>, y: number, m0: number, off: OffDay): number | null {
  const len = daysInMonth(y, m0);
  const first = dn(y, m0, 1);
  const last = first + len - 1;
  if (m.mode === "jour") return dn(y, m0, Math.min(m.day, len)); // le 31 → dernier jour d'un mois plus court
  if (m.mode === "rang") {
    if (m.nth === -1) return last - ((isoWeekday(last) - m.weekday + 7) % 7);
    return first + ((m.weekday - isoWeekday(first) + 7) % 7) + (m.nth - 1) * 7;
  }
  if (m.which === "premier") {
    for (let d = first; d <= last; d++) if (!off(d)) return d;
  } else {
    for (let d = last; d >= first; d--) if (!off(d)) return d;
  }
  return null; // aucun jour ouvré ce mois-ci : mois sauté
}

/** Dernière date de la série : fin « jusqu'au », date de la N-ième occurrence, ou null (jamais). */
export function seriesUntil(r: Recurrence, start: string, isOff?: OffDay): string | null {
  if (r.end.type === "jamais") return null;
  if (r.end.type === "date") return r.end.until;
  const dates = recurrenceDates(r, start, { to: SERIES_MAX_DATE, max: r.end.count, isOff });
  return dates.at(-1) ?? start;
}

// ── Résumé lisible ──
const DAY_NAMES = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];
const MONTH_NAMES = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const NTH = { 1: "premier", 2: "deuxième", 3: "troisième", 4: "quatrième", [-1]: "dernier" } as Record<number, string>;
const frDate = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const join = (a: string[]) => (a.length < 2 ? (a[0] ?? "") : `${a.slice(0, -1).join(", ")} et ${a.at(-1)}`);
const dayOfMonth = (d: number) => (d === 1 ? "1er" : String(d));

/** Jours de semaine : « le mardi et le jeudi », « du lundi au vendredi » (plage d'au moins trois jours consécutifs). */
function weekdaysText(days: number[]): string {
  const first = days[0]!;
  if (days.length >= 3 && days.every((d, i) => d === first + i)) return `du ${DAY_NAMES[first - 1]} au ${DAY_NAMES[days.at(-1)! - 1]}`;
  return join(days.map((d) => `le ${DAY_NAMES[d - 1]}`));
}

/**
 * Résumé en français, calculé à l'identique par le serveur et l'interface : « Toutes les semaines le mardi et le jeudi,
 * jusqu'au 31/12/2026 ». `start` (date de début) précise le jour d'une règle annuelle.
 */
export function recurrenceSummary(r: Recurrence, start?: string | null): string {
  const n = r.interval;
  let head: string;
  if (r.freq === "jour") head = n === 1 ? (r.workdaysOnly ? "Tous les jours ouvrés" : "Tous les jours") : `Tous les ${n} jours${r.workdaysOnly ? " (jours ouvrés seulement)" : ""}`;
  else if (r.freq === "semaine") head = `${n === 1 ? "Toutes les semaines" : `Toutes les ${n} semaines`} ${weekdaysText(r.weekdays)}`;
  else if (r.freq === "an") {
    const when = start && isSeriesDate(start) ? ` le ${dayOfMonth(Number(start.slice(8, 10)))} ${MONTH_NAMES[Number(start.slice(5, 7)) - 1]}` : "";
    head = `${n === 1 ? "Tous les ans" : `Tous les ${n} ans`}${when}`;
  } else {
    const m = r.monthly;
    const when = m.mode === "jour"
      ? `le ${dayOfMonth(m.day)}${m.day > 28 ? " (ou le dernier jour du mois)" : ""}`
      : m.mode === "rang" ? `le ${NTH[m.nth]} ${DAY_NAMES[m.weekday - 1]}` : `le ${m.which} jour ouvré`;
    head = `${n === 1 ? "Tous les mois" : `Tous les ${n} mois`} ${when}`;
  }
  const end = r.end.type === "date" ? `, jusqu'au ${frDate(r.end.until)}` : r.end.type === "nombre" ? `, ${r.end.count} fois` : "";
  return head + end;
}
