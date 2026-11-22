import type { FastifyInstance } from "fastify";
import { type Absence, AbsenceInput, CivilDate } from "@vaeom/shared";
import { z } from "zod";
import { type Db, now, tx } from "./db.js";
import { HttpError, IdParam, noContent, parse } from "./http.js";
import { audit } from "./audit.js";
import { shareOf } from "./shares.js";
import { memberOf } from "./teams.js";
import { displayName } from "./users.js";

type Row = { id: number; user_id: number; type: Absence["type"]; start_date: string; end_date: string; period: Absence["period"]; note: string; username: string; first_name: string; last_name: string };

const Query = z
  .object({ from: CivilDate, to: CivilDate, team: z.coerce.number().int().positive().optional(), owner: z.coerce.number().int().positive().optional() })
  .strict()
  .refine((q) => q.to >= q.from && Date.parse(q.to) - Date.parse(q.from) <= 400 * 864e5, "période invalide (400 jours au plus)");

/**
 * Absences : chacun gère les siennes. Avec ?team=, on voit aussi celles des membres de l'équipe si l'on y a « voir » ;
 * avec ?owner=, celles d'une personne qui m'a partagé son calendrier.
 * Le motif (peut relever de la santé : arrêt maladie, maternité) n'est envoyé qu'à son auteur et à ceux qu'il a choisis :
 * une équipe (vue de cette équipe) ou une personne. Sinon : seulement « absent ». La note reste toujours privée.
 */
export async function absenceRoutes(app: FastifyInstance, db: Db) {
  type Grant = { absence_id: number; team_id: number | null; user_id: number | null };
  /** Destinataires des motifs, en une requête pour toutes les absences affichées. */
  const grantsOf = (ids: number[]) => {
    const m = new Map<number, Grant[]>();
    if (!ids.length) return m;
    for (const g of db.prepare("SELECT absence_id, team_id, user_id FROM absence_reason_grants WHERE absence_id IN (SELECT value FROM json_each(?))").all(JSON.stringify(ids)) as Grant[]) {
      m.set(g.absence_id, [...(m.get(g.absence_id) ?? []), g]);
    }
    return m;
  };
  const present = (r: Row, uid: number, team?: number, all?: Map<number, Grant[]>): Absence => {
    const mine = r.user_id === uid;
    const g = (all ?? grantsOf([r.id])).get(r.id) ?? [];
    const shown = mine || g.some((x) => x.user_id === uid || (team !== undefined && x.team_id === team));
    return {
      id: r.id, userId: r.user_id, userName: displayName(r), mine, type: shown ? r.type : null,
      startDate: r.start_date, endDate: r.end_date, period: r.period, note: mine ? r.note : "",
      reasonTeams: mine ? g.flatMap((x) => (x.team_id ? [x.team_id] : [])) : [],
      reasonUsers: mine ? g.flatMap((x) => (x.user_id ? [x.user_id] : [])) : [],
    };
  };
  /** Destinataires du motif : seulement mes équipes et les personnes avec qui je partage mon calendrier. */
  const setGrants = (id: number, uid: number, b: { reasonTeams: number[]; reasonUsers: number[] }) => {
    for (const t of b.reasonTeams) if (!memberOf(db, t, uid)) throw new HttpError(400, "Motif : équipe dont vous n'êtes pas membre");
    for (const u of b.reasonUsers) {
      if (!db.prepare("SELECT 1 FROM calendar_shares WHERE owner_id=? AND grantee_id=? AND accepted_at IS NOT NULL").get(uid, u)) throw new HttpError(400, "Motif : personne avec qui vous ne partagez pas votre calendrier");
    }
    db.prepare("DELETE FROM absence_reason_grants WHERE absence_id=?").run(id);
    const ins = db.prepare("INSERT INTO absence_reason_grants(absence_id,team_id,user_id) VALUES(?,?,?)");
    for (const t of new Set(b.reasonTeams)) ins.run(id, t, null);
    for (const u of new Set(b.reasonUsers)) ins.run(id, null, u);
  };
  const SEL = "SELECT a.*, u.username, u.first_name, u.last_name FROM absences a JOIN users u ON u.id=a.user_id";
  const own = (id: number, uid: number) => db.prepare(`${SEL} WHERE a.id=? AND a.user_id=?`).get(id, uid) as Row | undefined;

  app.get("/api/absences", async (req) => {
    const q = parse(Query, req.query);
    const uid = req.user!.id;
    let who = "a.user_id = ?";
    const args: (string | number)[] = [uid];
    if (q.team) {
      const m = memberOf(db, q.team, uid);
      if (!m || (m.perms & 1) !== 1) throw new HttpError(404, "Équipe introuvable");
      who = "(a.user_id = ? OR a.user_id IN (SELECT user_id FROM team_members WHERE team_id = ?))";
      args.push(q.team);
    } else if (q.owner && q.owner !== uid) {
      const s = shareOf(db, q.owner, uid);
      if (!s || (s.perms & 1) !== 1) throw new HttpError(404, "Calendrier introuvable");
      args[0] = q.owner;
    }
    const rows = db.prepare(`${SEL} WHERE ${who} AND a.end_date >= ? AND a.start_date <= ? ORDER BY a.start_date LIMIT 2000`).all(...args, q.from, q.to) as Row[];
    const all = grantsOf(rows.map((r) => r.id));
    return rows.map((r) => present(r, uid, q.team, all));
  });

  app.post("/api/absences", async (req, reply) => {
    const b = parse(AbsenceInput, req.body);
    const uid = req.user!.id;
    if ((db.prepare("SELECT count(*) n FROM absences WHERE user_id=?").get(uid) as { n: number }).n >= 1000) throw new HttpError(400, "1 000 absences au maximum");
    const id = tx(db, () => {
      const id = Number(
        db.prepare("INSERT INTO absences(user_id,type,start_date,end_date,period,note,created_at) VALUES(?,?,?,?,?,?,?)")
          .run(uid, b.type, b.startDate, b.endDate, b.period, b.note, now()).lastInsertRowid,
      );
      setGrants(id, uid, b);
      return id;
    });
    if (b.reasonTeams.length || b.reasonUsers.length) audit(db, req, "absence.motif_partage", `${b.reasonTeams.length} équipe(s), ${b.reasonUsers.length} personne(s)`);
    return reply.code(201).send(present(own(id, uid)!, uid));
  });

  app.put("/api/absences/:id", async (req) => {
    const id = IdParam(req.params);
    const uid = req.user!.id;
    if (!own(id, uid)) throw new HttpError(404, "Introuvable");
    const b = parse(AbsenceInput, req.body);
    tx(db, () => {
      db.prepare("UPDATE absences SET type=?, start_date=?, end_date=?, period=?, note=? WHERE id=?").run(b.type, b.startDate, b.endDate, b.period, b.note, id);
      setGrants(id, uid, b);
    });
    return present(own(id, uid)!, uid);
  });

  app.delete("/api/absences/:id", async (req, reply) => {
    const id = IdParam(req.params);
    const r = db.prepare("DELETE FROM absences WHERE id=? AND user_id=?").run(id, req.user!.id);
    if (!r.changes) throw new HttpError(404, "Introuvable");
    return noContent(reply);
  });
}
