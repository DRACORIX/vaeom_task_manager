import type { Absence, Holiday, Task } from "@vaeom/shared";
import { hhmm, minutes } from "./dates";

/**
 * Aide au placement d'une tâche (panneau de planning du formulaire, « caler » une tâche, glisser-déposer dans l'agenda).
 * Purement indicatif : le serveur revérifie les droits et les valeurs ; ces avertissements ne bloquent rien.
 */

/** Créneau visé : un jour, avec ou sans heures (sans heure = « la journée »). */
export type Slot = { date: string; startTime: string | null; endTime: string | null };

/** Durée par défaut d'un créneau posé sans durée connue (minutes). */
export const DEFAULT_SLOT_MIN = 60;

/** Fin de journée : un créneau ne déborde jamais sur le lendemain. */
const DAY_END = 24 * 60 - 1;

/**
 * Durée à conserver quand on déplace une tâche : celle de son créneau actuel, sinon son estimation, sinon 1 h.
 * Toujours entre 5 min et la fin de la journée.
 */
export function durationOf(x: { startTime?: string | null; endTime?: string | null; estimateMinutes?: number | null }): number {
  if (x.startTime && x.endTime && minutes(x.endTime) > minutes(x.startTime)) return minutes(x.endTime) - minutes(x.startTime);
  if (x.estimateMinutes && x.estimateMinutes > 0) return x.estimateMinutes;
  return DEFAULT_SLOT_MIN;
}

/** Créneau obtenu en posant la tâche à `date` / `start` (null = la journée), durée conservée, borné à la journée. */
export function placeAt(date: string, start: string | null, x: Parameters<typeof durationOf>[0]): Slot {
  if (!start) return { date, startTime: null, endTime: null };
  const s = minutes(start);
  const e = Math.min(DAY_END, s + Math.max(5, durationOf(x)));
  return { date, startTime: start, endTime: hhmm(e) };
}

/** Arrondi d'une position en minutes au pas donné (15 min par défaut), dans la journée. */
export const snap = (m: number, step = 15) => Math.max(0, Math.min(DAY_END - step + 1, Math.round(m / step) * step));

export type Warning = { kind: "chevauchement" | "absence" | "ferie" | "non_travaille" | "passe"; text: string };

const overlaps = (a: [number, number], b: [number, number]) => a[0] < b[1] && b[0] < a[1];
/** Créneau d'une absence en minutes : matin jusqu'à midi, après-midi à partir de midi, journée entière sinon. */
const absSpan = (a: Absence): [number, number] => (a.period === "matin" ? [0, 12 * 60] : a.period === "apres_midi" ? [12 * 60, 24 * 60] : [0, 24 * 60]);

/**
 * Avertissements pour un créneau : chevauchement avec d'autres tâches minutées du même jour (hors `exceptId`, hors
 * tâches faites ou annulées), absence ce jour-là (de `people` si donné, sinon de n'importe qui), jour férié, jour non
 * travaillé, date passée. Un créneau sans heure ne chevauche rien (la journée), mais les autres avertissements valent.
 */
export function warningsFor(slot: Slot, ctx: {
  tasks: readonly Task[]; absences?: readonly Absence[]; holidays?: readonly Holiday[]; exceptId?: number; people?: readonly number[];
  isOff?: (d: string) => boolean; today?: string;
}): Warning[] {
  const out: Warning[] = [];
  const span: [number, number] | null = slot.startTime && slot.endTime ? [minutes(slot.startTime), minutes(slot.endTime)] : null;
  if (span) {
    for (const t of ctx.tasks) {
      if (t.id === ctx.exceptId || t.date !== slot.date || !t.startTime || !t.endTime || t.status === "fait" || t.cancelled) continue;
      if (overlaps(span, [minutes(t.startTime), minutes(t.endTime)])) out.push({ kind: "chevauchement", text: `Chevauche « ${t.title} » (${t.startTime}–${t.endTime})` });
    }
  }
  for (const a of ctx.absences ?? []) {
    if (slot.date < a.startDate || slot.date > a.endDate) continue;
    if (ctx.people && !ctx.people.includes(a.userId)) continue;
    if (span && !overlaps(span, absSpan(a))) continue;
    out.push({ kind: "absence", text: `${a.mine ? "Vous êtes absent·e" : `${a.userName} est absent·e`} ce jour-là${a.period === "journee" ? "" : a.period === "matin" ? " (matin)" : " (après-midi)"}` });
  }
  const h = ctx.holidays?.find((x) => x.date === slot.date);
  if (h) out.push({ kind: "ferie", text: `${h.label} : jour ${h.custom ? "de l'entreprise" : "férié"}` });
  else if (ctx.isOff?.(slot.date)) out.push({ kind: "non_travaille", text: "Jour non travaillé" });
  if (ctx.today && slot.date < ctx.today) out.push({ kind: "passe", text: "Date passée" });
  return out;
}

/**
 * Créneau d'arrivée d'un déplacement (glisser-déposer, « caler ») : `start` absent = un jour seulement (vues mois, les
 * heures actuelles sont conservées) ; `null` = la journée (heures retirées) ; une heure = posée là, durée conservée.
 */
export function moveSlot(task: Pick<Task, "startTime" | "endTime" | "estimateMinutes">, date: string, start?: string | null): Slot {
  if (start === undefined) return { date, startTime: task.startTime, endTime: task.endTime };
  return placeAt(date, start, task);
}

/** Même créneau (déposer une tâche là où elle est déjà ne fait rien). */
export const sameSlot = (a: Slot, b: Slot) => a.date === b.date && a.startTime === b.startTime && a.endTime === b.endTime;
