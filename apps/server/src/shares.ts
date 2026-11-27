import type { FastifyInstance } from "fastify";
import { type CalendarShare, PERM, SHARE_MASK, SHARE_PERMS, ShareInput, SharePatch, type Shares } from "@vaeom/shared";
import { audit } from "./audit.js";
import { type Db, now, tx } from "./db.js";
import { HttpError, IdParam, ipKey, noContent, parse } from "./http.js";
import { displayName } from "./users.js";
import { markRead, notify, rightsChange } from "./notifications.js";

type Row = {
  id: number; owner_id: number; grantee_id: number; perms: number; created_at: string; accepted_at: string | null;
  o_username: string; o_first: string; o_last: string; g_username: string; g_first: string; g_last: string;
};
const SEL = `SELECT s.*, o.username o_username, o.first_name o_first, o.last_name o_last, g.username g_username, g.first_name g_first, g.last_name g_last
  FROM calendar_shares s JOIN users o ON o.id=s.owner_id JOIN users g ON g.id=s.grantee_id`;

/** Droits d'un partage : seulement voir, modifier, replanifier, supprimer ; « voir » toujours inclus. */
const sharePerms = (p: number) => (p & SHARE_MASK) | PERM.voir;

/** Partage accepté de `ownerId` vers `userId` (ou undefined). */
export const shareOf = (db: Db, ownerId: number, userId: number) =>
  db.prepare("SELECT perms FROM calendar_shares WHERE owner_id=? AND grantee_id=? AND accepted_at IS NOT NULL").get(ownerId, userId) as { perms: number } | undefined;

/**
 * Partage de son calendrier personnel avec une personne (ADR-004, palier 5) : invitation, acceptation, droits choisis.
 * Ne concerne que les tâches personnelles (sans équipe) et les absences de la personne qui partage ; jamais l'ajout de tâches.
 */
export async function shareRoutes(app: FastifyInstance, db: Db) {
  const present = (r: Row): CalendarShare => ({
    id: r.id, ownerId: r.owner_id, ownerName: displayName({ username: r.o_username, first_name: r.o_first, last_name: r.o_last }),
    userId: r.grantee_id, userName: displayName({ username: r.g_username, first_name: r.g_first, last_name: r.g_last }),
    perms: r.perms, accepted: !!r.accepted_at, createdAt: r.created_at,
  });
  const get = (id: number) => db.prepare(`${SEL} WHERE s.id=?`).get(id) as Row | undefined;

  app.get("/api/shares", async (req): Promise<Shares> => {
    const uid = req.user!.id;
    return {
      given: (db.prepare(`${SEL} WHERE s.owner_id=? ORDER BY g.last_name, g.first_name`).all(uid) as Row[]).map(present),
      received: (db.prepare(`${SEL} WHERE s.grantee_id=? ORDER BY o.last_name, o.first_name`).all(uid) as Row[]).map(present),
    };
  });

  app.post("/api/shares", { config: { rateLimit: { max: 30, timeWindow: "1 hour", keyGenerator: ipKey("partage") } } } /* par IP : anti-spam multi-comptes */, async (req, reply) => {
    const b = parse(ShareInput, req.body);
    const uid = req.user!.id;
    if (b.userId === uid) throw new HttpError(400, "Vous ne pouvez pas partager votre calendrier avec vous-même");
    const g = db.prepare("SELECT username FROM users WHERE id=? AND disabled_at IS NULL").get(b.userId) as { username: string } | undefined;
    if (!g) throw new HttpError(404, "Personne introuvable");
    if (db.prepare("SELECT 1 FROM calendar_shares WHERE owner_id=? AND grantee_id=?").get(uid, b.userId)) throw new HttpError(409, "Déjà partagé avec cette personne : modifiez ses droits");
    if ((db.prepare("SELECT count(*) n FROM calendar_shares WHERE owner_id=?").get(uid) as { n: number }).n >= 100) throw new HttpError(400, "100 partages au maximum");
    const id = tx(db, () => {
      const id = Number(db.prepare("INSERT INTO calendar_shares(owner_id,grantee_id,perms,created_at) VALUES(?,?,?,?)").run(uid, b.userId, sharePerms(b.perms), now()).lastInsertRowid);
      notify(db, b.userId, "partage", { actor: uid });
      return id;
    });
    audit(db, req, "partage.invitation", g.username);
    return reply.code(201).send(present(get(id)!));
  });

  // Droits : seule la personne qui partage les change.
  app.patch("/api/shares/:id", async (req) => {
    const id = IdParam(req.params);
    const r = get(id);
    if (!r || r.owner_id !== req.user!.id) throw new HttpError(404, "Introuvable");
    const b = parse(SharePatch, req.body);
    const perms = sharePerms(b.perms);
    // Partage accepté dont les droits changent réellement : la personne est prévenue (une invitation en attente montre déjà ses droits).
    const change = r.accepted_at ? rightsChange({ perms: r.perms }, { perms }, SHARE_MASK, SHARE_PERMS) : null;
    tx(db, () => {
      db.prepare("UPDATE calendar_shares SET perms=? WHERE id=?").run(perms, id);
      if (change) notify(db, r.grantee_id, "droits", { actor: r.owner_id, detail: change });
    });
    audit(db, req, "partage.droits", `${r.g_username} : ${perms}`);
    return present(get(id)!);
  });

  app.post("/api/shares/:id/accepter", async (req) => {
    const id = IdParam(req.params);
    const r = get(id);
    if (!r || r.grantee_id !== req.user!.id) throw new HttpError(404, "Introuvable");
    db.prepare("UPDATE calendar_shares SET accepted_at=coalesce(accepted_at, ?) WHERE id=?").run(now(), id);
    markRead(db, r.grantee_id, { kind: "partage", actor: r.owner_id });
    audit(db, req, "partage.accepte", r.o_username);
    return present(get(id)!);
  });

  // Retirer (la personne qui partage), refuser ou quitter (la personne invitée). Les motifs d'absence qui lui étaient montrés,
  // ses rappels et ses étiquettes sur les tâches partagées sont retirés.
  app.delete("/api/shares/:id", async (req, reply) => {
    const id = IdParam(req.params);
    const uid = req.user!.id;
    const r = get(id);
    if (!r || (r.owner_id !== uid && r.grantee_id !== uid)) throw new HttpError(404, "Introuvable");
    tx(db, () => {
      db.prepare("DELETE FROM calendar_shares WHERE id=?").run(id);
      db.prepare("DELETE FROM notifications WHERE user_id=? AND actor_id=? AND (kind='partage' OR (kind='droits' AND team_id IS NULL))").run(r.grantee_id, r.owner_id);
      db.prepare("DELETE FROM absence_reason_grants WHERE user_id=? AND absence_id IN (SELECT id FROM absences WHERE user_id=?)").run(r.grantee_id, r.owner_id);
      // Ce que l'invité avait posé sur les tâches personnelles partagées : ses rappels et ses étiquettes.
      const owned = "SELECT id FROM tasks WHERE owner_id=? AND team_id IS NULL";
      db.prepare(`DELETE FROM reminders WHERE user_id=? AND task_id IN (${owned})`).run(r.grantee_id, r.owner_id);
      db.prepare(`DELETE FROM task_labels WHERE label_id IN (SELECT id FROM labels WHERE owner_id=?) AND task_id IN (${owned})`).run(r.grantee_id, r.owner_id);
    });
    audit(db, req, r.owner_id === uid ? "partage.retire" : r.accepted_at ? "partage.quitte" : "partage.refuse", r.owner_id === uid ? r.g_username : r.o_username);
    return noContent(reply);
  });
}
