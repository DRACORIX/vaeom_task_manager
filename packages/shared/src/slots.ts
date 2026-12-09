import { z } from "zod";

// ── Créneaux horaires d'une tâche (ADR-011) ─────────────────────────
// Une tâche peut avoir plusieurs créneaux, TOUJOURS le même jour (sa date) : 11:00-12:00, 15:00-16:00, 18:00-19:00.
// Des créneaux sur des jours différents relèvent d'une série (ADR-009). Mêmes règles et mêmes messages côté formulaire
// et côté serveur. Ce module n'importe rien de index.ts (qui le réexporte) : pas de cycle à l'évaluation.

/** Créneaux au plus pour une même tâche. */
export const MAX_SLOTS = 8;
const WALL_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Un créneau : heures murales « HH:MM » sur la date de la tâche. Fin facultative seulement pour un créneau seul. */
export const TimeSlot = z.object({
  startTime: z.string().regex(WALL_RE, "heure HH:MM"),
  endTime: z.string().regex(WALL_RE, "heure HH:MM").nullable().default(null),
}).strict();
export type TimeSlot = { startTime: string; endTime: string | null };
export const TimeSlots = z.array(TimeSlot).max(MAX_SLOTS, `${MAX_SLOTS} créneaux au plus`);

/** Message d'une liste non triée : le formulaire, qui trie avant l'envoi, ne le montre pas. */
export const SLOTS_ORDER_PROBLEM = "Les créneaux doivent être dans l'ordre des heures";

const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/**
 * Règles d'une liste de créneaux, dans l'ordre donné (les numéros des messages sont les rangs de cette liste) :
 * au plus MAX_SLOTS, une date obligatoire, début avant fin, fin obligatoire dès qu'il y a plusieurs créneaux, pas de
 * chevauchement (deux créneaux contigus, 11:00-12:00 puis 12:00-13:00, sont permis), triés par heure de début.
 * Le formulaire trie les créneaux avant l'envoi ; le serveur refuse une liste non triée.
 */
export function slotsProblem(date: string | null | undefined, slots: readonly TimeSlot[]): string | null {
  if (!slots.length) return null;
  if (slots.length > MAX_SLOTS) return `${MAX_SLOTS} créneaux au plus`;
  if (!date) return "Une heure demande une date";
  const multi = slots.length > 1;
  for (const [i, s] of slots.entries()) {
    const n = multi ? `Créneau ${i + 1} : ` : "";
    if (!s.endTime) {
      if (multi) return `${n}indiquez l'heure de fin`;
      continue;
    }
    if (s.endTime <= s.startTime) return multi ? `${n}la fin doit être après le début` : "La fin doit être après le début";
  }
  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      const a = slots[i]!;
      const b = slots[j]!;
      if (a.startTime < b.endTime! && b.startTime < a.endTime!) return `Les créneaux ${i + 1} et ${j + 1} se chevauchent`;
    }
  }
  for (let i = 1; i < slots.length; i++) {
    if (slots[i]!.startTime < slots[i - 1]!.startTime) return SLOTS_ORDER_PROBLEM;
  }
  return null;
}

/** Créneaux triés par heure de début (copie). */
export const sortSlots = (slots: readonly TimeSlot[]): TimeSlot[] => [...slots].sort((a, b) => a.startTime.localeCompare(b.startTime));

/**
 * Créneaux d'une tâche telle que servie par l'API : `slots` s'il est présent et non vide, sinon le créneau unique
 * (startTime, endTime) d'une réponse plus ancienne, sinon aucun.
 */
export function taskSlots(t: { startTime: string | null; endTime: string | null; slots?: readonly TimeSlot[] | null }): TimeSlot[] {
  if (t.slots?.length) return [...t.slots];
  return t.startTime ? [{ startTime: t.startTime, endTime: t.endTime }] : [];
}

/** Durée totale des créneaux, en minutes (les créneaux sans fin ne comptent pas). Charge : somme, jamais l'enveloppe. */
export const slotsMinutes = (slots: readonly TimeSlot[]) => slots.reduce((s, x) => s + (x.endTime && x.endTime > x.startTime ? mins(x.endTime) - mins(x.startTime) : 0), 0);

/**
 * Tous les créneaux décalés de `delta` minutes (même jour), durées et écarts gardés ; null si un créneau sortirait
 * de la journée (avant 00:00 ou après 23:59).
 */
export function shiftSlots(slots: readonly TimeSlot[], delta: number): TimeSlot[] | null {
  const out: TimeSlot[] = [];
  for (const s of slots) {
    const a = mins(s.startTime) + delta;
    const b = s.endTime ? mins(s.endTime) + delta : null;
    if (a < 0 || a > 23 * 60 + 59 || (b !== null && (b < 0 || b > 23 * 60 + 59))) return null;
    out.push({ startTime: hhmm(a), endTime: b === null ? null : hhmm(b) });
  }
  return out;
}

/** Créneaux décalés pour que le premier commence à `start` (proposition acceptée, déplacement) ; null s'ils débordent du jour. */
export const slotsStartingAt = (slots: readonly TimeSlot[], start: string) => (slots.length ? shiftSlots(slots, mins(start) - mins(slots[0]!.startTime)) : []);

/** Texte des créneaux : « 11:00–12:00, 15:00–16:00 » (format des heures de l'application). */
export const slotsText = (slots: readonly TimeSlot[]) => slots.map((s) => `${s.startTime}${s.endTime ? `–${s.endTime}` : ""}`).join(", ");

const CONSISTENT = "Avec plusieurs créneaux, l'heure de début est celle du premier et l'heure de fin celle du dernier";

/**
 * Règles de `slots` dans une saisie qui donne aussi startTime / endTime (formes d'avant les créneaux) : startTime et
 * endTime, s'ils sont donnés, doivent être le début du premier créneau et la fin du dernier (ou du créneau seul).
 * `slots` vide = aucune heure : startTime et endTime doivent alors être absents ou nuls.
 */
export function slotsInputProblem(t: { date?: string | null; startTime?: string | null; endTime?: string | null; slots?: readonly TimeSlot[] | null }): string | null {
  if (!t.slots) return null;
  const s = t.slots;
  if (!s.length) return t.startTime || t.endTime ? "Créneaux vides : retirez aussi les heures de début et de fin" : null;
  if (t.startTime && t.startTime !== s[0]!.startTime) return CONSISTENT;
  if (t.endTime && t.endTime !== s.at(-1)!.endTime) return CONSISTENT;
  return slotsProblem(t.date, s);
}
