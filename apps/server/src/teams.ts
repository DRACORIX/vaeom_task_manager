import { assignmentTasksOf, sweepAssignments } from "./assignments.js";
import { MEMBER_ADDED, markRead, notify, rightsChange } from "./notifications.js";
import { publish } from "./events.js";
import { roleOf } from "./security.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { InvitationInput, MemberInput, type MyTeam, type TeamDetail, type TeamInvitation, TeamInput, TeamPatch, type TeamSummary, hasPerm, normalizePerms, isStaff } from "@vaeom/shared";
import { z } from "zod";
import { audit } from "./audit.js";
import { type Db, now, tx } from "./db.js";
import { seedTeamLabels } from "./labels.js";
import { HttpError, IdParam, noContent, parse } from "./http.js";
import { displayName } from "./users.js";
import { endSeriesOf } from "./recurrence.js";
import { purgeReminders } from "./task-rights.js";

type MemberRow = { user_id: number; role: "responsable" | "membre"; perms: number };

/** Droits d'un utilisateur dans une équipe (0 s'il n'en est pas membre). */
export const memberOf = (db: Db, teamId: number, userId: number) =>
  db.prepare("SELECT user_id, role, perms FROM team_members WHERE team_id=? AND user_id=?").get(teamId, userId) as MemberRow | undefined;

/**
 * Membre retiré de l'équipe ou privé de « voir » : il ne voit plus les tâches de l'équipe, même celles dont il est
 * l'auteur (S-29 ; ses attributions y tombent, sweepAssignments). Ses notifications non lues et ses rappels sur ces
 * tâches disparaissent (S-12) et ses vues (cloche, tâches, « à décider ») se relisent aussitôt. Équipe supprimée
 * (`deleted`) : chaque auteur garde ses tâches, redevenues personnelles ; à appeler AVANT la suppression (notifications),
 * puis purgeReminders APRÈS. Une instruction pour toutes les personnes (index notifications_user, reminders_user_fire).
 */
function lostTeamAccess(db: Db, teamId: number, userIds: number[], deleted = false) {
  if (!userIds.length) return;
  db.prepare(`DELETE FROM notifications WHERE user_id IN (SELECT value FROM json_each(?1)) AND read_at IS NULL AND task_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM tasks t WHERE t.id = notifications.task_id AND t.team_id = ?2 AND (?3 = 0 OR t.owner_id <> notifications.user_id))`).run(JSON.stringify(userIds), teamId, deleted ? 1 : 0);
  if (!deleted) purgeReminders(db, { userIds });
  publish(db, userIds, { type: "tasks" });
  publish(db, userIds, { type: "notifications" });
}

/**
 * Invitations envoyées par une personne qui n'a plus le droit d'inviter dans cette équipe (retirée, ou privée de
 * « Gérer les membres ») : elles sont retirées avec leur notification (S-31). Celles d'un administrateur ou d'un
 * sous-administrateur restent (la gestion invite sans être membre) ; l'acceptation revérifie de toute façon (inviterRights).
 */
function dropInvitationsOf(db: Db, teamId: number, inviterId: number) {
  if (isStaff(roleOf(db.prepare("SELECT role, sub_admin FROM users WHERE id=?").get(inviterId) as { role: string; sub_admin: number }))) return;
  const gone = db.prepare("DELETE FROM team_invitations WHERE team_id=? AND invited_by=? RETURNING user_id").all(teamId, inviterId) as { user_id: number }[];
  if (!gone.length) return;
  const users = gone.map((g) => g.user_id);
  db.prepare("DELETE FROM notifications WHERE kind='invitation' AND team_id=? AND user_id IN (SELECT value FROM json_each(?))").run(teamId, JSON.stringify(users));
  publish(db, users, { type: "invitations" });
  publish(db, users, { type: "notifications" });
}

