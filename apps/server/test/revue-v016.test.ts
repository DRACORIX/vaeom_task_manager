import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.js";
import { JOURNAL_SCHEMA, openJournal, eventsWhere, pageSql, requestsWhere, JOURNAL_COLS, RequestFilters, EventFilters } from "../src/journal.js";
import { TASK_SQL, taskListSql, type TaskRange } from "../src/tasks.js";
import { auth, createUser, makeApp, setupAdmin, type Session } from "./helpers.js";

/*
 * Revue de sécurité et de performance de la v0.16.0 : un test par constat corrigé (les constats sur le temps réel
 * sont dans events.test.ts et web/test/live.test.tsx).
 */

type Ctx = Awaited<ReturnType<typeof makeApp>>;
const call = (app: Ctx["app"], s: Session, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: Record<string, unknown>) =>
  app.inject({ method, url, headers: auth(s), ...(payload ? { payload } : {}) });
const idOf = (db: Ctx["db"], u: string) => (db.prepare("SELECT id FROM users WHERE username=?").get(u) as { id: number }).id;
const plan = (db: { prepare: (s: string) => { all: (...a: never[]) => unknown[] } }, sql: string, args: unknown[]) =>
  (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...(args as never[])) as { detail: string }[]).map((r) => r.detail);

/** GET /api/tasks tel qu'écrit avant la revue (filtre direct sur tasks) : la référence des résultats attendus. */
function referenceSql(q: TaskRange, uid: number) {
  let sql = `${TASK_SQL.SELECT} AND t.archived_at IS NULL`;
  const args: (string | number)[] = [uid];
  if (q.from && q.to) {
    sql += " AND (t.due_date BETWEEN ? AND ? OR substr(coalesce(t.deadline_date, ''),1,10) BETWEEN ? AND ?)";
    args.push(q.from, q.to, q.from, q.to);
  }
  if (q.team) {
    sql += " AND t.team_id = ?";
    args.push(q.team);
  }
  if (q.owner && q.owner !== uid) {
    sql += " AND t.owner_id = ? AND t.team_id IS NULL";
    args.push(q.owner);
  } else if (q.owner === uid) sql += " AND t.owner_id = ?1 AND t.team_id IS NULL";
  else sql += " AND (t.owner_id = ?1 OR t.team_id IS NOT NULL)";
  return { sql, args };
}

