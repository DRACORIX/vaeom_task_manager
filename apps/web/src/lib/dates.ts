// Dates civiles « AAAA-MM-JJ » manipulées en UTC pur : aucun décalage lié au fuseau du navigateur (ADR-005).

export type View = "mois" | "semaine" | "jour";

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
  if (view === "mois") return cap(fmt({ month: "long", year: "numeric" }).format(parse(d)));
  const a = startOfWeek(d);
  const b = addDays(a, 6);
  const sameMonth = a.slice(0, 7) === b.slice(0, 7);
  const left = sameMonth ? String(dayNum(a)) : fmt({ day: "numeric", month: "short" }).format(parse(a));
  return `Semaine du ${left} au ${fmt({ day: "numeric", month: "long", year: "numeric" }).format(parse(b))}`;
}

/** Heure murale actuelle dans le fuseau de l'instance (« 14:25 »). */
export const nowTime = (tz: string) => new Intl.DateTimeFormat("fr-FR", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
export const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
