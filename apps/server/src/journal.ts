import { chmodSync, existsSync, renameSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { FastifyInstance } from "fastify";
import { JOURNAL_METHODS, type JournalEvent, type JournalPage, type JournalRequest } from "@vaeom/shared";
import { z } from "zod";
import type { Db } from "./db.js";
import { HttpError, parse } from "./http.js";
import { displayName } from "./users.js";

/*
 * Journal complet (requêtes HTTP et événements de connexion) dans une base SQLite SÉPARÉE (DATA_DIR/journal.db) :
 * la base métier n'en porte ni la charge ni le volume, et une restauration de la base métier ne touche pas au journal.
 * Écritures groupées : chaque entrée entre dans une file en mémoire, vidée par lots (toutes les secondes ou dès
 * BATCH entrées) dans une transaction, hors du traitement de la requête. File bornée : au-delà, les entrées sont
 * perdues, comptées, et la perte est elle-même journalisée (événement « journal.pertes »).
 * Jamais de mot de passe, jeton, cookie, corps de requête ni query string : seulement la route paramétrée.
 */

export const QUEUE_MAX = 10_000;
const BATCH = 500;
const FLUSH_MS = 1000;
const PRUNE_MS = 10 * 60e3;
const PRUNE_BATCH = 5000;
const PRUNE_ROUNDS = 20;

// Schéma versionné à part (PRAGMA user_version), append-only comme celui de la base métier.
const SCHEMA: string[] = [
  `CREATE TABLE requests(
     id INTEGER PRIMARY KEY,
     at TEXT NOT NULL,              -- instant ISO UTC de la réponse
     method TEXT NOT NULL,
     route TEXT NOT NULL,           -- motif de route (/api/tasks/:id), jamais l'URL brute
     status INTEGER NOT NULL,
     ms INTEGER NOT NULL,
     user_id INTEGER,               -- NULL : anonyme
     ip TEXT,
     size INTEGER                   -- octets de la réponse, si connus
   );
   CREATE INDEX requests_at ON requests(at);
   CREATE INDEX requests_user ON requests(user_id, at);
   CREATE INDEX requests_status ON requests(status, at);
   CREATE TABLE events(
     id INTEGER PRIMARY KEY,
     at TEXT NOT NULL,
     action TEXT NOT NULL,          -- même code que le journal d'audit (auth.connexion, auth.echec…)
     user_id INTEGER,
     actor TEXT,                    -- identifiant (tenté, pour un échec), tronqué
     ip TEXT,
     detail TEXT NOT NULL DEFAULT ''
   );
   CREATE INDEX events_at ON events(at);
   CREATE INDEX events_user ON events(user_id, at);`,
];
export const JOURNAL_SCHEMA = SCHEMA.length;

type ReqEntry = { k: "r"; at: string; method: string; route: string; status: number; ms: number; userId: number | null; ip: string | null; size: number | null };
type EvtEntry = { k: "e"; at: string; action: string; userId: number | null; actor: string | null; ip: string | null; detail: string };

function openFile(file: string): DatabaseSync {
  const db = new DatabaseSync(file);
  try {
    db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=2000;");
    const v = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
    if (v > SCHEMA.length) throw new Error(`journal au schéma ${v}, application au schéma ${SCHEMA.length}`);
    for (let i = v; i < SCHEMA.length; i++) {
      db.exec("BEGIN IMMEDIATE");
      try {
        db.exec(SCHEMA[i]!);
        db.exec(`PRAGMA user_version=${i + 1}`);
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    }
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}

export class Journal {
  private queue: (ReqEntry | EvtEntry)[] = [];
  private dropped = 0;
  private scheduled = false;
  private timers: NodeJS.Timeout[] = [];

  constructor(private db: DatabaseSync | null, private opts: { days: number; maxRows: number; queueMax?: number }) {
    if (!db) return;
    this.timers.push(setInterval(() => this.flush(), FLUSH_MS).unref());
    this.timers.push(setInterval(() => this.prune(), PRUNE_MS).unref());
    this.timers.push(setTimeout(() => this.prune(), 30e3).unref());
  }

  get enabled() {
    return this.db !== null;
  }
  get pending() {
    return this.queue.length;
  }
  get lost() {
    return this.dropped;
  }

  private push(e: ReqEntry | EvtEntry) {
    if (!this.db) return;
    if (this.queue.length >= (this.opts.queueMax ?? QUEUE_MAX)) {
      this.dropped++;
      return;
    }
    this.queue.push(e);
    if (this.queue.length >= BATCH && !this.scheduled) {
      this.scheduled = true;
      setImmediate(() => this.flush());
    }
  }

  request(r: Omit<ReqEntry, "k" | "at">) {
    this.push({ k: "r", at: new Date().toISOString(), ...r });
  }

  event(e: Omit<EvtEntry, "k" | "at">) {
    this.push({ k: "e", at: new Date().toISOString(), ...e });
  }

  /** Vide la file par transactions de BATCH entrées. Synchrone : appelé par minuterie, jamais dans une requête. */
  flush() {
    this.scheduled = false;
    const db = this.db;
    if (!db) return;
    if (this.dropped > 0) {
      const n = this.dropped;
      this.dropped = 0;
      this.queue.push({ k: "e", at: new Date().toISOString(), action: "journal.pertes", userId: null, actor: null, ip: null, detail: `${n} entrée(s) non journalisée(s) : file pleine` });
    }
    if (!this.queue.length) return;
    const all = this.queue;
    this.queue = [];
    const insR = db.prepare("INSERT INTO requests(at,method,route,status,ms,user_id,ip,size) VALUES(?,?,?,?,?,?,?,?)");
    const insE = db.prepare("INSERT INTO events(at,action,user_id,actor,ip,detail) VALUES(?,?,?,?,?,?)");
    for (let i = 0; i < all.length; i += BATCH) {
      const chunk = all.slice(i, i + BATCH);
      try {
        db.exec("BEGIN IMMEDIATE");
        for (const e of chunk) {
          if (e.k === "r") insR.run(e.at, e.method, e.route, e.status, e.ms, e.userId, e.ip, e.size);
          else insE.run(e.at, e.action, e.userId, e.actor, e.ip, e.detail);
        }
        db.exec("COMMIT");
      } catch (err) {
        try {
          db.exec("ROLLBACK");
        } catch {
          // transaction déjà annulée
        }
        this.dropped += chunk.length;
        console.error(JSON.stringify({ msg: "journal : écriture impossible", err: err instanceof Error ? err.message : String(err) }));
      }
    }
  }

  /** Rétention : plus vieux que `days` OU au-delà de `maxRows` lignes par table. Par lots bornés (PRUNE_BATCH × PRUNE_ROUNDS). */
  prune() {
    const db = this.db;
    if (!db) return 0;
    const cutoff = new Date(Date.now() - this.opts.days * 864e5).toISOString();
    let total = 0;
    for (const t of ["requests", "events"] as const) {
      const max = (db.prepare(`SELECT max(id) m FROM ${t}`).get() as { m: number | null }).m ?? 0;
      const capId = max - this.opts.maxRows; // les identifiants croissent : au plus maxRows lignes au-dessus de capId
      const del = db.prepare(`DELETE FROM ${t} WHERE id IN (SELECT id FROM ${t} ORDER BY id LIMIT ${PRUNE_BATCH}) AND (id <= ? OR at < ?)`);
      for (let i = 0; i < PRUNE_ROUNDS; i++) {
        const n = Number(del.run(capId, cutoff).changes);
        total += n;
        if (n < PRUNE_BATCH) break; // les lignes les plus anciennes sont en tête : la suite est à garder
      }
    }
    return total;
  }

  read(): DatabaseSync {
    if (!this.db) throw new HttpError(503, "Journal indisponible");
    return this.db;
  }

  close() {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    this.flush();
    this.db?.close();
    this.db = null;
  }
}

/**
 * Ouvre (ou crée) le journal. Le journal n'empêche jamais le démarrage : un fichier illisible ou d'un schéma plus récent
 * est mis de côté (renommé, jamais supprimé) et un journal neuf est créé ; en dernier recours, journalisation désactivée.
 */
export function openJournal(file: string | null, opts: { days: number; maxRows: number; queueMax?: number }): Journal {
  if (file === null) return new Journal(openFile(":memory:"), opts);
  try {
    const db = openFile(file);
    try {
      chmodSync(file, 0o640);
    } catch {
      // système sans droits POSIX (développement sous Windows)
    }
    return new Journal(db, opts);
  } catch (e) {
    const aside = `${file}.${Date.now()}.ecarte`;
    console.error(JSON.stringify({ msg: "journal illisible ou plus récent : mis de côté", file: aside, err: e instanceof Error ? e.message : String(e) }));
    try {
      for (const suffix of ["", "-wal", "-shm"]) if (existsSync(file + suffix)) renameSync(file + suffix, aside + suffix);
      return new Journal(openFile(file), opts);
    } catch (e2) {
      console.error(JSON.stringify({ msg: "journal désactivé", err: e2 instanceof Error ? e2.message : String(e2) }));
      return new Journal(null, opts);
    }
  }
}

// Le journal d'une instance, retrouvé à partir de sa base métier (audit() n'a que la base sous la main).
const registry = new WeakMap<Db, Journal>();
export const attachJournal = (db: Db, j: Journal) => registry.set(db, j);
export const journalOf = (db: Db) => registry.get(db);

// ── Lecture (administration) ────────────────────────────────────────
const iso = z.iso.datetime({ offset: true }).transform((s) => new Date(s).toISOString());
const Common = {
  du: iso.optional(),
  au: iso.optional(),
  utilisateur: z.string().trim().min(1).max(64).optional(), // identifiant de connexion, ou « anonyme »
  ip: z.string().trim().max(64).regex(/^[0-9A-Fa-f:.]+$/).optional(),
  avant: z.coerce.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional(),
  limite: z.coerce.number().int().min(1).max(200).default(100),
};
export const RequestFilters = z.object({
  ...Common,
  methode: z.enum(JOURNAL_METHODS).optional(),
  statut: z.string().regex(/^(?:[1-5]xx|[1-5]\d\d)$/).optional(), // 404 ou classe 4xx
  route: z.string().trim().min(1).max(200).regex(/^\/[\w\-/:.*]*$/).optional(), // début du motif de route
}).strict();
export const EventFilters = z.object({
  ...Common,
  action: z.string().trim().min(1).max(64).regex(/^[a-z_.]+$/).optional(), // début du code (auth. = toutes les connexions)
}).strict();

const likePrefix = (s: string) => `${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** Filtres communs → SQL paramétré. `user` : null = aucun filtre ; 0 = anonyme ; -1 = identifiant inconnu (aucun résultat). */
function where(f: { du?: string; au?: string; ip?: string }, user: number | null, table: string) {
  const cond: string[] = [];
  const args: (string | number)[] = [];
  if (f.du) { cond.push("at >= ?"); args.push(f.du); }
  if (f.au) { cond.push("at <= ?"); args.push(f.au); }
  if (f.ip) { cond.push("ip = ?"); args.push(f.ip); }
  if (user === 0) cond.push("user_id IS NULL");
  else if (user !== null) { cond.push("user_id = ?"); args.push(user); }
  return { cond, args, table };
}

/** Page suivante : (at, id) strictement avant ceux de la ligne curseur ; ordre (at, id) décroissant servi par les index. */
function page<T extends { id: number }>(jdb: DatabaseSync, w: { cond: string[]; args: (string | number)[]; table: string }, cols: string, avant: number | undefined, limite: number): { rows: T[]; next: number | null } {
  if (avant !== undefined) {
    const c = jdb.prepare(`SELECT at FROM ${w.table} WHERE id = ?`).get(avant) as { at: string } | undefined;
    if (!c) return { rows: [], next: null }; // ligne curseur purgée entre-temps
    w.cond.push("(at, id) < (?, ?)");
    w.args.push(c.at, avant);
  }
  const sql = `SELECT ${cols} FROM ${w.table} ${w.cond.length ? `WHERE ${w.cond.join(" AND ")}` : ""} ORDER BY at DESC, id DESC LIMIT ?`;
  const rows = jdb.prepare(sql).all(...w.args, limite + 1) as T[];
  const more = rows.length > limite;
  if (more) rows.pop();
  return { rows, next: more ? rows.at(-1)!.id : null };
}

/** Requêtes filtrées, une page. Conçu pour être réutilisé tel quel par un export CSV (parcours page à page). */
export function queryRequests(jdb: DatabaseSync, f: z.infer<typeof RequestFilters>, user: number | null) {
  const w = where(f, user, "requests");
  if (f.methode) { w.cond.push("method = ?"); w.args.push(f.methode); }
  if (f.statut) {
    const lo = f.statut.endsWith("xx") ? Number(f.statut[0]) * 100 : Number(f.statut);
    w.cond.push("status BETWEEN ? AND ?");
    w.args.push(lo, f.statut.endsWith("xx") ? lo + 99 : lo);
  }
  if (f.route) { w.cond.push("route LIKE ? ESCAPE '\\'"); w.args.push(likePrefix(f.route)); }
  return page<{ id: number; at: string; method: string; route: string; status: number; ms: number; user_id: number | null; ip: string | null; size: number | null }>(
    jdb, w, "id, at, method, route, status, ms, user_id, ip, size", f.avant, f.limite,
  );
}

export function queryEvents(jdb: DatabaseSync, f: z.infer<typeof EventFilters>, user: number | null, username: string | null) {
  const w = where(f, null, "events");
  // Un événement de connexion porte l'identifiant (actor) même quand la session n'existe pas encore.
  if (user === 0) w.cond.push("user_id IS NULL");
  else if (user !== null) { w.cond.push("(user_id = ? OR actor = ? COLLATE NOCASE)"); w.args.push(user, username ?? ""); }
  if (f.action) { w.cond.push("action LIKE ? ESCAPE '\\'"); w.args.push(likePrefix(f.action)); }
  return page<{ id: number; at: string; action: string; user_id: number | null; actor: string | null; ip: string | null; detail: string }>(
    jdb, w, "id, at, action, user_id, actor, ip, detail", f.avant, f.limite,
  );
}

/** Noms lisibles des comptes d'une page, en une requête sur la base métier (pas de N+1). */
function names(db: Db, ids: (number | null)[]) {
  const uniq = [...new Set(ids.filter((x): x is number => x !== null))];
  const m = new Map<number, string>();
  if (!uniq.length) return m;
  const rows = db.prepare("SELECT id, username, first_name, last_name FROM users WHERE id IN (SELECT value FROM json_each(?))").all(JSON.stringify(uniq)) as { id: number; username: string; first_name: string; last_name: string }[];
  for (const r of rows) m.set(r.id, displayName(r));
  return m;
}

/** Noms lisibles par identifiant de connexion (colonne NOCASE indexée : insensible à la casse), en une requête. */
function namesByLogin(db: Db, logins: string[]) {
  const uniq = [...new Set(logins.map((l) => l.toLowerCase()))];
  const m = new Map<string, string>();
  if (!uniq.length) return m;
  const rows = db.prepare("SELECT username, first_name, last_name FROM users WHERE username IN (SELECT value FROM json_each(?))").all(JSON.stringify(uniq)) as { username: string; first_name: string; last_name: string }[];
  for (const r of rows) m.set(r.username.toLowerCase(), displayName(r));
  return m;
}

export async function journalRoutes(app: FastifyInstance, db: Db, journal: Journal) {
  /** Filtre « utilisateur » : identifiant de connexion résolu par le serveur ; « anonyme » = sans session. */
  const resolveUser = (u: string | undefined): { id: number | null; username: string | null } => {
    if (u === undefined) return { id: null, username: null };
    if (u.toLowerCase() === "anonyme") return { id: 0, username: null };
    const r = db.prepare("SELECT id, username FROM users WHERE username = ? COLLATE NOCASE").get(u) as { id: number; username: string } | undefined;
    return r ? { id: r.id, username: r.username } : { id: -1, username: u };
  };

  // Même règle que la page Journal (audit) : administrateur ou sous-administrateur.
  app.get("/api/admin/journal/requetes", { config: { role: "gestion" } }, async (req): Promise<JournalPage<JournalRequest>> => {
    const f = parse(RequestFilters, req.query);
    if (f.du && f.au && f.du > f.au) throw new HttpError(400, "Période invalide : le début est après la fin");
    journal.flush(); // lecture à jour : la file en mémoire est vidée d'abord
    const u = resolveUser(f.utilisateur);
    const { rows, next } = queryRequests(journal.read(), f, u.id);
    const n = names(db, rows.map((r) => r.user_id));
    return {
      next,
      items: rows.map((r) => ({ id: r.id, at: r.at, method: r.method, route: r.route, status: r.status, ms: r.ms, userId: r.user_id, user: r.user_id === null ? null : (n.get(r.user_id) ?? `compte supprimé (n° ${r.user_id})`), ip: r.ip, size: r.size })),
    };
  });

  app.get("/api/admin/journal/evenements", { config: { role: "gestion" } }, async (req): Promise<JournalPage<JournalEvent>> => {
    const f = parse(EventFilters, req.query);
    if (f.du && f.au && f.du > f.au) throw new HttpError(400, "Période invalide : le début est après la fin");
    journal.flush();
    const u = resolveUser(f.utilisateur);
    const { rows, next } = queryEvents(journal.read(), f, u.id, u.username);
    // Nom lisible (displayName : « Administrateur » pour l'admin local) : par le compte, sinon par l'identifiant (connexion
    // échouée d'un compte existant), comme la page Journal ; deux requêtes pour toute la page.
    const n = names(db, rows.map((r) => r.user_id));
    const byLogin = namesByLogin(db, rows.filter((r) => r.user_id === null && r.actor).map((r) => r.actor!));
    return {
      next,
      items: rows.map((r) => ({
        id: r.id, at: r.at, action: r.action, userId: r.user_id, actor: r.actor,
        actorName: r.user_id !== null ? (n.get(r.user_id) ?? null) : r.actor ? (byLogin.get(r.actor.toLowerCase()) ?? null) : null,
        ip: r.ip, detail: r.detail,
      })),
    };
  });
}

/**
 * Journalise CHAQUE requête (route paramétrée, statut, durée, compte, IP, taille), à la fermeture de la réponse :
 * « close » survient aussi quand le client coupe (flux temps réel, téléchargement interrompu), contrairement à onResponse.
 */
export function journalHook(app: FastifyInstance, journal: Journal) {
  app.addHook("onRequest", async (req, reply) => {
    reply.raw.once("close", () => {
      const len = Number(reply.getHeader("content-length"));
      journal.request({
        method: req.method.slice(0, 10),
        route: (req.routeOptions.url ?? "(introuvable)").slice(0, 200),
        status: reply.statusCode,
        ms: Math.max(0, Math.round(reply.elapsedTime)),
        userId: req.user?.id ?? null,
        ip: req.ip ? req.ip.slice(0, 64) : null,
        size: Number.isFinite(len) && len >= 0 ? len : null,
      });
    });
  });
}