describe("P1 : GET /api/tasks sur une période, sans balayage de tasks", () => {
  // Jeu de données varié : 6 personnes, 3 équipes (membres avec et sans « voir »), partages acceptés ou non, avec ou
  // sans « voir », tâches personnelles et d'équipe, attribuées, archivées, dates et échéances sur les bornes.
  async function dataset() {
    const ctx = await makeApp();
    const { db } = ctx;
    const ts = "2026-11-01T00:00:00.000Z";
    for (let i = 1; i <= 6; i++) db.prepare("INSERT INTO users(username,password_hash,role,created_at) VALUES(?,?,?,?)").run(`u${i}`, "x", "user", ts);
    for (const n of ["T1", "T2", "T3"]) db.prepare("INSERT INTO teams(name,created_at) VALUES(?,?)").run(n, ts);
    const member = db.prepare("INSERT INTO team_members(team_id,user_id,role,perms,added_at) VALUES(?,?,'membre',?,?)");
    for (const [t, u, p] of [[1, 1, 63], [1, 2, 1], [1, 3, 0], [2, 2, 3], [2, 4, 1], [3, 5, 2], [3, 1, 1], [2, 6, 0]] as const) member.run(t, u, p, ts);
    const share = db.prepare("INSERT INTO calendar_shares(owner_id,grantee_id,perms,created_at,accepted_at) VALUES(?,?,?,?,?)");
    for (const [o, g, p, acc] of [[1, 2, 1, ts], [3, 2, 1, null], [4, 1, 0, ts], [5, 1, 1, ts], [6, 3, 3, ts]] as const) share.run(o, g, p, ts, acc);
    const dates = [null, "2026-11-30", "2026-12-01", "2026-12-15", "2026-12-31", "2027-01-01", "2026-06-01"];
    let seed = 7;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % n);
    const ins = db.prepare(`INSERT INTO tasks(owner_id,team_id,title,status,due_date,deadline_date,archived_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)`);
    for (let i = 0; i < 600; i++) {
      const owner = 1 + rnd(6);
      const team = rnd(3) === 0 ? null : 1 + rnd(3);
      ins.run(owner, team, `t${i}`, rnd(4) === 0 ? "fait" : "a_faire", dates[rnd(dates.length)]!, dates[rnd(dates.length)]!, rnd(7) === 0 ? ts : null, ts, `2026-11-${String(1 + rnd(28)).padStart(2, "0")}T00:00:00.000Z`);
    }
    const assign = db.prepare("INSERT OR IGNORE INTO task_assignees(task_id,user_id,assigned_by,state,assigned_at) VALUES(?,?,?,'proposee',?)");
    for (let i = 0; i < 150; i++) assign.run(1 + rnd(600), 1 + rnd(6), 1 + rnd(6), ts);
    return ctx;
  }
  const variants: TaskRange[] = [
    {}, { from: "2026-12-01", to: "2026-12-31" }, { from: "2026-11-30", to: "2026-11-30" }, { from: "2027-01-01", to: "2026-12-01" },
    { from: "2026-12-01" }, { to: "2026-12-31" }, { from: "2000-01-01", to: "2099-12-31" },
  ];
  const scopes = (uid: number): TaskRange[] => [{}, { team: 1 }, { team: 2 }, { team: 3 }, { owner: uid }, { owner: 1 }, { owner: 3 }, { owner: 5 }, { team: 2, owner: uid }];

  it("mêmes résultats que le filtre direct, pour chaque personne, calendrier et période (bornes comprises)", async () => {
    const { db } = await dataset();
    let compared = 0;
    let nonEmpty = 0;
    for (let uid = 1; uid <= 6; uid++) {
      for (const s of scopes(uid)) {
        for (const v of variants) {
          const q = { ...s, ...v };
          const ref = referenceSql(q, uid);
          const now = taskListSql(q, uid);
          const a = (db.prepare(ref.sql).all(...ref.args) as { id: number }[]).map((r) => r.id).sort((x, y) => x - y);
          const b = (db.prepare(now.sql).all(...now.args) as { id: number }[]).map((r) => r.id).sort((x, y) => x - y);
          expect(b, JSON.stringify({ uid, q })).toEqual(a);
          compared++;
          if (a.length) nonEmpty++;
        }
      }
    }
    expect(compared).toBe(6 * 9 * variants.length);
    // Le jeu de données n'est pas trivial (depuis S-29, l'auteur d'une tâche d'équipe hors de l'équipe ne la voit plus).
    expect(nonEmpty).toBeGreaterThan(compared / 4);
  });

  it("plan d'exécution : chaque branche passe par un index, jamais de SCAN de tasks", async () => {
    const { db } = await dataset();
    for (const s of scopes(2)) {
      for (const v of [{ from: "2026-12-01", to: "2026-12-31" }, {}]) {
        const { sql, args } = taskListSql({ ...s, ...v }, 2);
        const p = plan(db, sql, args);
        expect(p.filter((l) => /^SCAN (t|k|tasks)\b/.test(l)), JSON.stringify({ s, v, p })).toEqual([]);
        if (v.from && !s.owner && !s.team) {
          for (const idx of ["tasks_owner_due", "tasks_owner_deadline", "tasks_team_due", "tasks_team_deadline", "team_members_user"]) {
            expect(p.join("\n"), idx).toContain(idx);
          }
        }
      }
    }
  });
});

