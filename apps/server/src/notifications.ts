import type { FastifyInstance } from "fastify";
import { ALL_PERMS, type AppNotification, type NotifKind, type NotificationList, TEAM_PERMS, type TimeSlot, slotsText } from "@vaeom/shared";
import { type Db, now } from "./db.js";
import { HttpError, IdParam, noContent } from "./http.js";
import { publish } from "./events.js";
import { displayName } from "./users.js";

const KEEP_DAYS = 60;
const KEEP_MAX = 200;
/** Notifications « droits » non lues gardées par personne et par équipe ou partage (les changements ne se remplacent pas). */
export const RIGHTS_MAX = 20;
/**
 * Notification « droits » d'équipe qui annonce un ajout par la gestion (S-10, S-11) : détail = ce préfixe suivi de
 * {"person","team"} en JSON (noms figés au moment de l'ajout). Pas de nouveau type : la contrainte CHECK de la table
 * n'en connaît pas d'autre, et « droits » d'équipe n'est montrée qu'aux membres de l'équipe.
 */
export const MEMBER_ADDED = "+membre:";

/**
 * « lun. 23 nov. · 10:00–11:00 » (date civile et heures murales déjà dans le fuseau de l'instance). Plusieurs créneaux
 * (ADR-011) : « lun. 23 nov. · 11:00–12:00, 15:00–16:00 ».
 */
