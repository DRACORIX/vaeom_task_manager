import type { Db } from "./db.js";
import { type SlotCols, slotRowsOf, writeSlots } from "./slots.js";

/**
 * « Annuler l'action » après un déplacement de tâche (jour, heure) : le serveur garde, au moment du déplacement, une copie
 * de ce que le déplacement a changé (créneau, état de chaque attribution, rappels, notifications « replanifiée »), liée à
 * la tâche ET à la personne qui l'a déplacée, valable UNDO_TTL_MS, consommée par le retour arrière. Le client n'envoie
 * rien : ni liste de personnes ni états, qu'il pourrait forger. Le retour arrière n'est accepté que si la tâche n'a pas
 * changé depuis (updated_at identique) : une réponse, une modification ou un autre déplacement entre-temps le rendent caduc.
 * En mémoire seulement : un redémarrage du service fait expirer les retours arrière en cours (sans autre effet).
 */

export const UNDO_TTL_MS = 5 * 60_000;
const MAX_KEPT = 2000; // borne mémoire : au-delà, les plus anciennes copies tombent

type AssigneeState = { user_id: number; state: string; state_at: string | null; prop_date: string | null; prop_start: string | null; prop_end: string | null; prop_by: number | null };
type Notif = { id: number; user_id: number; kind: string; actor_id: number | null; task_id: number | null; team_id: number | null; detail: string; created_at: string };
export type MoveBefore = {
  timing: { due_date: string | null; start_at: string | null; end_at: string | null };
  slots: SlotCols[]; // créneaux détaillés (ADR-011), [] pour un seul créneau
  assignees: AssigneeState[];
  reminders: { id: number; fire_at: string | null; dismissed_at: string | null }[];
  reviews: { user_id: number; dismissed_at: string }[];
  notifs: Notif[]; // « replanifiée » non lues d'avant (un nouveau déplacement les remplace)
  maxNotif: number;
};
type Reminder = MoveBefore["reminders"][number];
/** written : valeurs que le déplacement a posées sur chaque rappel (un rappel reporté ou « vu » depuis n'est pas écrasé). */
type Snapshot = MoveBefore & { uid: number; expires: number; stamp: string; created: number[]; written: Reminder[] };
const remindersOf = (db: Db, taskId: number) => db.prepare("SELECT id, fire_at, dismissed_at FROM reminders WHERE task_id=? AND anchor <> 'date'").all(taskId) as Reminder[];

const stores = new WeakMap<Db, Map<number, Snapshot>>();
const storeOf = (db: Db) => {
  let s = stores.get(db);
  if (!s) stores.set(db, (s = new Map()));
  return s;
};

/** État d'avant le déplacement (dans la transaction, avant toute écriture). */
export function captureBefore(db: Db, taskId: number): MoveBefore {
  return {
    timing: db.prepare("SELECT due_date, start_at, end_at FROM tasks WHERE id=?").get(taskId) as MoveBefore["timing"],
    slots: slotRowsOf(db, taskId),
    assignees: db.prepare("SELECT user_id, state, state_at, prop_date, prop_start, prop_end, prop_by FROM task_assignees WHERE task_id=?").all(taskId) as AssigneeState[],
    reminders: remindersOf(db, taskId),
    reviews: db.prepare("SELECT user_id, dismissed_at FROM task_reviews WHERE task_id=?").all(taskId) as MoveBefore["reviews"],
    notifs: db.prepare("SELECT id, user_id, kind, actor_id, task_id, team_id, detail, created_at FROM notifications WHERE task_id=? AND kind='replanifiee' AND read_at IS NULL").all(taskId) as Notif[],
    maxNotif: (db.prepare("SELECT coalesce(max(id), 0) m FROM notifications").get() as { m: number }).m,
  };
}

/** Après le déplacement réussi : copie gardée pour `uid` seul (remplace toute copie précédente de la tâche). */
export function rememberMove(db: Db, taskId: number, uid: number, before: MoveBefore, at = Date.now()) {
  const stamp = (db.prepare("SELECT updated_at FROM tasks WHERE id=?").get(taskId) as { updated_at: string } | undefined)?.updated_at;
  if (!stamp) return;
  const created = (db.prepare("SELECT id FROM notifications WHERE task_id=? AND kind='replanifiee' AND id > ?").all(taskId, before.maxNotif) as { id: number }[]).map((n) => n.id);
  const store = storeOf(db);
  for (const [k, v] of store) if (v.expires <= at) store.delete(k);
  store.delete(taskId);
  store.set(taskId, { ...before, uid, expires: at + UNDO_TTL_MS, stamp, created, written: remindersOf(db, taskId) });
  while (store.size > MAX_KEPT) store.delete(store.keys().next().value!);
}