describe("P2 : filtres du journal servis par index", () => {
  it("utilisateur : UNION de deux branches indexées (compte, identifiant tenté) ; IP et début de route indexés", () => {
    const j = openJournal(null, { days: 90, maxRows: 1000 });
    const jdb = j.read();
    const ev = eventsWhere(EventFilters.parse({ utilisateur: "alice" }), 5, "alice");
    const pe = plan(jdb, pageSql(ev.w, JOURNAL_COLS.events, 100, ev.arms).sql, pageSql(ev.w, JOURNAL_COLS.events, 100, ev.arms).args);
    expect(pe.join("\n")).toContain("events_user");
    expect(pe.join("\n")).toContain("events_actor");
    expect(pe.filter((l) => /SCAN events\b/.test(l))).toEqual([]);
    const cases: [Record<string, string>, string][] = [[{ ip: "10.0.0.1" }, "requests_ip"], [{ route: "/api/teams/" }, "requests_route"]];
    for (const [f, idx] of cases) {
      const w = requestsWhere(RequestFilters.parse(f), null);
      const { sql, args } = pageSql(w, JOURNAL_COLS.requests, 100);
      const p = plan(jdb, sql, args);
      expect(p.join("\n"), idx).toContain(idx);
      expect(p.filter((l) => /^SCAN requests\b/.test(l))).toEqual([]);
    }
    const ip = eventsWhere(EventFilters.parse({ ip: "10.0.0.1" }), null, null);
    expect(plan(jdb, pageSql(ip.w, JOURNAL_COLS.events, 100).sql, pageSql(ip.w, JOURNAL_COLS.events, 100).args).join("\n")).toContain("events_ip");
    j.close();
  });

  it("filtre utilisateur : mêmes lignes qu'avant (compte OU identifiant tenté), pagination comprise", async () => {
    const { app, db } = await makeApp();
    const admin = await setupAdmin(app);
    await createUser(app, db, "alice");
    for (let i = 0; i < 3; i++) await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin: "https://vaeom.test", "x-forwarded-for": `10.2.0.${i}` }, payload: { username: "ALICE", password: "faux-mot-de-passe" } });
    const all: string[] = [];
    let cursor: number | null = null;
    do {
      const r = (await call(app, admin, "GET", `/api/admin/journal/evenements?utilisateur=alice&limite=1${cursor ? `&avant=${cursor}` : ""}`)).json() as { items: { id: number; action: string }[]; next: number | null };
      all.push(...r.items.map((e) => e.action));
      cursor = r.next;
    } while (cursor);
    expect(all.sort()).toEqual(["auth.connexion", "auth.echec", "auth.echec", "auth.echec"]);
  });
});

