import type { TimeSlot } from "@vaeom/shared";
import type { Db } from "./db.js";
import { toLocal } from "./time.js";

/**
 * Créneaux multiples d'une tâche (ADR-011, migration 25). tasks.start_at / tasks.end_at gardent l'enveloppe (début du
 * premier créneau, fin du dernier) ; la table task_slots ne détaille les créneaux qu'à partir de 2. Une tâche à un seul
 * créneau n'y a aucune ligne : elle se lit et s'écrit exactement comme avant.
 */

/** Créneau tel que stocké : instants UTC (ADR-005), calculés par le serveur. */
export type SlotCols = { start_at: string; end_at: string };

/** Remplace les créneaux détaillés de la tâche (moins de 2 : aucune ligne). Dans la transaction de l'appelant. */
export function writeSlots(db: Db, taskId: number, slots: readonly SlotCols[]) {
  db.prepare("DELETE FROM task_slots WHERE task_id=?").run(taskId);
  if (slots.length < 2) return;
  const ins = db.prepare("INSERT INTO task_slots(task_id,position,start_at,end_at) VALUES(?,?,?,?)");
  slots.forEach((s, i) => ins.run(taskId, i, s.start_at, s.end_at));
}

/** Créneaux détaillés stockés d'une tâche, dans l'ordre ([] pour une tâche à un seul créneau ou sans heure). */
export const slotRowsOf = (db: Db, taskId: number) =>
  db.prepare("SELECT start_at, end_at FROM task_slots WHERE task_id=? ORDER BY position").all(taskId) as SlotCols[];

/** Créneaux détaillés de toutes ces tâches en une requête (clé primaire), en heures murales du fuseau. */
export function slotsByTask(db: Db, ids: readonly number[], tz: string): Map<number, TimeSlot[]> {
  const out = new Map<number, TimeSlot[]>();
  if (!ids.length) return out;
  const rows = db.prepare("SELECT task_id, start_at, end_at FROM task_slots WHERE task_id IN (SELECT value FROM json_each(?)) ORDER BY task_id, position")
    .all(JSON.stringify(ids)) as (SlotCols & { task_id: number })[];
  for (const r of rows) {
    const list = out.get(r.task_id) ?? [];
    list.push({ startTime: toLocal(r.start_at, tz).time, endTime: toLocal(r.end_at, tz).time });
    out.set(r.task_id, list);
  }
  return out;
}

/**
 * Créneaux convertis en instants (fuseau de l'installation) qui ne sont plus dans l'ordre : une heure inexistante (passage
 * à l'heure d'été, de 02:00 à 03:00 à Paris) est décalée vers l'avant (toInstant), un créneau peut alors chevaucher le
 * suivant ou finir avant de commencer. Stockés tels quels, ils seraient relus faux et bloqueraient toute modification de
 * la tâche (règles revérifiées à chaque PATCH). Instants ISO de même forme : la comparaison de chaînes suffit.
 */
export function slotColsProblem(slots: readonly SlotCols[]): string | null {
  const bad = slots.some((s, i) => s.end_at <= s.start_at || (i > 0 && s.start_at < slots[i - 1]!.end_at));
  return bad ? "Un créneau tombe dans l'heure qui n'existe pas ce jour-là (passage à l'heure d'été) : choisissez d'autres heures" : null;
}

/** Mêmes créneaux (stockés) : comparaison exacte des instants, dans l'ordre. */
export const sameSlotCols = (a: readonly SlotCols[], b: readonly SlotCols[]) =>
  a.length === b.length && a.every((s, i) => s.start_at === b[i]!.start_at && s.end_at === b[i]!.end_at);