/** Copie utilisable par `uid` pour cette tâche, retirée du magasin (usage unique) ; null si absente, expirée ou d'un autre. */
export function takeMove(db: Db, taskId: number, uid: number, at = Date.now()): Snapshot | null {
  const store = storeOf(db);
  const s = store.get(taskId);
  if (!s || s.uid !== uid) return null; // la copie d'une autre personne reste à elle
  store.delete(taskId);
  return s.expires > at ? s : null;
}

/**
 * Remet ce que le déplacement avait changé (même transaction que l'appelant) : créneau (ou créneaux), état et contre-proposition de
 * chaque attribution encore présente (une personne retirée entre-temps n'est pas réattribuée), rappels, questions « tâche
 * passée », notifications « replanifiée » (celles du déplacement retirées, celles d'avant remises). Aucune notification
 * nouvelle. Renvoie les personnes dont la cloche change (signal à émettre par l'appelant, après la transaction).
 * Rappels (report, « vu ») et réponses n'avancent pas updated_at : un rappel n'est remis que s'il porte encore les valeurs
 * posées par le déplacement. Contre-proposition d'une personne supprimée depuis : prop_by NULL, comme ON DELETE SET NULL.
 */
export function applyUndo(db: Db, taskId: number, s: Snapshot, ts: string): number[] {
  db.prepare("UPDATE tasks SET due_date=?, start_at=?, end_at=?, updated_at=? WHERE id=?").run(s.timing.due_date, s.timing.start_at, s.timing.end_at, ts, taskId);
  writeSlots(db, taskId, s.slots);
  const state = db.prepare(`UPDATE task_assignees SET state=?1, prop_date=?2, prop_start=?3, prop_end=?4,
    prop_by = CASE WHEN EXISTS (SELECT 1 FROM users WHERE id = ?5) THEN ?5 END WHERE task_id=?6 AND user_id=?7`);
  // Second temps : le déclencheur task_assignees_state_at vient de dater le changement ; on remet la date d'avant.
  const stateAt = db.prepare("UPDATE task_assignees SET state_at=? WHERE task_id=? AND user_id=?");
  for (const a of s.assignees) {
    state.run(a.state, a.prop_date, a.prop_start, a.prop_end, a.prop_by, taskId, a.user_id);
    stateAt.run(a.state_at, taskId, a.user_id);
  }
  const rem = db.prepare("UPDATE reminders SET fire_at=?, dismissed_at=? WHERE id=? AND task_id=? AND fire_at IS ? AND dismissed_at IS ?");
  const wrote = new Map(s.written.map((w) => [w.id, w]));
  for (const r of s.reminders) {
    const w = wrote.get(r.id);
    if (w) rem.run(r.fire_at, r.dismissed_at, r.id, taskId, w.fire_at, w.dismissed_at);
  }
  const rev = db.prepare("INSERT OR IGNORE INTO task_reviews(task_id,user_id,dismissed_at) SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM users WHERE id = ?2)");
  for (const r of s.reviews) rev.run(taskId, r.user_id, r.dismissed_at);
  const dropped = s.created.length
    ? (db.prepare("DELETE FROM notifications WHERE task_id=? AND kind='replanifiee' AND read_at IS NULL AND id IN (SELECT value FROM json_each(?)) RETURNING user_id").all(taskId, JSON.stringify(s.created)) as { user_id: number }[]).map((n) => n.user_id)
    : [];
  // Notification d'avant remplacée par celle du déplacement : remise telle quelle (même identifiant, même date).
  const back = db.prepare(`INSERT OR IGNORE INTO notifications(id,user_id,kind,actor_id,task_id,team_id,detail,created_at)
    SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8 WHERE EXISTS (SELECT 1 FROM users WHERE id = ?2) AND (?4 IS NULL OR EXISTS (SELECT 1 FROM users WHERE id = ?4))`);
  const restored: number[] = [];
  for (const n of s.notifs) {
    if (!dropped.includes(n.user_id)) continue;
    if (Number(back.run(n.id, n.user_id, n.kind, n.actor_id, n.task_id, n.team_id, n.detail, n.created_at).changes)) restored.push(n.user_id);
  }
  return [...new Set([...dropped, ...restored])];
}