/**
 * Droits que porte encore une invitation au moment de l'accepter (S-31) : ceux de l'invitant AUJOURD'HUI. Gestion
 * (administrateur, sous-administrateur actif) : l'invitation telle quelle. Membre : il doit avoir encore « Gérer les
 * membres », ne nomme pas de responsable, et ne transmet que les droits qu'il a. null : l'invitation n'est plus valable.
 */
function inviterRights(db: Db, teamId: number, inv: { invited_by: number | null; role: "responsable" | "membre"; perms: number }) {
  if (inv.invited_by === null) return null;
  const by = db.prepare("SELECT role, sub_admin, disabled_at FROM users WHERE id=?").get(inv.invited_by) as { role: string; sub_admin: number; disabled_at: string | null } | undefined;
  if (!by || by.disabled_at) return null;
  if (isStaff(roleOf(by))) return { role: inv.role, perms: normalizePerms(inv.perms, inv.role), staff: true };
  const m = memberOf(db, teamId, inv.invited_by);
  if (!m || !hasPerm(m.perms, "gerer") || inv.role === "responsable") return null;
  return { role: inv.role, perms: normalizePerms(inv.perms & m.perms, inv.role), staff: false };
}

/** Garde-fou de la gestion (S-10, S-11) : un compte créé ou réinitialisé par elle depuis moins de RECENT_DAYS jours. */
export const RECENT_DAYS = 7;
const RECENT_ISSUED = "Compte créé ou réinitialisé par vous il y a moins de 7 jours, ou dont le mot de passe temporaire que vous avez donné n'a pas encore été changé : vous le connaissez, un responsable de l'équipe doit l'inviter";
/**
 * Vrai si `actor` (identifiant) connaît, ou a connu récemment, le mot de passe du compte `target` et pourrait se donner
 * accès à l'équipe par lui :
 * - il a créé ce compte ou réinitialisé son mot de passe depuis moins de RECENT_DAYS jours ;
 * - ou il est le dernier à lui avoir donné un mot de passe temporaire, jamais changé depuis (must_change_password) : un
 *   mot de passe temporaire n'expire pas, attendre 7 jours ne suffit donc pas.
 * Lu dans le journal d'audit (actions admin.compte_cree et admin.mdp_reinitialise, détail = identifiant du compte, qui ne
 * change jamais ; index audit_at pour la première lecture, la seconde seulement si le mot de passe est temporaire).
 */
function issuedRecentlyBy(db: Db, actor: string, target: string, at = Date.now()) {
  const ISSUED = "action IN ('admin.compte_cree','admin.mdp_reinitialise') AND detail = ?";
  if (db.prepare(`SELECT 1 FROM audit WHERE at >= ? AND ${ISSUED} AND actor = ? LIMIT 1`).get(new Date(at - RECENT_DAYS * 864e5).toISOString(), target, actor)) return true;
  const temp = db.prepare("SELECT must_change_password m FROM users WHERE username=?").get(target) as { m: number } | undefined;
  if (temp?.m !== 1) return false;
  const last = db.prepare(`SELECT actor FROM audit WHERE ${ISSUED} ORDER BY id DESC LIMIT 1`).get(target) as { actor: string | null } | undefined;
  return last?.actor === actor;
}

/**
 * Ajout par la gestion (S-10, S-11) : les responsables de l'équipe sont prévenus (cloche, notification « droits » de
 * l'équipe, visible des seuls membres), sauf la personne qui ajoute et celle qui est ajoutée.
 */
function tellManagers(db: Db, teamId: number, actor: number, added: number, name: string) {
  const team = (db.prepare("SELECT name FROM teams WHERE id=?").get(teamId) as { name: string }).name;
  const managers = db.prepare("SELECT user_id FROM team_members WHERE team_id=? AND role='responsable' AND user_id NOT IN (?, ?)").all(teamId, actor, added) as { user_id: number }[];
  for (const m of managers) notify(db, m.user_id, "droits", { actor, teamId, detail: `${MEMBER_ADDED}${JSON.stringify({ person: name, team })}` });
}

