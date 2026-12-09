import type { FastifyInstance, FastifyRequest } from "fastify";
import { type LiveType, PERM } from "@vaeom/shared";
import { concernedBy } from "./archive.js";
import { assignmentTasksOf } from "./assignments.js";
import type { Db } from "./db.js";
import { hubOf, publish } from "./events.js";

/*
 * Temps réel partout (feuille de route, groupe 4) : après toute écriture réussie sur une tâche, une équipe (membres,
 * droits, nom, invitations), une étiquette, une absence, un partage de calendrier, un compte (désactivé, supprimé, rôle,
 * profil, photo, préférences), un réglage d'instance (jours fériés, fuseau), un ticket de support ou la lecture des
 * notifications, un signal sans données part vers les personnes concernées, qui relisent l'API (droits appliqués à la
 * lecture). Un seul endroit, branché sur les routes :
 * - preHandler : relève qui voit l'objet AVANT l'écriture (une suppression, un changement de calendrier, un retrait de
 *   membre ou d'attribution doit aussi prévenir qui le voyait) ;
 * - onSend, réponse 2xx seulement : relève qui le voit APRÈS, et signale l'union. Une requête refusée (403, 404, 409…)
 *   ne signale rien : aucune personne ne reçoit de signal sur un objet qu'elle ne voit pas ou n'a pas vu.
 * Rien n'est calculé si personne n'écoute. Plusieurs signaux d'un même tour sont fusionnés par personne (EventHub) ;
 * le navigateur regroupe ceux d'une rafale (anti-rebond, web/src/lib/live.ts).
 */

type Audience = Partial<Record<LiveType, Iterable<number>>>;
/** before : qui voyait l'objet avant l'écriture ; after : qui le voit après, ou null si rien n'a changé (aucun signal). */
type Plan = { before: Audience; after: (payload: unknown) => Audience | null };