export const whenText = (date: string | null, start: string | null, end: string | null, slots?: readonly TimeSlot[] | null) =>
  !date ? "" : `${new Date(`${date}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}${
    slots && slots.length > 1 ? ` · ${slotsText(slots)}` : start ? ` · ${start}${end ? `–${end}` : ""}` : ""}`;

/**
 * Enregistre une notification pour `userId` (jamais pour soi-même). Le texte final est rédigé à la lecture,
 * avec le titre et le nom à jour ; `detail` garde ce qui doit rester tel qu'au moment de l'action (date proposée, rôle).
 */
export function notify(db: Db, userId: number | null, kind: NotifKind, o: { actor: number; taskId?: number | null; teamId?: number | null; detail?: string }) {
  if (!userId || userId === o.actor) return;
  // Répétée (replanifier en boucle, réinviter…) : la notification non lue précédente est remplacée, rien ne s'accumule.
  // Sauf « droits » : chaque changement dit ce qui a été ajouté ou retiré, le remplacer en perdrait une partie.
  if (kind !== "droits") {
    db.prepare("DELETE FROM notifications WHERE user_id=? AND kind=? AND read_at IS NULL AND task_id IS ? AND team_id IS ? AND (task_id IS NOT NULL OR team_id IS NOT NULL OR actor_id IS ?)")
      .run(userId, kind, o.taskId ?? null, o.teamId ?? null, o.actor);
  }
  db.prepare("INSERT INTO notifications(user_id,kind,actor_id,task_id,team_id,detail,created_at) VALUES(?,?,?,?,?,?,?)")
    .run(userId, kind, o.actor, o.taskId ?? null, o.teamId ?? null, o.detail ?? "", now());
  if (kind === "droits") {
    // Borne : RIGHTS_MAX « droits » non lues par personne et par équipe (ou par partage : celui qui partage), les plus anciennes supprimées.
    const same = "user_id=?1 AND kind='droits' AND read_at IS NULL AND team_id IS ?2 AND (?2 IS NOT NULL OR actor_id IS ?3)";
    db.prepare(`DELETE FROM notifications WHERE ${same} AND id NOT IN (SELECT id FROM notifications WHERE ${same} ORDER BY id DESC LIMIT ?4)`)
      .run(userId, o.teamId ?? null, o.actor, RIGHTS_MAX);
  }
  // Rétention : 60 jours, 200 au plus par personne.
  db.prepare("DELETE FROM notifications WHERE user_id=? AND (created_at < ? OR id NOT IN (SELECT id FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT ?))")
    .run(userId, new Date(Date.now() - KEEP_DAYS * 864e5).toISOString(), userId, KEEP_MAX);
  // Temps réel : la cloche (et, selon le cas, les invitations ou les tâches) se relit aussitôt chez la personne.
  publish(db, [userId], { type: "notifications" });
  if (kind === "invitation") publish(db, [userId], { type: "invitations" });
  else if (kind !== "partage") publish(db, [userId], { type: "tasks" });
}

/** Nom d'un droit dans une phrase : « voir le calendrier », « gérer les étiquettes »… */
const permName = (label: string) => label.charAt(0).toLowerCase() + label.slice(1);

/**
 * Ce qui change entre deux états de droits (rôle facultatif : partage de calendrier), en clair ; null si rien ne change
 * réellement. Exemple : « rôle : responsable ; ajoutés : modifier, supprimer ; retirés : gérer les étiquettes ».
 */
export function rightsChange(before: { role?: string; perms: number }, after: { role?: string; perms: number }, mask = ALL_PERMS, defs: readonly { bit: number; label: string }[] = TEAM_PERMS): string | null {
  const parts: string[] = [];
  if (before.role !== after.role && after.role) parts.push(`rôle : ${after.role}`);
  const list = (bits: number) => defs.filter((p) => (bits & mask & p.bit) === p.bit).map((p) => permName(p.label)).join(", ");
  const added = list(after.perms & ~before.perms);
  const removed = list(before.perms & ~after.perms);
  if (added) parts.push(`ajoutés : ${added}`);
  if (removed) parts.push(`retirés : ${removed}`);
  return parts.length ? parts.join(" ; ") : null;
}

/** Marque comme lues les notifications d'une tâche (ou d'une équipe, d'un type) : la personne y a répondu. */
export function markRead(db: Db, userId: number, where: { taskId?: number; teamId?: number; kind?: NotifKind; actor?: number }) {
  const cond = ["user_id=?", "read_at IS NULL"];
  const args: (string | number)[] = [userId];
  if (where.taskId) {
    cond.push("task_id=?");
    args.push(where.taskId);
  }
  if (where.teamId) {
    cond.push("team_id=?");
    args.push(where.teamId);
  }
  if (where.kind) {
    cond.push("kind=?");
    args.push(where.kind);
  }
  if (where.actor) {
    cond.push("actor_id=?");
    args.push(where.actor);
  }
  db.prepare(`UPDATE notifications SET read_at=? WHERE ${cond.join(" AND ")}`).run(now(), ...args);
}

type Row = {
  id: number; kind: NotifKind; task_id: number | null; team_id: number | null; detail: string; created_at: string; read_at: string | null;
  a_username: string | null; a_first: string | null; a_last: string | null; title: string | null;
};

function text(r: Row) {
  const who = r.a_username ? displayName({ username: r.a_username, first_name: r.a_first ?? "", last_name: r.a_last ?? "" }) : "Un compte supprimé";
  const t = `« ${r.title ?? "tâche"} »`;
  const d = r.detail ? ` (${r.detail})` : "";
  switch (r.kind) {
    case "invitation": {
      const [role, name] = r.detail.split("|");
      return `${who} vous invite dans l'équipe ${name ?? ""}${role === "responsable" ? " comme responsable" : ""}`;
    }
    case "partage": return `${who} vous propose de voir son calendrier`;
    case "attribution": return `${who} vous a attribué ${t}${d}`;
    case "acceptee": return `${who} a accepté ${t}`;
    case "date_acceptee": return `${who} a accepté la date proposée pour ${t}${d}`;
    case "attente": return `${who} a mis ${t} en attente`;
    case "refusee": return `${who} a refusé ${t} : elle n'est plus attribuée`;
    case "proposition": return `${who} propose une autre date pour ${t}${d}`;
    case "replanifiee": return `${who} a changé la date de ${t}${d} : à accepter`;
    case "archivee": return `Tâche archivée par ${who} : ${t}`;
    case "droits": {
      if (r.team_id !== null && r.detail.startsWith(MEMBER_ADDED)) {
        let o: { person?: unknown; team?: unknown } = {};
        try {
          o = JSON.parse(r.detail.slice(MEMBER_ADDED.length)) as typeof o;
        } catch {
          // détail illisible : texte sans les noms
        }
        const str = (v: unknown) => (typeof v === "string" ? v : "");
        return `${who} (administration) a ajouté ${str(o.person) || "une personne"} à l'équipe ${str(o.team)}`;
      }
      // Équipe : « changements|nom de l'équipe » (nom figé au moment du changement) ; partage : les changements seuls.
      const cut = r.detail.indexOf("|");
      if (r.team_id !== null) return `Vos droits dans l'équipe ${cut >= 0 ? r.detail.slice(cut + 1) : ""} ont changé : ${cut >= 0 ? r.detail.slice(0, cut) : r.detail} (par ${who})`;
      return `Vos droits sur le calendrier de ${who} ont changé : ${r.detail}`;
    }
  }
}