/** Gérer les membres : admin ou sous-admin d'instance, ou membre avec le droit « gérer » (les responsables l'ont). */
function canManage(db: Db, req: FastifyRequest, teamId: number) {
  if (isStaff(req.user!.role)) return true;
  const m = memberOf(db, teamId, req.user!.id);
  return !!m && hasPerm(m.perms, "gerer");
}

/**
 * Sous-administrateur (ADR-004) : il ne se donne pas accès au contenu d'une équipe (pas d'ajout ni de changement de ses
 * propres droits : un autre l'invite) et ne modifie ni ne retire un administrateur ou un sous-administrateur (il peut l'inviter).
 * Administrateur (S-11) : il ne s'ajoute pas non plus ni ne change ses propres droits par la gestion (`self`).
 */
function guardStaffTarget(req: FastifyRequest, userId: number, target: { role: string; sub_admin: number }, self = false) {
  if (self && req.user!.role === "admin" && userId === req.user!.id) throw new HttpError(403, "Vos propres droits d'équipe sont réglés par une autre personne : demandez une invitation à un responsable");
  if (req.user!.role !== "sous_admin") return;
  if (userId === req.user!.id) throw new HttpError(403, "Vos propres droits d'équipe sont réglés par une autre personne : demandez une invitation");
  if (roleOf(target) !== "user") throw new HttpError(403, "Compte d'administration : invitez la personne, elle devra accepter");
}

function teamOr404(db: Db, id: number) {
  const t = db.prepare("SELECT id, name, description FROM teams WHERE id=?").get(id) as { id: number; name: string; description: string } | undefined;
  if (!t) throw new HttpError(404, "Introuvable");
  return t;
}

function detail(db: Db, id: number): TeamDetail {
  const t = teamOr404(db, id);
  const rows = db
    .prepare(
      `SELECT m.user_id, m.role, m.perms, u.username, u.first_name, u.last_name FROM team_members m JOIN users u ON u.id=m.user_id
       WHERE m.team_id=? ORDER BY m.role DESC, u.last_name, u.first_name, u.username`,
    )
    .all(id) as (MemberRow & { username: string; first_name: string; last_name: string })[];
  const list = rows.map((r) => ({ userId: r.user_id, username: r.username, displayName: displayName(r), role: r.role, perms: r.perms }));
  return { ...t, members: list.length, managers: list.filter((m) => m.role === "responsable").map((m) => m.displayName), list };
}

/**
 * Onglet d'avant une mise à jour : son interface ne connaît pas forcément tous les droits (le bit 128 « Archiver, restaurer »
 * est arrivé avec la migration 23) et renverrait des droits amputés de ceux qu'elle ignore. Les écritures de droits exigent
 * donc la version du serveur que la page a chargée (en-tête x-vaeom-version, envoyé par l'interface depuis cette version) ;
 * absente ou différente : 409, la page doit être rechargée. Limité à ces routes : ailleurs, un onglet ancien n'efface rien
 * qu'il ne connaît pas (champs absents = inchangés).
 */
export const STALE_CLIENT = "Nouvelle version installée : rechargez la page avant de changer des droits";
function requireCurrentClient(req: FastifyRequest, version: string) {
  if (req.headers["x-vaeom-version"] !== version) throw new HttpError(409, STALE_CLIENT);
}

