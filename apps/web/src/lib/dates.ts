// Dates civiles « AAAA-MM-JJ » manipulées en UTC pur : aucun décalage lié au fuseau du navigateur (ADR-005).

export type View = "cinq" | "trimestre" | "mois" | "semaine" | "jour";
/** Nombre de mois des vues en colonnes (3 mois, 5 mois). */
export const monthsOf = (v: View) => (v === "cinq" ? 5 : v === "trimestre" ? 3 : 1);

export const parse = (d: string) => new Date(`${d}T00:00:00Z`);
export const iso = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => iso(new Date(parse(d).getTime() + n * 864e5));
export const dow = (d: string) => (parse(d).getUTCDay() + 6) % 7; // lundi = 0 … dimanche = 6
export const isWeekend = (d: string) => dow(d) >= 5;
export const startOfWeek = (d: string) => addDays(d, -dow(d));
export const startOfMonth = (d: string) => `${d.slice(0, 7)}-01`;
export function addMonths(d: string, n: number) {
  const x = parse(startOfMonth(d));
  x.setUTCMonth(x.getUTCMonth() + n);
  return iso(x);
}
export const range = (from: string, n: number) => Array.from({ length: n }, (_, i) => addDays(from, i));

/**
 * Jours de la vue semaine.
 * « lundi » : semaine civile (lundi → dimanche). « jour » : fenêtre glissante où le jour donné occupe la colonne `at`
 * (0 = 1re colonne). Les week-ends masqués sont sautés (5 colonnes au lieu de 7) ; `at` est borné au nombre de colonnes.
 */
export function weekDays(d: string, mode: "lundi" | "jour", weekends: boolean, at = 0): string[] {
  const keep = (x: string) => weekends || !isWeekend(x);
  if (mode === "lundi") return range(startOfWeek(d), 7).filter(keep);
  const n = weekends ? 7 : 5;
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

/** Grille du mois : semaines complètes du lundi au dimanche (5 ou 6 lignes). */
export function monthGrid(d: string): string[][] {
  const first = startOfMonth(d);
  const start = startOfWeek(first);
  const next = addMonths(first, 1);
  const weeks: string[][] = [];
  for (let w = start; w < next; w = addDays(w, 7)) weeks.push(range(w, 7));
  return weeks;
}

/** Jours visibles d'une vue (pour charger tâches et fériés). */
export function visibleDays(view: View, d: string): string[] {
  if (view === "jour") return [d];
  if (view === "semaine") return range(startOfWeek(d), 7);
  if (view === "trimestre" || view === "cinq") {
    const a = startOfMonth(d);
    const end = addDays(addMonths(a, monthsOf(view)), -1);
    return range(a, Math.round((parse(end).getTime() - parse(a).getTime()) / 864e5) + 1);
  }
  return monthGrid(d).flat();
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

export function periodLabel(view: View, d: string) {
  if (view === "jour") return longDate(d);
  if (view === "trimestre" || view === "cinq") {
    const a = parse(startOfMonth(d));
    const b = parse(addMonths(d, monthsOf(view) - 1));
    const y = a.getUTCFullYear() === b.getUTCFullYear();
    return cap(`${fmt({ month: "long", ...(y ? {} : { year: "numeric" }) }).format(a)} – ${fmt({ month: "long", year: "numeric" }).format(b)}`);
  }
  if (view === "mois") return cap(fmt({ month: "long", year: "numeric" }).format(parse(d)));
  return spanLabel(startOfWeek(d), addDays(startOfWeek(d), 6));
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
