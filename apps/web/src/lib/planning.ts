import { type Absence, type Holiday, type Task, type TimeSlot, shiftSlots, slotsMinutes, slotsText, taskSlots } from "@vaeom/shared";
import { hhmm, minutes } from "./dates";

/**
 * Aide au placement d'une tâche (panneau de planning du formulaire, « caler » une tâche, glisser-déposer dans l'agenda).
 * Purement indicatif : le serveur revérifie les droits et les valeurs ; ces avertissements ne bloquent rien.
 */

/**
 * Créneau visé : un jour, avec ou sans heures (sans heure = « la journée »). `slots` : tous les créneaux d'une tâche qui
 * en a plusieurs (ADR-011), à l'arrivée ; startTime / endTime sont alors leur enveloppe.
 */
export type Slot = { date: string; startTime: string | null; endTime: string | null; slots?: TimeSlot[] };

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

/**
 * Temps prévu d'une tâche ce jour-là, en minutes (charge) : somme de ses créneaux, jamais l'enveloppe du premier au
 * dernier ; sans heure, son estimation ; sinon 0.
 */
export function plannedMinutes(t: Pick<Task, "startTime" | "endTime" | "estimateMinutes" | "slots">): number {
  const list = taskSlots(t);
  if (list.length > 1) return slotsMinutes(list);
  if (t.startTime && t.endTime && minutes(t.endTime) > minutes(t.startTime)) return minutes(t.endTime) - minutes(t.startTime);
  return t.estimateMinutes ?? 0;
}

/** Créneaux horaires à afficher d'une tâche (un bloc chacun) : ceux qui ont un début et une fin. */
export const timedSlots = (t: Pick<Task, "startTime" | "endTime" | "slots">): TimeSlot[] => taskSlots(t).filter((x) => !!x.endTime);

/** Heures d'une tâche en texte : « 09:00–10:00 », ou « 11:00–12:00, 15:00–16:00 » (plusieurs créneaux) ; "" sans heure. */
export function timesText(t: Pick<Task, "startTime" | "endTime" | "slots">): string {
  const list = taskSlots(t);
  if (list.length > 1) return slotsText(list);
  return t.startTime ? `${t.startTime}${t.endTime ? `–${t.endTime}` : ""}` : "";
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
  // Conflits par créneau (ADR-011) : chaque créneau de la tâche contre chaque créneau des autres ; un avertissement par tâche.
  const spans: [number, number][] = (slot.slots && slot.slots.length > 1 ? slot.slots : [{ startTime: slot.startTime, endTime: slot.endTime }])
    .flatMap((x) => (x.startTime && x.endTime ? [[minutes(x.startTime), minutes(x.endTime)] as [number, number]] : []));
  const span: [number, number] | null = spans.length ? [spans[0]![0], spans.at(-1)![1]] : null;
  if (spans.length) {
    for (const t of ctx.tasks) {
      if (t.id === ctx.exceptId || t.date !== slot.date || !t.startTime || !t.endTime || t.status === "fait" || t.cancelled) continue;
      const hit = timedSlots(t).find((o) => spans.some((sp) => overlaps(sp, [minutes(o.startTime), minutes(o.endTime!)])));
      if (hit) out.push({ kind: "chevauchement", text: `Chevauche « ${t.title} » (${hit.startTime}–${hit.endTime})` });
    }
  }
  for (const a of ctx.absences ?? []) {
    if (slot.date < a.startDate || slot.date > a.endDate) continue;
    if (ctx.people && !ctx.people.includes(a.userId)) continue;
    if (span && !spans.some((sp) => overlaps(sp, absSpan(a)))) continue;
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
 * Tâche à plusieurs créneaux : `index` = créneau déplacé ; tous les créneaux sont décalés du même écart (même jour).
 * null : un créneau déborderait sur un autre jour (déplacement refusé).
 */
export function moveSlot(task: Pick<Task, "startTime" | "endTime" | "estimateMinutes" | "slots">, date: string, start?: string | null, index = 0): Slot | null {
  const list = taskSlots(task);
  if (list.length > 1) {
    if (start === null) return { date, startTime: null, endTime: null, slots: [] };
    const moved = start === undefined ? list : shiftSlots(list, minutes(start) - minutes(list[Math.min(index, list.length - 1)]!.startTime));
    if (!moved) return null;
    return { date, startTime: moved[0]!.startTime, endTime: moved.at(-1)!.endTime, slots: moved };
  }
  if (start === undefined) return { date, startTime: task.startTime, endTime: task.endTime };
  return placeAt(date, start, task);
}

/** Créneau actuel d'une tâche (point de départ d'un déplacement). */
export const slotOf = (t: Pick<Task, "date" | "startTime" | "endTime" | "slots">): Slot => {
  const list = taskSlots(t);
  return { date: t.date ?? "", startTime: t.startTime, endTime: t.endTime, ...(list.length > 1 ? { slots: list } : {}) };
};

const slotsKey = (s: Slot) => JSON.stringify(s.slots && s.slots.length > 1 ? s.slots : []);
/** Même créneau (déposer une tâche là où elle est déjà ne fait rien). */
export const sameSlot = (a: Slot, b: Slot) => a.date === b.date && a.startTime === b.startTime && a.endTime === b.endTime && slotsKey(a) === slotsKey(b);