export async function teamRoutes(app: FastifyInstance, db: Db, version: () => string) {
  // ── Administration : créer, renommer, supprimer des équipes ──
  app.get("/api/admin/teams", { config: { role: "gestion" } }, async (): Promise<TeamSummary[]> => {
    const teams = db.prepare("SELECT id FROM teams ORDER BY name").all() as { id: number }[];
    return teams.map(({ id }) => {
      const { list: _list, ...s } = detail(db, id);
      return s;
    });
  });

  app.post("/api/admin/teams", { config: { role: "gestion" } }, async (req, reply) => {
    const b = parse(TeamInput, req.body);
    if (db.prepare("SELECT 1 FROM teams WHERE name=?").get(b.name)) throw new HttpError(409, "Une équipe porte déjà ce nom");
    const id = tx(db, () => {
      const id = Number(db.prepare("INSERT INTO teams(name,description,created_at) VALUES(?,?,?)").run(b.name, b.description, now()).lastInsertRowid);
      seedTeamLabels(db, id); // étiquettes proposées, modifiables par qui a « Gérer les étiquettes »
      return id;
    });
    audit(db, req, "equipe.creee", b.name);
    return reply.code(201).send(detail(db, id));
  });

  app.patch("/api/admin/teams/:id", { config: { role: "gestion" } }, async (req) => {
    const id = IdParam(req.params);
    const t = teamOr404(db, id);
    const b = parse(TeamPatch, req.body);
    if (b.name && db.prepare("SELECT 1 FROM teams WHERE name=? AND id<>?").get(b.name, id)) throw new HttpError(409, "Une équipe porte déjà ce nom");
    db.prepare("UPDATE teams SET name=?, description=? WHERE id=?").run(b.name ?? t.name, b.description ?? t.description, id);
    audit(db, req, "equipe.modifiee", b.name ?? t.name);
    return detail(db, id);
  });

  app.delete("/api/admin/teams/:id", { config: { role: "gestion" } }, async (req, reply) => {
    const id = IdParam(req.params);
    const t = teamOr404(db, id);
    // Les tâches du calendrier d'équipe reviennent à leurs auteurs (team_id → NULL, ON DELETE SET NULL).
    tx(db, () => {
      // Tâches attribuées de l'équipe, relevées avant la suppression (team_id passe à NULL) : seules à revoir.
      const taskIds = (db.prepare("SELECT DISTINCT x.task_id id FROM tasks t JOIN task_assignees x ON x.task_id = t.id WHERE t.team_id=?").all(id) as { id: number }[]).map((r) => r.id);
      // Les membres ne voient plus les tâches de l'équipe dont ils ne sont pas l'auteur : leurs notifications non lues partent.
      const members = (db.prepare("SELECT user_id FROM team_members WHERE team_id=?").all(id) as { user_id: number }[]).map((r) => r.user_id);
      lostTeamAccess(db, id, members, true);
      db.prepare("DELETE FROM teams WHERE id=?").run(id);
      sweepAssignments(db, { taskIds }); // tâches redevenues personnelles : plus d'attribution
      purgeReminders(db, { userIds: members }); // rappels des membres sur les tâches redevenues personnelles d'un autre (S-12)
    });
    audit(db, req, "equipe.supprimee", t.name);
    return noContent(reply);
  });

  // ── Membres et droits : admin ou responsable de l'équipe ──
  app.get("/api/teams/mine", async (req): Promise<MyTeam[]> =>
    db.prepare("SELECT t.id, t.name, m.role, m.perms FROM team_members m JOIN teams t ON t.id=m.team_id WHERE m.user_id=? ORDER BY t.name").all(req.user!.id) as MyTeam[],
  );

  app.get("/api/teams/:id", async (req) => {
    const id = IdParam(req.params);
    if (!isStaff(req.user!.role) && !memberOf(db, id, req.user!.id)) throw new HttpError(404, "Introuvable");
    return detail(db, id);
  });

  app.put("/api/teams/:id/members/:userId", async (req) => {
    const id = IdParam(req.params);
    const userId = IdParam({ id: (req.params as { userId: string }).userId });
    teamOr404(db, id);
    if (!canManage(db, req, id)) throw new HttpError(isStaff(req.user!.role) || memberOf(db, id, req.user!.id) ? 403 : 404, "Droit insuffisant");
    requireCurrentClient(req, version());
    const b = parse(MemberInput, req.body);
    const u = db.prepare("SELECT username, first_name, last_name, role, sub_admin FROM users WHERE id=?").get(userId) as { username: string; first_name: string; last_name: string; role: string; sub_admin: number } | undefined;
    if (!u) throw new HttpError(404, "Utilisateur introuvable");
    guardStaffTarget(req, userId, u, true);
    // Un responsable non admin ne peut ni se retirer « gérer » ni nommer d'autres responsables : seul l'admin le fait.
    if (!isStaff(req.user!.role) && b.role === "responsable") throw new HttpError(403, "Seul un administrateur ou un sous-administrateur nomme les responsables");
    const prev = memberOf(db, id, userId);
    // Personne n'entre dans une équipe sans son accord : un responsable invite ; seul l'administrateur ajoute directement.
    if (!prev && !isStaff(req.user!.role)) throw new HttpError(403, "Invitez la personne : elle devra accepter");
    if (!isStaff(req.user!.role) && prev?.role === "responsable") throw new HttpError(403, "Seul un administrateur ou un sous-administrateur modifie un responsable");
    const mine = memberOf(db, id, req.user!.id);
    if (!isStaff(req.user!.role) && userId === req.user!.id) throw new HttpError(403, "Vos propres droits sont réglés par un responsable ou un administrateur");
    if (!isStaff(req.user!.role) && mine && (b.perms & ~(prev?.perms ?? 0) & ~mine.perms) !== 0) throw new HttpError(403, "Vous ne pouvez pas donner un droit que vous n'avez pas");
    const perms = normalizePerms(b.perms, b.role);
    // Gestion qui n'agit pas comme responsable de l'équipe (sans « Gérer les membres » chez elle) : elle n'ajoute ni ne
    // donne de droit à un compte dont elle connaît le mot de passe (S-10). Retirer des droits reste possible.
    const grants = !prev || (perms & ~prev.perms) !== 0 || (b.role === "responsable" && prev.role !== "responsable");
    const asStaff = isStaff(req.user!.role) && !(mine && hasPerm(mine.perms, "gerer"));
    if (asStaff && grants && issuedRecentlyBy(db, req.user!.username, u.username)) throw new HttpError(403, RECENT_ISSUED);
    // Ce qui change réellement pour un membre déjà présent (rien pour un ajout direct, ni si rien ne change).
    const change = prev ? rightsChange(prev, { role: b.role, perms }) : null;
    tx(db, () => {
      db.prepare(
        "INSERT INTO team_members(team_id,user_id,role,perms,added_at) VALUES(?,?,?,?,?) ON CONFLICT(team_id,user_id) DO UPDATE SET role=excluded.role, perms=excluded.perms",
      ).run(id, userId, b.role, perms, now());
      sweepAssignments(db, { taskIds: assignmentTasksOf(db, userId) }); // droit « voir » retiré : ses attributions dans l'équipe tombent
      if (prev && hasPerm(prev.perms, "voir") && !hasPerm(perms, "voir")) lostTeamAccess(db, id, [userId]);
      // Sans « Ajouter », ses séries dans l'équipe s'arrêtent : plus aucune occurrence créée en son nom.
      if (!hasPerm(perms, "ajouter")) endSeriesOf(db, req, { ownerId: userId, teamId: id }, "auteur sans le droit « Ajouter »");
      // Sans « Gérer les membres » : ses invitations en attente dans l'équipe tombent (S-31).
      if (prev && hasPerm(prev.perms, "gerer") && !hasPerm(perms, "gerer")) dropInvitationsOf(db, id, userId);
      // Ajout direct par la gestion : les responsables de l'équipe le savent (S-10, S-11).
      if (!prev && isStaff(req.user!.role)) tellManagers(db, id, req.user!.id, userId, displayName(u));
      // La personne est prévenue (cloche, temps réel), sauf si elle change ses propres droits (notify l'ignore alors).
      // Nom de l'équipe figé dans la notification, comme pour une invitation.
      if (change) notify(db, userId, "droits", { actor: req.user!.id, teamId: id, detail: `${change}|${teamOr404(db, id).name}` });
    });
    audit(db, req, prev ? "equipe.droits" : "equipe.membre_ajoute", `${teamOr404(db, id).name} : ${u.username} (${b.role}, ${perms})`);
    return detail(db, id);
  });

  app.delete("/api/teams/:id/members/:userId", async (req) => {
    const id = IdParam(req.params);
    const userId = IdParam({ id: (req.params as { userId: string }).userId });
    const t = teamOr404(db, id);
    if (!canManage(db, req, id)) throw new HttpError(isStaff(req.user!.role) || memberOf(db, id, req.user!.id) ? 403 : 404, "Droit insuffisant");
    const prev = memberOf(db, id, userId);
    if (!prev) throw new HttpError(404, "Introuvable");
    guardStaffTarget(req, userId, db.prepare("SELECT role, sub_admin FROM users WHERE id=?").get(userId) as { role: string; sub_admin: number });
    if (!isStaff(req.user!.role) && prev.role === "responsable") throw new HttpError(403, "Seul un administrateur ou un sous-administrateur retire un responsable");
    tx(db, () => {
      db.prepare("DELETE FROM team_members WHERE team_id=? AND user_id=?").run(id, userId);
      sweepAssignments(db, { taskIds: assignmentTasksOf(db, userId) }); // seulement les tâches où il est partie
      lostTeamAccess(db, id, [userId]);
      endSeriesOf(db, req, { ownerId: userId, teamId: id }, "auteur retiré de l'équipe");
      dropInvitationsOf(db, id, userId);
    });
    audit(db, req, "equipe.membre_retire", `${t.name} : utilisateur ${userId}`);
    return detail(db, id);
  });

  // ── Invitations : un gestionnaire invite, la personne invitée accepte ou refuse ──
  const INV = `SELECT i.id, i.team_id teamId, t.name teamName, i.user_id userId, u.username, u.first_name, u.last_name, i.role, i.perms, i.created_at createdAt,
                      b.username b_username, b.first_name b_first, b.last_name b_last
               FROM team_invitations i JOIN teams t ON t.id=i.team_id JOIN users u ON u.id=i.user_id LEFT JOIN users b ON b.id=i.invited_by`;
  type InvRow = Omit<TeamInvitation, "displayName" | "invitedBy"> & { first_name: string; last_name: string; b_username: string | null; b_first: string | null; b_last: string | null };
  const toInv = (r: InvRow): TeamInvitation => ({
    id: r.id, teamId: r.teamId, teamName: r.teamName, userId: r.userId, username: r.username, displayName: displayName(r),
    role: r.role, perms: r.perms, createdAt: r.createdAt,
    invitedBy: r.b_username ? displayName({ username: r.b_username, first_name: r.b_first ?? "", last_name: r.b_last ?? "" }) : "un compte supprimé",
  });
  const manageOr404 = (req: FastifyRequest, id: number) => {
    teamOr404(db, id);
    if (!canManage(db, req, id)) throw new HttpError(isStaff(req.user!.role) || memberOf(db, id, req.user!.id) ? 403 : 404, "Droit insuffisant");
  };

  app.get("/api/teams/:id/invitations", async (req) => {
    const id = IdParam(req.params);
    manageOr404(req, id);
    return (db.prepare(`${INV} WHERE i.team_id=? ORDER BY i.created_at DESC`).all(id) as InvRow[]).map(toInv);
  });

  app.post("/api/teams/:id/invitations", async (req, reply) => {
    const id = IdParam(req.params);
    manageOr404(req, id);
    requireCurrentClient(req, version());
    const b = parse(InvitationInput, req.body);
    if (!isStaff(req.user!.role) && b.role === "responsable") throw new HttpError(403, "Seul un administrateur ou un sous-administrateur nomme les responsables");
    const inviter = memberOf(db, id, req.user!.id);
    if (!isStaff(req.user!.role) && inviter && (normalizePerms(b.perms, b.role) & ~inviter.perms) !== 0) throw new HttpError(403, "Vous ne pouvez pas donner un droit que vous n'avez pas");
    const u = db.prepare("SELECT username, disabled_at FROM users WHERE id=?").get(b.userId) as { username: string; disabled_at: string | null } | undefined;
    if (!u || u.disabled_at) throw new HttpError(404, "Utilisateur introuvable");
    if (isStaff(req.user!.role) && b.userId === req.user!.id) throw new HttpError(403, "Vous ne vous invitez pas vous-même : demandez à un responsable de l'équipe");
    // Gestion qui n'agit pas comme responsable de l'équipe : pas d'invitation d'un compte dont elle connaît le mot de passe (S-10).
    if (isStaff(req.user!.role) && !(inviter && hasPerm(inviter.perms, "gerer")) && issuedRecentlyBy(db, req.user!.username, u.username)) throw new HttpError(403, RECENT_ISSUED);
    if (memberOf(db, id, b.userId)) throw new HttpError(409, "Cette personne est déjà membre");
    if (db.prepare("SELECT 1 FROM team_invitations WHERE team_id=? AND user_id=?").get(id, b.userId)) throw new HttpError(409, "Invitation déjà envoyée");
    if ((db.prepare("SELECT count(*) n FROM team_invitations WHERE team_id=?").get(id) as { n: number }).n >= 200) throw new HttpError(400, "200 invitations en attente au plus");
    const inv = tx(db, () => {
      const inv = Number(db.prepare("INSERT INTO team_invitations(team_id,user_id,role,perms,invited_by,created_at) VALUES(?,?,?,?,?,?)")
        .run(id, b.userId, b.role, normalizePerms(b.perms, b.role), req.user!.id, now()).lastInsertRowid);
      // Nom de l'équipe figé dans la notification : un renommage ultérieur n'est pas montré à qui n'en fait pas partie.
      notify(db, b.userId, "invitation", { actor: req.user!.id, teamId: id, detail: `${b.role}|${teamOr404(db, id).name}` });
      return inv;
    });
    audit(db, req, "equipe.invitation", `${teamOr404(db, id).name} : ${u.username} (${b.role})`);
    return reply.code(201).send(toInv(db.prepare(`${INV} WHERE i.id=?`).get(inv) as InvRow));
  });

  app.delete("/api/teams/:id/invitations/:invId", async (req, reply) => {
    const id = IdParam(req.params);
    const invId = IdParam({ id: (req.params as { invId: string }).invId });
    manageOr404(req, id);
    const inv = db.prepare("SELECT user_id FROM team_invitations WHERE id=? AND team_id=?").get(invId, id) as { user_id: number } | undefined;
    if (!inv) throw new HttpError(404, "Introuvable");
    db.prepare("DELETE FROM team_invitations WHERE id=?").run(invId);
    // Invitation retirée : sa notification disparaît aussi.
    db.prepare("DELETE FROM notifications WHERE user_id=? AND team_id=? AND kind='invitation'").run(inv.user_id, id);
    publish(db, [inv.user_id], { type: "invitations" });
    publish(db, [inv.user_id], { type: "notifications" });
    audit(db, req, "equipe.invitation_retiree", teamOr404(db, id).name);
    return noContent(reply);
  });

  app.get("/api/invitations/mine", async (req) => (db.prepare(`${INV} WHERE i.user_id=? ORDER BY i.created_at DESC`).all(req.user!.id) as InvRow[]).map(toInv));

  // Répondre : seule la personne invitée le peut (sinon 404, l'invitation reste invisible).
  app.post("/api/invitations/:id/:answer", async (req, reply) => {
    const id = IdParam(req.params);
    const answer = parse(z.enum(["accepter", "refuser"]), (req.params as { answer: string }).answer);
    const inv = db.prepare("SELECT team_id, role, perms, invited_by FROM team_invitations WHERE id=? AND user_id=?").get(id, req.user!.id) as
      { team_id: number; role: "responsable" | "membre"; perms: number; invited_by: number | null } | undefined;
    if (!inv) throw new HttpError(404, "Introuvable");
    const team = teamOr404(db, inv.team_id).name;
    // Droits recalculés sur ceux de l'invitant aujourd'hui (S-31) ; gestion : pas sur un compte qu'elle vient de créer
    // ou de réinitialiser (S-10, mot de passe connu d'elle).
    const rights = answer === "accepter" ? inviterRights(db, inv.team_id, inv) : null;
    const inviterName = inv.invited_by === null ? null : (db.prepare("SELECT username FROM users WHERE id=?").get(inv.invited_by) as { username: string } | undefined)?.username ?? null;
    const stale = answer === "accepter" && (!rights || (rights.staff && inviterName !== null && issuedRecentlyBy(db, inviterName, req.user!.username)));
    db.prepare("DELETE FROM team_invitations WHERE id=?").run(id);
    if (stale) {
      markRead(db, req.user!.id, { teamId: inv.team_id, kind: "invitation" });
      audit(db, req, "equipe.invitation_perimee", team);
      throw new HttpError(409, "Cette invitation n'est plus valable : la personne qui l'a envoyée n'a plus ce droit. Demandez une nouvelle invitation");
    }
    if (answer === "accepter" && rights) {
      tx(db, () => {
        db.prepare("INSERT INTO team_members(team_id,user_id,role,perms,added_at) VALUES(?,?,?,?,?) ON CONFLICT(team_id,user_id) DO NOTHING")
          .run(inv.team_id, req.user!.id, rights.role, rights.perms, now());
        // Invitation de la gestion : les responsables de l'équipe sont prévenus de l'arrivée (S-10, S-11).
        if (rights.staff && inv.invited_by !== null) tellManagers(db, inv.team_id, inv.invited_by, req.user!.id, req.user!.displayName);
      });
    }
    markRead(db, req.user!.id, { teamId: inv.team_id, kind: "invitation" });
    audit(db, req, answer === "accepter" ? "equipe.invitation_acceptee" : "equipe.invitation_refusee", team);
    return noContent(reply);
  });

  /**
   * Annuaire minimal pour inviter ou partager (S-08) : identifiant numérique et nom affiché seulement, jamais
   * l'identifiant de connexion ni l'e-mail ; recherche sur le prénom et le nom (3 caractères au moins), jamais sur
   * l'identifiant ; comptes actifs ayant un nom, sans le compte de secours (admin local) ; 20 résultats au plus ; débit
   * limité par compte (énumération).
   */
  app.get("/api/users/search", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req) => {
    const q = parse(z.object({ q: z.string().normalize("NFC").trim().min(3).max(100) }).strict(), req.query);
    const like = `%${q.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const rows = db
      .prepare(
        `SELECT id, username, first_name, last_name FROM users
         WHERE disabled_at IS NULL AND (first_name <> '' OR last_name <> '')
           AND id IS NOT (SELECT CAST(value AS INTEGER) FROM settings WHERE key='admin_local_id')
           AND (first_name LIKE ?1 ESCAPE '\\' OR last_name LIKE ?1 ESCAPE '\\' OR (first_name || ' ' || last_name) LIKE ?1 ESCAPE '\\')
         ORDER BY last_name, first_name LIMIT 20`,
      )
      .all(like) as { id: number; username: string; first_name: string; last_name: string }[];
    return rows.map((r) => ({ id: r.id, displayName: displayName(r) }));
  });
}