// Droits d'équipe changés : l'onglet « Membres » de l'espace de l'équipe (droits de chacun). Tâche archivée : elle n'est plus dans l'agenda, le lien mène à la vue Archives de la page Tâches.
const link = (r: Row) =>
  r.kind === "invitation" ? "/equipes" : r.kind === "partage" ? "/partages" : r.kind === "droits" ? (r.team_id !== null ? `/equipes/${r.team_id}?onglet=membres` : "/partages")
    : r.kind === "archivee" ? "/taches?vue=archives" : `/agenda?tache=${r.task_id}`;

/** Notifications de l'utilisateur courant : seulement celles dont la tâche lui est encore visible. */
export async function notificationRoutes(app: FastifyInstance, db: Db) {
  app.get("/api/notifications", async (req): Promise<NotificationList> => {
    const uid = req.user!.id;
    // Droits changés : montrés tant que la personne est membre de l'équipe, ou que le partage existe encore.
    const visible = `(n.kind <> 'partage' OR EXISTS (SELECT 1 FROM calendar_shares s WHERE s.owner_id = n.actor_id AND s.grantee_id = n.user_id))
      AND (n.kind <> 'droits' OR (n.team_id IS NOT NULL AND EXISTS (SELECT 1 FROM team_members m2 WHERE m2.team_id = n.team_id AND m2.user_id = n.user_id))
        OR (n.team_id IS NULL AND EXISTS (SELECT 1 FROM calendar_shares s2 WHERE s2.owner_id = n.actor_id AND s2.grantee_id = n.user_id))) AND (n.task_id IS NULL OR EXISTS (SELECT 1 FROM tasks x LEFT JOIN team_members m ON m.team_id = x.team_id AND m.user_id = n.user_id
      WHERE x.id = n.task_id AND ((x.team_id IS NULL AND x.owner_id = n.user_id) OR (x.team_id IS NOT NULL AND (m.perms & 1) = 1))))`;
    const since = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString();
    const rows = db.prepare(`SELECT n.id, n.kind, n.task_id, n.team_id, n.detail, n.created_at, n.read_at,
        a.username a_username, a.first_name a_first, a.last_name a_last, t.title
      FROM notifications n LEFT JOIN users a ON a.id = n.actor_id LEFT JOIN tasks t ON t.id = n.task_id
      WHERE n.user_id = ? AND n.created_at >= ? AND ${visible} ORDER BY n.id DESC LIMIT 50`).all(uid, since) as Row[];
    const unread = (db.prepare(`SELECT count(*) n FROM notifications n WHERE n.user_id = ? AND n.read_at IS NULL AND n.created_at >= ? AND ${visible}`).get(uid, since) as { n: number }).n;
    return {
      unread,
      items: rows.map((r): AppNotification => ({ id: r.id, kind: r.kind, text: text(r), link: link(r), taskId: r.task_id, createdAt: r.created_at, read: !!r.read_at })),
    };
  });

  app.post("/api/notifications/:id/lu", async (req, reply) => {
    const id = IdParam(req.params);
    const r = db.prepare("UPDATE notifications SET read_at=coalesce(read_at, ?) WHERE id=? AND user_id=?").run(now(), id, req.user!.id);
    if (!r.changes) throw new HttpError(404, "Introuvable");
    return noContent(reply);
  });

  app.post("/api/notifications/lu", async (req, reply) => {
    markRead(db, req.user!.id, {});
    return noContent(reply);
  });
}
