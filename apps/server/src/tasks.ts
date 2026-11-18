import type { FastifyInstance } from "fastify";
import { TaskInput, TaskPatch } from "@vaeom/shared";
import { type Db, now } from "./db.js";
import { HttpError, IdParam, noContent, parse } from "./http.js";

const COLS = "id, title, description, status, created_at createdAt, updated_at updatedAt";

// Chaque requête est bornée à owner_id : aucune référence directe d'objet exploitable (IDOR, A01:2025).
export async function taskRoutes(app: FastifyInstance, db: Db) {
  const get = (id: number, owner: number) => db.prepare(`SELECT ${COLS} FROM tasks WHERE id=? AND owner_id=?`).get(id, owner);

  app.get("/api/tasks", async (req) =>
    db.prepare(`SELECT ${COLS} FROM tasks WHERE owner_id=? ORDER BY updated_at DESC LIMIT 1000`).all(req.user!.id),
  );

  app.post("/api/tasks", async (req, reply) => {
    const t = parse(TaskInput, req.body);
    const ts = now();
    const id = Number(
      db.prepare("INSERT INTO tasks(owner_id,title,description,status,created_at,updated_at) VALUES(?,?,?,?,?,?)")
        .run(req.user!.id, t.title, t.description, t.status, ts, ts).lastInsertRowid,
    );
    return reply.code(201).send(get(id, req.user!.id));
  });

  app.patch("/api/tasks/:id", async (req) => {
    const id = IdParam(req.params);
    const p = parse(TaskPatch, req.body);
    const cur = get(id, req.user!.id) as Record<string, string> | undefined;
    if (!cur) throw new HttpError(404, "Introuvable");
    db.prepare("UPDATE tasks SET title=?, description=?, status=?, updated_at=? WHERE id=? AND owner_id=?").run(
      p.title ?? cur.title!, p.description ?? cur.description!, p.status ?? cur.status!, now(), id, req.user!.id,
    );
    return get(id, req.user!.id);
  });

  app.delete("/api/tasks/:id", async (req, reply) => {
    const id = IdParam(req.params);
    const r = db.prepare("DELETE FROM tasks WHERE id=? AND owner_id=?").run(id, req.user!.id);
    if (!r.changes) throw new HttpError(404, "Introuvable");
    return noContent(reply);
  });
}
