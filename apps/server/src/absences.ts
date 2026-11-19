import type { FastifyInstance } from "fastify";
import { type Absence, AbsenceInput, CivilDate } from "@vaeom/shared";
import { z } from "zod";
import { type Db, now } from "./db.js";
import { HttpError, IdParam, noContent, parse } from "./http.js";
import { memberOf } from "./teams.js";
import { displayName } from "./users.js";

type Row = { id: number; user_id: number; type: Absence["type"]; start_date: string; end_date: string; period: Absence["period"]; note: string; username: string; first_name: string; last_name: string };

const Query = z
  .object({ from: CivilDate, to: CivilDate, team: z.coerce.number().int().positive().optional() })
  .strict()
  .refine((q) => q.to >= q.from && Date.parse(q.to) - Date.parse(q.from) <= 400 * 864e5, "période invalide (400 jours au plus)");

/**
 * Absences : chacun gère les siennes. Avec ?team=, on voit aussi celles des membres de l'équipe si l'on y a « voir ».
 * Le motif d'un collègue n'est jamais envoyé (peut relever de la santé : arrêt maladie, maternité) : seulement « absent ».
 */
export async function absenceRoutes(app: FastifyInstance, db: Db) {
  const present = (r: Row, uid: number): Absence => {
    const mine = r.user_id === uid;
    return {
      id: r.id, userId: r.user_id, userName: displayName(r), mine, type: mine ? r.type : null,
      startDate: r.start_date, endDate: r.end_date, period: r.period, note: mine ? r.note : "",
    };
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
    }
    const rows = db.prepare(`${SEL} WHERE ${who} AND a.end_date >= ? AND a.start_date <= ? ORDER BY a.start_date LIMIT 2000`).all(...args, q.from, q.to) as Row[];
    return rows.map((r) => present(r, uid));
  });

  app.post("/api/absences", async (req, reply) => {
    const b = parse(AbsenceInput, req.body);
    const uid = req.user!.id;
    if ((db.prepare("SELECT count(*) n FROM absences WHERE user_id=?").get(uid) as { n: number }).n >= 1000) throw new HttpError(400, "1 000 absences au maximum");
    const id = Number(
      db.prepare("INSERT INTO absences(user_id,type,start_date,end_date,period,note,created_at) VALUES(?,?,?,?,?,?,?)")
        .run(uid, b.type, b.startDate, b.endDate, b.period, b.note, now()).lastInsertRowid,
    );
    return reply.code(201).send(present(own(id, uid)!, uid));
  });

  app.put("/api/absences/:id", async (req) => {
    const id = IdParam(req.params);
    const uid = req.user!.id;
    if (!own(id, uid)) throw new HttpError(404, "Introuvable");
    const b = parse(AbsenceInput, req.body);
    db.prepare("UPDATE absences SET type=?, start_date=?, end_date=?, period=?, note=? WHERE id=?").run(b.type, b.startDate, b.endDate, b.period, b.note, id);
    return present(own(id, uid)!, uid);
  });

  app.delete("/api/absences/:id", async (req, reply) => {
    const id = IdParam(req.params);
    const r = db.prepare("DELETE FROM absences WHERE id=? AND user_id=?").run(id, req.user!.id);
    if (!r.changes) throw new HttpError(404, "Introuvable");
    return noContent(reply);
  });
}