const ids = (v: unknown) => {
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

/** Qui voit une absence de `uid` : elle-même, les membres (avec « voir ») de ses équipes, ses partages acceptés avec « voir ». */
function absenceAudience(db: Db, uid: number): number[] {
  return (db.prepare(`SELECT ?1 u
    UNION SELECT m.user_id FROM team_members me JOIN team_members m ON m.team_id = me.team_id WHERE me.user_id = ?1 AND (m.perms & 1) = 1
    UNION SELECT grantee_id FROM calendar_shares WHERE owner_id = ?1 AND accepted_at IS NOT NULL AND (perms & 1) = 1`).all(uid) as { u: number }[]).map((r) => r.u);
}

/**
 * Membres d'une équipe : tous (page de l'équipe, droits) et ceux qui voient ses tâches ; `state` résume l'équipe (nom,
 * membres, rôles, droits) pour savoir si une écriture a réellement changé quelque chose. Index : clé primaire (team_id, user_id).
 */
function teamAudience(db: Db, teamId: number): { all: number[]; viewers: number[]; state: string } {
  const rows = db.prepare("SELECT user_id u, role r, perms p FROM team_members WHERE team_id = ? ORDER BY user_id").all(teamId) as { u: number; r: string; p: number }[];
  const team = db.prepare("SELECT name, description FROM teams WHERE id = ?").get(teamId);
  return { all: rows.map((r) => r.u), viewers: rows.filter((r) => r.p & 1).map((r) => r.u), state: JSON.stringify([team ?? null, rows]) };
}

/** Personnes qui voient les tâches personnelles de `ownerId` : lui et ses partages acceptés avec « voir ». */
const personalAudience = (db: Db, ownerId: number) =>
  [ownerId, ...(db.prepare("SELECT grantee_id u FROM calendar_shares WHERE owner_id = ? AND accepted_at IS NOT NULL AND (perms & 1) = 1").all(ownerId) as { u: number }[]).map((r) => r.u)];

/** Membres d'une équipe qui gèrent ses membres (droit « gérer ») : ils voient la liste de ses invitations. */
const teamManagers = (db: Db, teamId: number) =>
  (db.prepare("SELECT user_id u FROM team_members WHERE team_id = ? AND (perms & ?) = ?").all(teamId, PERM.gerer, PERM.gerer) as { u: number }[]).map((r) => r.u);

/** Membres des équipes de `uid` (lui compris) ; `viewers` : seulement ceux qui voient les tâches de l'équipe. */
const coMembers = (db: Db, uid: number, viewers = false) =>
  (db.prepare(`SELECT DISTINCT m.user_id u FROM team_members me JOIN team_members m ON m.team_id = me.team_id
    WHERE me.user_id = ?1 ${viewers ? "AND (m.perms & 1) = 1" : ""}`).all(uid) as { u: number }[]).map((r) => r.u);

/**
 * Personnes liées à `uid` par un partage de calendrier ACCEPTÉ, dans un sens ou dans l'autre (page Partages). Un partage
 * en attente ne compte pas : n'importe qui peut en créer un vers n'importe qui, il ne doit pas servir à observer l'activité
 * d'une personne (compte, nom, photo).
 */
const sharePartners = (db: Db, uid: number) =>
  (db.prepare(`SELECT grantee_id u FROM calendar_shares WHERE owner_id = ?1 AND accepted_at IS NOT NULL
    UNION SELECT owner_id FROM calendar_shares WHERE grantee_id = ?1 AND accepted_at IS NOT NULL`).all(uid) as { u: number }[]).map((r) => r.u);

/** Nom affiché et photo de `uid` (ce que les autres voient de lui) ; sert à savoir s'ils ont réellement changé. */
const shownIdentity = (db: Db, uid: number) =>
  JSON.stringify(db.prepare("SELECT username, first_name, last_name, avatar_at FROM users WHERE id = ?").get(uid) ?? null);

/** Administrateurs actifs (support : ils traitent les tickets). */
const activeAdmins = (db: Db) => (db.prepare("SELECT id u FROM users WHERE role = 'admin' AND disabled_at IS NULL").all() as { u: number }[]).map((r) => r.u);

/** Réunion de plusieurs audiences, type par type. */
function merge(...parts: (Audience | null | undefined)[]): Audience {
  const out: Partial<Record<LiveType, number[]>> = {};
  for (const a of parts) if (a) for (const [k, v] of Object.entries(a) as [LiveType, Iterable<number>][]) out[k] = [...(out[k] ?? []), ...v];
  return out;
}

/**
 * Équipe changée : sa page (membres, droits) se relit chez tous ses membres. Les tâches et les absences de l'équipe ne se
 * relisent que chez qui en gagne ou en perd la vue : `target` (membre ajouté, modifié, retiré), ou tous les membres qui
 * la voient (`target` = "tous" : équipe supprimée) ; jamais chez qui ne les voit ni avant ni après. En plus, pour un
 * membre visé : les tâches attribuées de l'équipe où il est partie se relisent chez qui les voit (ses attributions
 * peuvent tomber, sweepAssignments) ; s'il entre ou sort de l'équipe, les membres qui la voient relisent les absences
 * (les siennes leur apparaissent ou disparaissent).
 */
const teamPlan = (db: Db, teamId: number, target: number | "tous" | null): Plan => {
  const side = (a: ReturnType<typeof teamAudience>): Audience => {
    const v = target === "tous" ? a.viewers : target !== null && a.viewers.includes(target) ? [target] : [];
    return { teams: a.all, tasks: v, absences: v };
  };
  const member = typeof target === "number" ? target : null;
  // Tâches attribuées de l'équipe où le membre visé est partie (attribué, qui a attribué, auteur), relevées avant l'écriture.
  const party = member === null ? [] : (db.prepare(`SELECT x.task_id id FROM task_assignees x JOIN tasks t ON t.id = x.task_id WHERE t.team_id = ?1 AND x.user_id = ?2
      UNION SELECT x.task_id FROM task_assignees x JOIN tasks t ON t.id = x.task_id WHERE t.team_id = ?1 AND x.assigned_by = ?2
      UNION SELECT x.task_id FROM tasks t JOIN task_assignees x ON x.task_id = t.id WHERE t.team_id = ?1 AND t.owner_id = ?2`).all(teamId, member) as { id: number }[]).map((r) => r.id);
  const b = teamAudience(db, teamId);
  return {
    before: merge(side(b), { tasks: concernedBy(db, party) }),
    after: () => {
      const a = teamAudience(db, teamId);
      if (a.state === b.state) return null; // mêmes droits renvoyés, invitation refusée : rien
      const moved = member !== null && b.all.includes(member) !== a.all.includes(member);
      return merge(side(a), { tasks: concernedBy(db, party) }, moved ? { absences: [...b.viewers, ...a.viewers] } : null);
    },
  };
};

/**
 * Compte désactivé ou supprimé : qui voyait ses tâches (attribuées, où il est partie, ou dont il est l'auteur), les
 * membres de ses équipes, qui voyait ses absences et ses partenaires de partage ; relevé AVANT l'écriture (la cascade
 * efface ses lignes) et de nouveau après (tâches d'équipe confiées à un repreneur : celui-ci et ses lecteurs).
 */
const accountPlan = (db: Db, target: number): Plan => {
  const taskIds = [...new Set([...assignmentTasksOf(db, target), ...(db.prepare("SELECT id FROM tasks WHERE owner_id = ?").all(target) as { id: number }[]).map((r) => r.id)])];
  const audience = (): Audience => ({ tasks: concernedBy(db, taskIds), teams: coMembers(db, target), absences: absenceAudience(db, target), shares: sharePartners(db, target) });
  return { before: audience(), after: audience };
};

/** Ce qu'une écriture réussie doit signaler, selon la route ; null = rien. */
function planFor(db: Db, req: FastifyRequest): Plan | null {
  const url = req.routeOptions.url ?? "";
  const p = (req.params ?? {}) as Record<string, string>;
  const uid = req.user?.id;
  if (!uid) return null;

  // ── Certificat (administrateurs seulement) : dépôt, demande à l'AD, annulation, mode local, autorités. Les aperçus
  // (analyse, vérification des noms) n'écrivent rien et ne signalent rien. ──
  if (url.startsWith("/api/admin/certificat") && req.method !== "GET" && !url.endsWith("/analyse") && !url.endsWith("/verifier")) {
    return { before: {}, after: () => ({ certificat: activeAdmins(db) }) };
  }

  // ── Tâches : création, modification, statut, déplacement, attribution, liste, archivage, restauration, suppression ──
  if (url === "/api/tasks" && req.method === "POST") {
    return { before: {}, after: (body) => ({ tasks: concernedBy(db, [ids((body as { id?: unknown } | null)?.id)].filter((x): x is number => x !== null)) }) };
  }
  if (url.startsWith("/api/tasks/:id") && !url.endsWith("/review/later")) {
    const id = ids(p.id);
    if (!id) return null;
    // Toute écriture sur une tâche la date (updated_at) : date inchangée = rien n'a changé (coche renvoyée telle quelle…).
    const stamp = () => (db.prepare("SELECT updated_at FROM tasks WHERE id = ?").get(id) as { updated_at: string } | undefined)?.updated_at ?? null;
    const was = stamp();
    if (was === null) return null;
    return { before: { tasks: concernedBy(db, [id]) }, after: () => (stamp() === was ? null : { tasks: concernedBy(db, [id]) }) };
  }

  // ── Équipes : membres et droits, invitation acceptée, renommage, suppression ──
  if (url === "/api/teams/:id/members/:userId") {
    const id = ids(p.id);
    return id ? teamPlan(db, id, ids(p.userId)) : null;
  }
  if (url === "/api/admin/teams/:id") {
    const id = ids(p.id);
    return id ? teamPlan(db, id, req.method === "DELETE" ? "tous" : null) : null;
  }
  // Réponse à une invitation : acceptée, l'équipe change (teamPlan) ; acceptée ou refusée, la liste des invitations en
  // attente change chez les gestionnaires de l'équipe.
  if (url === "/api/invitations/:id/:answer") {
    const id = ids(p.id);
    const inv = id ? (db.prepare("SELECT team_id FROM team_invitations WHERE id=? AND user_id=?").get(id, uid) as { team_id: number } | undefined) : undefined;
    if (!inv) return null;
    const plan = teamPlan(db, inv.team_id, uid);
    // Ses autres onglets et appareils : invitation et sa notification (lue) disparaissent.
    // Équipe inchangée (refus) : ni ses membres ni ses lecteurs ne sont prévenus, seulement les gestionnaires et la personne.
    return {
      before: {},
      after: (body) => {
        const changed = plan.after(body);
        return merge(changed && plan.before, changed, { teams: teamManagers(db, inv.team_id), invitations: [uid], notifications: [uid] });
      },
    };
  }
  // Invitation envoyée ou retirée : la liste des invitations de l'équipe change chez ses gestionnaires (et chez qui agit :
  // un administrateur n'en est pas forcément membre). La personne invitée est prévenue par notify() / la route.
  if (url === "/api/teams/:id/invitations" || url === "/api/teams/:id/invitations/:invId") {
    const id = ids(p.id);
    return id ? { before: {}, after: () => ({ teams: [...teamManagers(db, id), uid] }) } : null;
  }

  // ── Comptes : désactivé, supprimé (audience relevée avant la cascade) ; rôle changé (la personne visée) ──
  if ((url === "/api/admin/users/:id/:action" && p.action === "desactiver") || (url === "/api/admin/users/:id" && req.method === "DELETE")) {
    const id = ids(p.id);
    return id ? accountPlan(db, id) : null;
  }
  if (url === "/api/admin/users/:id/role") {
    const id = ids(p.id);
    return id ? { before: {}, after: () => ({ compte: [id] }) } : null;
  }
  // Son profil ou sa photo : ses autres appareils (compte). Seulement si son nom affiché ou sa photo changent réellement
  // (un e-mail changé seul ne regarde que lui) : les membres de ses équipes (page de l'équipe), ceux qui voient ses tâches
  // (co-membres avec « voir », partages acceptés avec « voir ») et ses partenaires de partage acceptés (page Partages).
  if (url === "/api/auth/profile" || url === "/api/auth/avatar") {
    const was = shownIdentity(db, uid);
    return {
      before: {},
      after: () => {
        if (shownIdentity(db, uid) === was) return { compte: [uid] };
        return { compte: [uid], teams: coMembers(db, uid), tasks: [...coMembers(db, uid, true), ...personalAudience(db, uid)], shares: sharePartners(db, uid) };
      },
    };
  }
  if (url === "/api/auth/preferences") return { before: {}, after: () => ({ compte: [uid] }) };
  // Filtres enregistrés de la liste des tâches : propres au compte (ses autres onglets et appareils).
  if (url.startsWith("/api/task-filters")) return { before: {}, after: () => ({ compte: [uid] }) };
  // Notifications lues : la cloche de ses autres onglets et appareils se met à jour.
  if (url === "/api/notifications/lu" || url === "/api/notifications/:id/lu") return { before: {}, after: () => ({ notifications: [uid] }) };

  // ── Réglages d'instance : tous les navigateurs connectés relisent (le fuseau change aussi dates des tâches et absences) ──
  if (url === "/api/admin/holidays") return { before: {}, after: () => ({ calendrier: hubOf(db)?.connected() ?? [] }) };
  if (url === "/api/admin/timezone") {
    return { before: {}, after: () => { const all = hubOf(db)?.connected() ?? []; return { calendrier: all, tasks: all, absences: all }; } };
  }

  // ── Support : l'auteur du ticket et les administrateurs actifs ──
  if (url === "/api/support/tickets" && req.method === "POST") return { before: {}, after: () => ({ support: [uid, ...activeAdmins(db)] }) };
  if (url === "/api/support/tickets/:id" || url === "/api/support/tickets/:id/messages") {
    const id = ids(p.id);
    const t = id ? (db.prepare("SELECT author_id FROM tickets WHERE id = ?").get(id) as { author_id: number | null } | undefined) : undefined;
    if (!t) return null;
    return { before: {}, after: () => ({ support: [...(t.author_id !== null ? [t.author_id] : []), ...activeAdmins(db)] }) };
  }

  // ── Série arrêtée (même sans occurrence retirée) : qui voit son calendrier relit (série affichée sur ses occurrences) ──
  if (url === "/api/series/:id/arreter") {
    const id = ids(p.id);
    const s = id ? (db.prepare("SELECT team_id, owner_id FROM task_series WHERE id = ?").get(id) as { team_id: number | null; owner_id: number } | undefined) : undefined;
    if (!s) return null;
    return { before: {}, after: () => ({ tasks: s.team_id !== null ? teamAudience(db, s.team_id).viewers : personalAudience(db, s.owner_id) }) };
  }

  // ── Étiquettes : d'une équipe (ses membres avec « voir ») ou personnelles (soi, et ses partages : tâches affichées) ──
  if (url.startsWith("/api/labels")) {
    const team = ids((req.query as { equipe?: string } | undefined)?.equipe);
    const audience = (): Audience => {
      if (team) {
        const v = teamAudience(db, team).viewers;
        return { teams: v, tasks: v };
      }
      return { teams: [uid], tasks: personalAudience(db, uid) };
    };
    return { before: {}, after: audience };
  }

  // ── Absences : visibles des équipes et des partages de la personne ──
  if (url.startsWith("/api/absences")) return { before: {}, after: () => ({ absences: absenceAudience(db, uid) }) };

  // ── Partage de calendrier : la page Partages des deux personnes ; acceptée, l'invitée gagne ou perd la vue des tâches
  // et des absences ──
  if (url === "/api/shares" && req.method === "POST") {
    // Réponse du serveur (partage créé) : propriétaire et personne invitée.
    return { before: {}, after: (body) => { const b = body as { ownerId?: unknown; userId?: unknown } | null; return { shares: [ids(b?.ownerId), ids(b?.userId)].filter((x): x is number => x !== null) }; } };
  }
  if (url.startsWith("/api/shares/:id")) {
    const id = ids(p.id);
    const s = id ? (db.prepare("SELECT owner_id, grantee_id, accepted_at FROM calendar_shares WHERE id=?").get(id) as { owner_id: number; grantee_id: number; accepted_at: string | null } | undefined) : undefined;
    if (!s || (s.owner_id !== uid && s.grantee_id !== uid)) return null;
    const both = [s.owner_id, s.grantee_id];
    const seen = (accepted: boolean): Audience => (accepted ? { shares: both, tasks: both, absences: both } : { shares: both });
    return {
      before: seen(!!s.accepted_at),
      after: () => seen(!!(db.prepare("SELECT accepted_at FROM calendar_shares WHERE id=?").get(id) as { accepted_at: string | null } | undefined)?.accepted_at),
    };
  }
  return null;
}

const plans = new WeakMap<FastifyRequest, Plan>();
const WRITES = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function liveSignals(app: FastifyInstance, db: Db) {
  // Le temps réel est accessoire : une erreur en calculant une audience est journalisée, jamais remontée (l'écriture a
  // lieu, la réponse part telle quelle, seul le signal manque).
  app.addHook("preHandler", async (req) => {
    if (!WRITES.has(req.method) || !hubOf(db)?.size) return;
    try {
      const plan = planFor(db, req);
      if (plan) plans.set(req, plan);
    } catch (err) {
      req.log.warn({ err, route: req.routeOptions.url }, "temps réel : audience non calculée (avant l'écriture)");
    }
  });
  app.addHook("onSend", async (req, reply, payload) => {
    const plan = plans.get(req);
    if (!plan) return payload;
    plans.delete(req);
    if (reply.statusCode >= 300) return payload;
    let body: unknown = null;
    if (typeof payload === "string" && payload.startsWith("{")) {
      try {
        body = JSON.parse(payload);
      } catch {
        body = null;
      }
    }
    try {
      const after = plan.after(body);
      if (!after) return payload;
      for (const type of new Set([...Object.keys(plan.before), ...Object.keys(after)]) as Set<LiveType>) {
        publish(db, new Set([...(plan.before[type] ?? []), ...(after[type] ?? [])]), { type });
      }
    } catch (err) {
      req.log.warn({ err, route: req.routeOptions.url }, "temps réel : signal non envoyé (après l'écriture)");
    }
    return payload;
  });
}
