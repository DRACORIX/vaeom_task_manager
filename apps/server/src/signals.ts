import type { FastifyInstance, FastifyRequest } from "fastify";
import type { LiveType } from "@vaeom/shared";
import { concernedBy } from "./archive.js";
import type { Db } from "./db.js";
import { hubOf, publish } from "./events.js";

/*
 * Temps réel partout (feuille de route, groupe 4) : après toute écriture réussie sur une tâche, une équipe (membres,
 * droits, nom), une étiquette, une absence ou un partage de calendrier, un signal sans données part vers les personnes
 * concernées, qui relisent l'API (droits appliqués à la lecture). Un seul endroit, branché sur les routes :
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
export function absenceAudience(db: Db, uid: number): number[] {
  return (db.prepare(`SELECT ?1 u
    UNION SELECT m.user_id FROM team_members me JOIN team_members m ON m.team_id = me.team_id WHERE me.user_id = ?1 AND (m.perms & 1) = 1
    UNION SELECT grantee_id FROM calendar_shares WHERE owner_id = ?1 AND accepted_at IS NOT NULL AND (perms & 1) = 1`).all(uid) as { u: number }[]).map((r) => r.u);
}

/**
 * Membres d'une équipe : tous (page de l'équipe, droits) et ceux qui voient ses tâches ; `state` résume l'équipe (nom,
 * membres, rôles, droits) pour savoir si une écriture a réellement changé quelque chose. Index : clé primaire (team_id, user_id).
 */
export function teamAudience(db: Db, teamId: number): { all: number[]; viewers: number[]; state: string } {
  const rows = db.prepare("SELECT user_id u, role r, perms p FROM team_members WHERE team_id = ? ORDER BY user_id").all(teamId) as { u: number; r: string; p: number }[];
  const team = db.prepare("SELECT name, description FROM teams WHERE id = ?").get(teamId);
  return { all: rows.map((r) => r.u), viewers: rows.filter((r) => r.p & 1).map((r) => r.u), state: JSON.stringify([team ?? null, rows]) };
}

/** Personnes qui voient les tâches personnelles de `ownerId` : lui et ses partages acceptés avec « voir ». */
const personalAudience = (db: Db, ownerId: number) =>
  [ownerId, ...(db.prepare("SELECT grantee_id u FROM calendar_shares WHERE owner_id = ? AND accepted_at IS NOT NULL AND (perms & 1) = 1").all(ownerId) as { u: number }[]).map((r) => r.u)];

/**
 * Équipe changée : sa page (membres, droits) se relit chez tous ses membres. Les tâches et les absences de l'équipe ne se
 * relisent que chez qui en gagne ou en perd la vue : `target` (membre ajouté, modifié, retiré), ou tous les membres qui
 * la voient (`target` = "tous" : équipe supprimée) ; jamais chez qui ne les voit ni avant ni après.
 */
const teamPlan = (db: Db, teamId: number, target: number | "tous" | null): Plan => {
  const side = (a: ReturnType<typeof teamAudience>): Audience => {
    const v = target === "tous" ? a.viewers : target !== null && a.viewers.includes(target) ? [target] : [];
    return { teams: a.all, tasks: v, absences: v };
  };
  const b = teamAudience(db, teamId);
  return {
    before: side(b),
    after: () => {
      const a = teamAudience(db, teamId);
      return a.state === b.state ? null : side(a); // mêmes droits renvoyés, invitation refusée : rien
    },
  };
};

/** Ce qu'une écriture réussie doit signaler, selon la route ; null = rien. */
function planFor(db: Db, req: FastifyRequest): Plan | null {
  const url = req.routeOptions.url ?? "";
  const p = (req.params ?? {}) as Record<string, string>;
  const uid = req.user?.id;
  if (!uid) return null;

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
  if (url === "/api/invitations/:id/:answer") {
    const id = ids(p.id);
    const inv = id ? (db.prepare("SELECT team_id FROM team_invitations WHERE id=? AND user_id=?").get(id, uid) as { team_id: number } | undefined) : undefined;
    return inv ? teamPlan(db, inv.team_id, uid) : null;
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

  // ── Partage de calendrier : la personne invitée gagne ou perd la vue des tâches et des absences ──
  if (url.startsWith("/api/shares/:id")) {
    const id = ids(p.id);
    const s = id ? (db.prepare("SELECT owner_id, grantee_id, accepted_at FROM calendar_shares WHERE id=?").get(id) as { owner_id: number; grantee_id: number; accepted_at: string | null } | undefined) : undefined;
    if (!s || (s.owner_id !== uid && s.grantee_id !== uid)) return null;
    const seen = (accepted: boolean): Audience => (accepted ? { tasks: [s.owner_id, s.grantee_id], absences: [s.owner_id, s.grantee_id] } : {});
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
  app.addHook("preHandler", async (req) => {
    if (!WRITES.has(req.method) || !hubOf(db)?.size) return;
    const plan = planFor(db, req);
    if (plan) plans.set(req, plan);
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
    const after = plan.after(body);
    if (!after) return payload;
    for (const type of new Set([...Object.keys(plan.before), ...Object.keys(after)]) as Set<LiveType>) {
      publish(db, new Set([...(plan.before[type] ?? []), ...(after[type] ?? [])]), { type });
    }
    return payload;
  });
}