describe("M2 : le journal ne remplit jamais le disque", () => {
  it("taille plafonnée (max_page_count) : plein, il purge les plus anciennes lignes et continue d'écrire", () => {
    const j = openJournal(null, { days: 90, maxRows: 10_000_000, maxBytes: 4 * 1024 * 1024 });
    const jdb = j.read();
    const max = (jdb.prepare("PRAGMA max_page_count").get() as { max_page_count: number }).max_page_count;
    const size = (jdb.prepare("PRAGMA page_size").get() as { page_size: number }).page_size;
    expect(max * size).toBeLessThanOrEqual(4 * 1024 * 1024);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    for (let round = 0; round < 80; round++) {
      for (let i = 0; i < 500; i++) j.request({ method: "GET", route: `/api/tasks/:id/r${round}`, status: 200, ms: 1, userId: 1, ip: "192.168.100.200", size: 1234 });
      j.flush();
    }
    spy.mockRestore();
    expect((jdb.prepare("PRAGMA page_count").get() as { page_count: number }).page_count).toBeLessThanOrEqual(max);
    // Les dernières entrées sont là ; les plus anciennes ont été purgées pour leur faire de la place.
    expect((jdb.prepare("SELECT count(*) n FROM requests WHERE route = '/api/tasks/:id/r79'").get() as { n: number }).n).toBe(500);
    expect((jdb.prepare("SELECT count(*) n FROM requests WHERE route = '/api/tasks/:id/r0'").get() as { n: number }).n).toBe(0);
    j.close();
  });

  it("disque réellement plein (SQLITE_FULL loin du plafond) : rien n'est supprimé, les entrées sont comptées comme perdues", () => {
    const j = openJournal(null, { days: 90, maxRows: 10_000_000 });
    const jdb = j.read();
    for (let i = 0; i < 100; i++) j.request({ method: "GET", route: "/avant", status: 200, ms: 1, userId: null, ip: null, size: null });
    j.flush();
    const prep = jdb.prepare.bind(jdb);
    const full = Object.assign(new Error("database or disk is full"), { errcode: 13 });
    const spyPrep = vi.spyOn(jdb, "prepare").mockImplementation((sql: string) =>
      sql.startsWith("INSERT INTO requests") ? ({ run: () => { throw full; } } as unknown as ReturnType<typeof prep>) : prep(sql));
    const spyErr = vi.spyOn(console, "error").mockImplementation(() => {});
    for (let i = 0; i < 10; i++) j.request({ method: "GET", route: "/pendant", status: 200, ms: 1, userId: null, ip: null, size: null });
    j.flush();
    spyPrep.mockRestore();
    spyErr.mockRestore();
    expect(j.lost).toBe(10);
    expect((jdb.prepare("SELECT count(*) n FROM requests WHERE route = '/avant'").get() as { n: number }).n).toBe(100);
    j.flush(); // disque libéré : la perte est journalisée
    expect(jdb.prepare("SELECT detail FROM events WHERE action = 'journal.pertes'").all()).toHaveLength(1);
    j.close();
  });

  it("journal au schéma 1 proche du plafond : migré (index créés), jamais mis de côté", () => {
    const dir = mkdtempSync(join(tmpdir(), "vaeom-jcap-"));
    try {
      const file = join(dir, "journal.db");
      const max = 2 * 1024 * 1024;
      openJournal(file, { days: 90, maxRows: 10_000_000, maxBytes: 64 * 1024 * 1024 }).close();
      // Retour au schéma 1 (sans les index des v2 et v3), rempli jusqu'à ~95 % du futur plafond.
      const raw = new DatabaseSync(file);
      raw.exec("DROP INDEX events_action; DROP INDEX events_actor; DROP INDEX events_ip; DROP INDEX requests_ip; DROP INDEX requests_route; PRAGMA user_version=1;");
      const ins = raw.prepare("INSERT INTO requests(at,method,route,status,ms,user_id,ip,size) VALUES(?,'GET',?,200,1,1,'10.0.0.1',10)");
      const size = () => (raw.prepare("PRAGMA page_count").get() as { page_count: number }).page_count * (raw.prepare("PRAGMA page_size").get() as { page_size: number }).page_size;
      for (let n = 0; size() < 0.95 * max; n++) {
        raw.exec("BEGIN");
        for (let i = 0; i < 500; i++) ins.run(new Date().toISOString(), `/api/route/${n}/${i}`);
        raw.exec("COMMIT");
      }
      raw.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      raw.close();
      const j = openJournal(file, { days: 90, maxRows: 10_000_000, maxBytes: max });
      expect(j.enabled).toBe(true);
      expect((j.read().prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(JOURNAL_SCHEMA);
      expect((j.read().prepare("SELECT count(*) n FROM requests").get() as { n: number }).n).toBeGreaterThan(0);
      j.prune(); // au-delà du seuil : les plus anciennes partent
      j.close();
      expect(readdirSync(dir).some((f) => f.includes("ecarte"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("purge par plages d'identifiants, jusqu'au bout (plus de limite de tours)", () => {
    const j = openJournal(null, { days: 90, maxRows: 1000 });
    const jdb = j.read();
    const old = new Date(Date.now() - 100 * 864e5).toISOString();
    const ins = jdb.prepare("INSERT INTO requests(at,method,route,status,ms) VALUES(?,'GET','/x',200,1)");
    jdb.exec("BEGIN");
    for (let i = 0; i < 130_000; i++) ins.run(old); // au-delà de l'ancien maximum par passage (20 × 5000)
    for (let i = 0; i < 10; i++) ins.run(new Date().toISOString());
    jdb.exec("COMMIT");
    expect(j.prune()).toBe(130_000);
    expect((jdb.prepare("SELECT count(*) n FROM requests").get() as { n: number }).n).toBe(10);
    j.close();
  });

  it("429 répétées d'une même adresse : une ligne, puis un décompte ; mémoire bornée en adresses", () => {
    const j = openJournal(null, { days: 90, maxRows: 100_000 });
    const r429 = (ip: string) => j.request({ method: "GET", route: "/api/tasks", status: 429, ms: 0, userId: null, ip, size: null });
    for (let i = 0; i < 50; i++) r429("10.0.0.1");
    r429("10.0.0.2");
    for (let i = 0; i < 1500; i++) r429(`10.9.${i >> 8}.${i & 255}`);
    j.request({ method: "GET", route: "/api/tasks", status: 200, ms: 0, userId: null, ip: "10.0.0.1", size: null });
    j.flush(true); // fin de fenêtre
    const jdb = j.read();
    expect((jdb.prepare("SELECT count(*) n FROM requests WHERE status = 429 AND ip = '10.0.0.1'").get() as { n: number }).n).toBe(1);
    expect((jdb.prepare("SELECT count(*) n FROM requests WHERE status = 429").get() as { n: number }).n).toBe(1000); // RATE_MAX_IPS
    expect((jdb.prepare("SELECT count(*) n FROM requests WHERE status = 200").get() as { n: number }).n).toBe(1);
    const sums = jdb.prepare("SELECT ip, detail FROM events WHERE action = 'journal.429_regroupees' ORDER BY id").all();
    expect(sums).toEqual([
      { ip: "10.0.0.1", detail: "49 autre(s) réponse(s) 429 de cette adresse non journalisée(s) une à une" },
      { ip: null, detail: "502 réponse(s) 429 d'autres adresses non journalisée(s) une à une" },
    ]);
    // Nouvelle fenêtre : la première 429 d'une adresse est de nouveau journalisée.
    r429("10.0.0.1");
    j.flush();
    expect((jdb.prepare("SELECT count(*) n FROM requests WHERE status = 429 AND ip = '10.0.0.1'").get() as { n: number }).n).toBe(2);
    j.close();
  });
});

describe("B9 : onglets ouverts pendant la mise à jour (ancienne forme d'attribution)", () => {
  async function team() {
    const ctx = await makeApp();
    const { app, db } = ctx;
    const admin = await setupAdmin(app);
    const s: Record<string, Session> = {};
    for (const n of ["resp", "julie", "paul", "marc"]) s[n] = await createUser(app, db, n);
    const t = (await call(app, admin, "POST", "/api/admin/teams", { name: "Compta" })).json() as { id: number };
    await call(app, admin, "PUT", `/api/teams/${t.id}/members/${idOf(db, "resp")}`, { role: "responsable", perms: 63 });
    for (const n of ["julie", "paul", "marc"]) await call(app, admin, "PUT", `/api/teams/${t.id}/members/${idOf(db, n)}`, { role: "membre", perms: 3 });
    return { ...ctx, s, teamId: t.id };
  }

  it("assigneeId sur une tâche attribuée à plusieurs personnes : 409 « rechargez la page », liste intacte", async () => {
    const { app, db, s, teamId } = await team();
    const [je, pl] = [idOf(db, "julie"), idOf(db, "paul")];
    const multi = (await call(app, s.resp!, "POST", "/api/tasks", { title: "Bilan", teamId, assigneeIds: [je, pl] })).json() as { id: number };
    for (const assigneeId of [je, pl, null]) {
      const r = await call(app, s.resp!, "PATCH", `/api/tasks/${multi.id}`, { title: "Bilan modifié", assigneeId });
      expect(r.statusCode).toBe(409);
      expect(r.json().error).toContain("rechargez la page");
    }
    expect(db.prepare("SELECT user_id FROM task_assignees WHERE task_id=? ORDER BY user_id").all(multi.id)).toEqual([{ user_id: je }, { user_id: pl }]);
    expect(db.prepare("SELECT title FROM tasks WHERE id=?").get(multi.id)).toEqual({ title: "Bilan" });
    // Une seule personne attribuée : l'ancienne forme reste acceptée.
    const one = (await call(app, s.resp!, "POST", "/api/tasks", { title: "Seule", teamId, assigneeId: je })).json() as { id: number };
    expect((await call(app, s.resp!, "PATCH", `/api/tasks/${one.id}`, { assigneeId: pl })).json().assignees.map((a: { assigneeId: number }) => a.assigneeId)).toEqual([pl]);
  });

  it("Task.assignment n'a jamais d'état null (l'ancien onglet le suppose connu) ; assignees garde la règle de visibilité", async () => {
    const { app, db, s, teamId } = await team();
    const [je, pl] = [idOf(db, "julie"), idOf(db, "paul")];
    const t = (await call(app, s.resp!, "POST", "/api/tasks", { title: "Bilan", teamId, assigneeIds: [je, pl] })).json() as { id: number };
    const view = async (who: string) => ((await call(app, s[who]!, "GET", `/api/tasks?team=${teamId}`)).json() as { id: number; assignment: { assigneeId: number; state: string | null } | null; assignees: { state: string | null }[] }[]).find((x) => x.id === t.id)!;
    // marc : membre avec « voir », ni partie ni « Modifier » : il voit les noms, pas les réponses ; pas d'attribution « compatible ».
    const marc = await view("marc");
    expect(marc.assignees.map((a) => a.state)).toEqual([null, null]);
    expect(marc.assignment).toBeNull();
    expect((await view("julie")).assignment).toMatchObject({ assigneeId: je, state: "proposee" });
    expect((await view("resp")).assignment).toMatchObject({ assigneeId: je, state: "proposee" });
    for (const who of ["resp", "julie", "paul", "marc"]) {
      const a = (await view(who)).assignment;
      expect(a === null || a.state !== null, who).toBe(true);
    }
  });
});

describe("B10 : retrait d'un membre d'équipe", () => {
  it("ses notifications non lues sur les tâches de l'équipe disparaissent, ses attributions aussi, et il est prévenu (signal « tasks »)", async () => {
    const { app, db } = await makeApp();
    const admin = await setupAdmin(app);
    const resp = await createUser(app, db, "resp");
    const julie = await createUser(app, db, "julie");
    const [rs, je] = [idOf(db, "resp"), idOf(db, "julie")];
    const t = (await call(app, admin, "POST", "/api/admin/teams", { name: "Compta" })).json() as { id: number };
    await call(app, admin, "PUT", `/api/teams/${t.id}/members/${rs}`, { role: "responsable", perms: 63 });
    await call(app, admin, "PUT", `/api/teams/${t.id}/members/${je}`, { role: "membre", perms: 3 });
    const task = (await call(app, resp, "POST", "/api/tasks", { title: "Bilan", teamId: t.id, assigneeIds: [je] })).json() as { id: number };
    // Sa propre tâche dans l'équipe : depuis S-29, il ne la voit plus après son retrait ; la notification part aussi.
    const own = (await call(app, julie, "POST", "/api/tasks", { title: "La mienne", teamId: t.id })).json() as { id: number };
    db.prepare("INSERT INTO notifications(user_id,kind,actor_id,task_id,created_at) VALUES(?,'acceptee',?,?,?)").run(je, rs, own.id, new Date().toISOString());
    const unread = () => db.prepare("SELECT task_id FROM notifications WHERE user_id=? AND read_at IS NULL ORDER BY task_id").all(je);
    expect(unread()).toEqual([{ task_id: task.id }, { task_id: own.id }]);
    const spy = vi.spyOn(app.events, "publish");
    expect((await call(app, admin, "DELETE", `/api/teams/${t.id}/members/${je}`)).statusCode).toBe(200);
    expect(unread()).toEqual([]);
    expect(db.prepare("SELECT count(*) n FROM task_assignees WHERE user_id=?").get(je)).toEqual({ n: 0 });
    const signals = spy.mock.calls.filter(([users]) => [...users].includes(je)).map(([, e]) => e.type);
    expect(signals).toEqual(expect.arrayContaining(["tasks", "notifications"]));
  });

  it("perte du droit « voir » : même traitement", async () => {
    const { app, db } = await makeApp();
    const admin = await setupAdmin(app);
    const resp = await createUser(app, db, "resp");
    await createUser(app, db, "julie");
    const [rs, je] = [idOf(db, "resp"), idOf(db, "julie")];
    const t = (await call(app, admin, "POST", "/api/admin/teams", { name: "Compta" })).json() as { id: number };
    await call(app, admin, "PUT", `/api/teams/${t.id}/members/${rs}`, { role: "responsable", perms: 63 });
    await call(app, admin, "PUT", `/api/teams/${t.id}/members/${je}`, { role: "membre", perms: 3 });
    await call(app, resp, "POST", "/api/tasks", { title: "Bilan", teamId: t.id, assigneeIds: [je] });
    expect(db.prepare("SELECT count(*) n FROM notifications WHERE user_id=? AND read_at IS NULL").get(je)).toEqual({ n: 1 });
    await call(app, admin, "PUT", `/api/teams/${t.id}/members/${je}`, { role: "membre", perms: 0 });
    // Reste seulement la notification « vos droits ont changé » (sans tâche).
    expect(db.prepare("SELECT count(*) n FROM notifications WHERE user_id=? AND read_at IS NULL AND task_id IS NOT NULL").get(je)).toEqual({ n: 0 });
    expect(db.prepare("SELECT kind FROM notifications WHERE user_id=? AND read_at IS NULL").all(je)).toEqual([{ kind: "droits" }]);
    expect(db.prepare("SELECT count(*) n FROM task_assignees WHERE user_id=?").get(je)).toEqual({ n: 0 });
  });

  it("suppression de l'équipe : notifications non lues des membres sur les tâches qu'ils ne voient plus supprimées, signaux envoyés", async () => {
    const { app, db } = await makeApp();
    const admin = await setupAdmin(app);
    const resp = await createUser(app, db, "resp");
    await createUser(app, db, "julie");
    const [rs, je] = [idOf(db, "resp"), idOf(db, "julie")];
    const t = (await call(app, admin, "POST", "/api/admin/teams", { name: "Compta" })).json() as { id: number };
    await call(app, admin, "PUT", `/api/teams/${t.id}/members/${rs}`, { role: "responsable", perms: 63 });
    await call(app, admin, "PUT", `/api/teams/${t.id}/members/${je}`, { role: "membre", perms: 3 });
    const task = (await call(app, resp, "POST", "/api/tasks", { title: "Bilan", teamId: t.id, assigneeIds: [je] })).json() as { id: number };
    // Notification de resp sur SA tâche : il la garde (la tâche lui revient).
    db.prepare("INSERT INTO notifications(user_id,kind,actor_id,task_id,created_at) VALUES(?,'acceptee',?,?,?)").run(rs, je, task.id, new Date().toISOString());
    const spy = vi.spyOn(app.events, "publish");
    expect((await call(app, admin, "DELETE", `/api/admin/teams/${t.id}`)).statusCode).toBe(204);
    expect(db.prepare("SELECT user_id FROM notifications WHERE read_at IS NULL AND task_id=?").all(task.id)).toEqual([{ user_id: rs }]);
    const signals = spy.mock.calls.filter(([users]) => [...users].includes(je)).map(([, e]) => e.type);
    expect(signals).toEqual(expect.arrayContaining(["tasks", "notifications"]));
  });
});

describe("P3 : balayages d'attribution limités au compte concerné", () => {
  it("compte désactivé : ses attributions tombent, celles des autres équipes et personnes ne sont pas relues ni touchées", async () => {
    const { app, db } = await makeApp();
    const admin = await setupAdmin(app);
    const resp = await createUser(app, db, "resp");
    for (const n of ["julie", "paul"]) await createUser(app, db, n);
    const [rs, je, pl] = [idOf(db, "resp"), idOf(db, "julie"), idOf(db, "paul")];
    const t = (await call(app, admin, "POST", "/api/admin/teams", { name: "Compta" })).json() as { id: number };
    await call(app, admin, "PUT", `/api/teams/${t.id}/members/${rs}`, { role: "responsable", perms: 63 });
    for (const id of [je, pl]) await call(app, admin, "PUT", `/api/teams/${t.id}/members/${id}`, { role: "membre", perms: 3 });
    const a = (await call(app, resp, "POST", "/api/tasks", { title: "A", teamId: t.id, assigneeIds: [je, pl] })).json() as { id: number };
    const b = (await call(app, resp, "POST", "/api/tasks", { title: "B", teamId: t.id, assigneeIds: [pl] })).json() as { id: number };
    const statements: string[] = [];
    const prep = db.prepare.bind(db);
    const spy = vi.spyOn(db, "prepare").mockImplementation((sql: string) => (statements.push(sql), prep(sql)));
    await call(app, admin, "POST", `/api/admin/users/${je}/desactiver`);
    spy.mockRestore();
    expect(db.prepare("SELECT task_id, user_id FROM task_assignees ORDER BY task_id, user_id").all()).toEqual([{ task_id: a.id, user_id: pl }, { task_id: b.id, user_id: pl }]);
    // Aucun balayage global : chaque instruction du balayage est limitée à une liste de tâches.
    const sweeps = statements.filter((s) => s.includes("task_assignees") && /^\s*(DELETE|UPDATE)/.test(s));
    expect(sweeps.length).toBeGreaterThan(0);
    for (const s of sweeps) expect(s).toContain("json_each");
  });
});

describe("B1, B2 : déploiement", () => {
  const deploy = (f: string) => readFileSync(new URL(`../../../deploy/${f}`, import.meta.url), "utf8");

  it("Caddy : délai de grâce de 10 s au rechargement (les flux temps réel ne retiennent pas l'ancienne configuration)", () => {
    const caddy = deploy("Caddyfile");
    // Option GLOBALE (apps.http.grace_period) : au premier niveau du bloc global (une tabulation), pas dans « servers ».
    const global = caddy.slice(caddy.indexOf("\n{\n"), caddy.indexOf("\n}\n"));
    expect(global).toMatch(/^\tgrace_period 10s$/m);
    expect(/\n\tservers \{([^}]*)\}/.exec(caddy)?.[1] ?? "").not.toContain("grace_period");
    expect(deploy("Caddyfile")).not.toContain("un rechargement de Caddy la coupe");
  });

  it("EVENTS_MAX_TOTAL plafonné à 6000, sous LimitNOFILE (vaeom.service) avec une marge d'au moins 2000 descripteurs", () => {
    const nofile = Number(/^LimitNOFILE=(\d+)$/m.exec(deploy("systemd/vaeom.service"))?.[1]);
    const base = { PUBLIC_ORIGIN: "https://vaeom.test", UPDATER_TOKEN: "u".repeat(40) };
    expect(loadConfig({ ...base, EVENTS_MAX_TOTAL: "6000" }).EVENTS_MAX_TOTAL).toBe(6000);
    expect(() => loadConfig({ ...base, EVENTS_MAX_TOTAL: "6001" })).toThrow("EVENTS_MAX_TOTAL");
    expect(nofile - 6000).toBeGreaterThanOrEqual(2000);
    expect(loadConfig(base).JOURNAL_MAX_MB).toBe(512);
  });
});
