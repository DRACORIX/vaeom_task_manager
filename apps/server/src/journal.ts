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
 * Le journal ne remplit jamais le disque : taille plafonnée par SQLite (PRAGMA max_page_count, JOURNAL_MAX_MB), purge
 * complète par plages d'identifiants (rétention, plafond de lignes, et les plus anciennes au-delà de 90 % de la taille),
 * et les réponses 429 répétées d'une même adresse sont regroupées (une ligne, puis un décompte par minute), comme les
 * rejets anonymes 401, 403 et 404 (en plus, nombre d'adresses plafonné par minute).
 */

const QUEUE_MAX = 10_000;
const BATCH = 500;
const FLUSH_MS = 1000;
const PRUNE_MS = 10 * 60e3;
const PRUNE_CHUNK = 5000; // lignes par instruction DELETE (plage d'identifiants) ; la purge va jusqu'au bout, en rendant la main entre deux plages
const FULL_RATIO = 0.9; // au-delà de 90 % de la taille maximale : les plus anciennes lignes partent
const FULL_DROP = 0.2; // … à raison de 20 % de chaque table
const WAL_LIMIT = 64 * 1024 * 1024; // fichier -wal ramené à 64 Mio après chaque point de contrôle
const RATE_WINDOW_MS = 60_000; // 429 : une ligne par adresse et par minute, les suivantes comptées
const RATE_MAX_IPS = 1000; // adresses suivies par fenêtre ; au-delà, un seul compteur global
// Rejets ANONYMES (401, 403, 404 sans session) : une ligne par adresse et par statut dans la fenêtre, et ANON_MAX_IPS
// adresses au plus ; le reste est compté puis résumé. Une inondation (balayage d'URL, robots) ne remplit plus le journal
// et ne chasse plus les traces anciennes par la purge (plafond de lignes) : au plus ~2 × ANON_MAX_IPS lignes par minute.
const ANON_GROUPED = new Set([401, 403, 404]);
const ANON_MAX_IPS = 30;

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
  // v0.16.0 (revue) : filtres de l'administration servis par index (personne par identifiant tenté, IP, début de route).
  `CREATE INDEX events_actor ON events(actor COLLATE NOCASE, at);
   CREATE INDEX events_ip ON events(ip, at);
   CREATE INDEX requests_ip ON requests(ip, at);
   CREATE INDEX requests_route ON requests(route, at);`,
  // v0.17.0 : filtre « type d'événement » (début du code) servi par index, pour l'affichage comme pour l'export CSV.
  `CREATE INDEX events_action ON events(action, at);`,
];
export const JOURNAL_SCHEMA = SCHEMA.length;

type ReqEntry = { k: "r"; at: string; method: string; route: string; status: number; ms: number; userId: number | null; ip: string | null; size: number | null };
type EvtEntry = { k: "e"; at: string; action: string; userId: number | null; actor: string | null; ip: string | null; detail: string };
type JournalOptions = { days: number; maxRows: number; maxBytes?: number; queueMax?: number };
const JOURNAL_MAX_BYTES = 512 * 1024 * 1024;

function openFile(file: string, maxBytes: number): DatabaseSync {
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
    // Taille plafonnée : au-delà, SQLite refuse d'écrire (SQLITE_FULL) au lieu de remplir le disque ; le journal purge alors.
    // Appliquée APRÈS les migrations du schéma : un journal ancien proche du plafond n'échoue pas en créant ses index (il
    // le dépasse un moment : SQLite garde alors sa taille actuelle comme plafond, et la purge le ramène sous le seuil).
    const pageSize = (db.prepare("PRAGMA page_size").get() as { page_size: number }).page_size;
    db.exec(`PRAGMA max_page_count=${Math.max(64, Math.floor(maxBytes / pageSize))}; PRAGMA journal_size_limit=${WAL_LIMIT};`);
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
  private pruning = false;
  private timers: NodeJS.Timeout[] = [];
  // 429 regroupées : adresse → réponses 429 non journalisées depuis le début de la fenêtre (la première l'est).
  private limited = new Map<string, number>();
  private limitedOther = 0;
  private limitedSince = Date.now();
  // Rejets anonymes regroupés : « statut|adresse » → réponses non journalisées ; au-delà d'ANON_MAX_IPS, par statut.
  private rejected = new Map<string, number>();
  private rejectedOther = new Map<number, number>();

  constructor(private db: DatabaseSync | null, private opts: JournalOptions) {
    if (!db) return;
    this.timers.push(setInterval(() => this.flush(), FLUSH_MS).unref());
    this.timers.push(setInterval(() => this.pruneInBackground(), PRUNE_MS).unref());
    this.timers.push(setTimeout(() => this.pruneInBackground(), 30e3).unref());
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

  /**
   * Une requête. Réponse 429 (limite de débit) : seule la première d'une adresse dans la fenêtre RATE_WINDOW_MS est
   * journalisée, les suivantes sont comptées puis résumées en une ligne « journal.429_regroupees » par adresse. Mémoire
   * bornée : RATE_MAX_IPS adresses suivies, les autres dans un compteur unique.
   */
  request(r: Omit<ReqEntry, "k" | "at">) {
    if (r.userId === null && ANON_GROUPED.has(r.status) && this.db) {
      const key = `${r.status}|${r.ip ?? ""}`;
      const n = this.rejected.get(key);
      if (n !== undefined) return void this.rejected.set(key, n + 1);
      if (this.rejected.size >= ANON_MAX_IPS) return void this.rejectedOther.set(r.status, (this.rejectedOther.get(r.status) ?? 0) + 1);
      this.rejected.set(key, 0);
    }
    if (r.status === 429 && this.db) {
      const key = r.ip ?? "";
      const n = this.limited.get(key);
      if (n !== undefined) return void this.limited.set(key, n + 1);
      if (this.limited.size >= RATE_MAX_IPS) return void this.limitedOther++;
      this.limited.set(key, 0);
    }
    this.push({ k: "r", at: new Date().toISOString(), ...r });
  }

  event(e: Omit<EvtEntry, "k" | "at">) {
    this.push({ k: "e", at: new Date().toISOString(), ...e });
  }

  /** Fin de fenêtre (ou fermeture) : un résumé par adresse ayant eu des 429 non journalisées, puis remise à zéro. */
  private summarizeLimited(force: boolean) {
    if (!force && Date.now() - this.limitedSince < RATE_WINDOW_MS) return;
    const at = new Date().toISOString();
    const line = (ip: string | null, detail: string) => this.queue.push({ k: "e", at, action: "journal.429_regroupees", userId: null, actor: null, ip, detail });
    for (const [ip, n] of this.limited) if (n > 0) line(ip || null, `${n} autre(s) réponse(s) 429 de cette adresse non journalisée(s) une à une`);
    if (this.limitedOther > 0) line(null, `${this.limitedOther} réponse(s) 429 d'autres adresses non journalisée(s) une à une`);
    const reject = (ip: string | null, detail: string) => this.queue.push({ k: "e", at, action: "journal.rejets_regroupes", userId: null, actor: null, ip, detail });
    for (const [key, n] of this.rejected) {
      const cut = key.indexOf("|");
      if (n > 0) reject(key.slice(cut + 1) || null, `${n} autre(s) réponse(s) ${key.slice(0, cut)} anonyme(s) de cette adresse non journalisée(s) une à une`);
    }
    for (const [status, n] of this.rejectedOther) reject(null, `${n} réponse(s) ${status} anonyme(s) d'autres adresses non journalisée(s) une à une`);
    this.limited.clear();
    this.limitedOther = 0;
    this.rejected.clear();
    this.rejectedOther.clear();
    this.limitedSince = Date.now();
  }

  /** Vide la file par transactions de BATCH entrées. Synchrone : appelé par minuterie, jamais dans une requête. */
  flush(force = false) {
    this.scheduled = false;
    const db = this.db;
    if (!db) return;
    this.summarizeLimited(force);
    if (this.dropped > 0) {
      const n = this.dropped;
      this.dropped = 0;
      this.queue.push({ k: "e", at: new Date().toISOString(), action: "journal.pertes", userId: null, actor: null, ip: null, detail: `${n} entrée(s) non journalisée(s) : file pleine ou journal plein` });
    }
    if (!this.queue.length) return;
    const all = this.queue;
    this.queue = [];
    const insR = db.prepare("INSERT INTO requests(at,method,route,status,ms,user_id,ip,size) VALUES(?,?,?,?,?,?,?,?)");
    const insE = db.prepare("INSERT INTO events(at,action,user_id,actor,ip,detail) VALUES(?,?,?,?,?,?)");
    const write = (chunk: (ReqEntry | EvtEntry)[]) => {
      db.exec("BEGIN IMMEDIATE");
      try {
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
        throw err;
      }
    };
    for (let i = 0; i < all.length; i += BATCH) {
      const chunk = all.slice(i, i + BATCH);
      try {
        write(chunk);
      } catch (e) {
        let err = e;
        // Taille maximale atteinte : les plus anciennes lignes partent (FULL_DROP de chaque table), puis nouvel essai ;
        // au plus trois fois (alors plus de la moitié du journal a été libérée), sinon les entrées sont perdues et comptées.
        // SQLITE_FULL loin du plafond : c'est le DISQUE qui est plein ; rien n'est supprimé (vider le journal ne réglerait
        // rien et effacerait la trace), les entrées sont seulement comptées comme perdues.
        let lost = true;
        for (let attempt = 0; lost && attempt < 3 && isFull(err) && this.atCapacity(); attempt++) {
          try {
            this.prune(true);
            write(chunk);
            lost = false;
          } catch (again) {
            err = again;
          }
        }
        if (lost) {
          this.dropped += chunk.length;
          console.error(JSON.stringify({ msg: "journal : écriture impossible", err: err instanceof Error ? err.message : String(err) }));
        }
      }
    }
  }

  /**
   * Rétention, par plages d'identifiants (les identifiants croissent avec le temps) : part tout ce qui est plus vieux que
   * `days`, au-delà de `maxRows` lignes par table, et, si le fichier dépasse FULL_RATIO de sa taille maximale, les FULL_DROP
   * plus anciennes. Aucune limite de tours : chaque étape supprime au plus PRUNE_CHUNK lignes (une instruction courte) et
   * rend le nombre supprimé, pour que la purge de fond rende la main entre deux étapes.
   */
  private *pruneSteps(full = false): Generator<number> {
    const db = this.db;
    if (!db) return;
    const cutoff = new Date(Date.now() - this.opts.days * 864e5).toISOString();
    const tight = full || this.atCapacity();
    for (const t of ["requests", "events"] as const) {
      const r = db.prepare(`SELECT min(id) lo, max(id) hi FROM ${t}`).get() as { lo: number | null; hi: number | null };
      if (r.lo === null || r.hi === null) continue;
      const { lo, hi } = r;
      // Première ligne récente (index sur at, une recherche) ; toutes celles d'avant sont plus vieilles que la rétention.
      const recent = (db.prepare(`SELECT id FROM ${t} WHERE at >= ? ORDER BY at, id LIMIT 1`).get(cutoff) as { id: number } | undefined)?.id ?? hi + 1;
      let keepFrom = Math.max(recent, hi - this.opts.maxRows + 1);
      if (tight) keepFrom = Math.max(keepFrom, lo + Math.ceil((hi - lo + 1) * FULL_DROP));
      const del = db.prepare(`DELETE FROM ${t} WHERE id >= ? AND id < ?`);
      for (let a = lo; a < keepFrom; a += PRUNE_CHUNK) yield Number(del.run(a, Math.min(a + PRUNE_CHUNK, keepFrom)).changes);
    }
  }

  /** Pages utilisées (hors pages libres) à FULL_RATIO ou plus de la taille maximale : le plafond du journal est atteint. */
  private atCapacity() {
    const db = this.db;
    if (!db) return false;
    const pages = (p: string) => (db.prepare(`PRAGMA ${p}`).get() as Record<string, number>)[p]!;
    return pages("page_count") - pages("freelist_count") >= FULL_RATIO * pages("max_page_count");
  }

  /** Purge complète, d'un seul tenant (tests ; full = journal plein, les plus anciennes partent). Renvoie le nombre de lignes supprimées. */
  prune(full = false) {
    let total = 0;
    for (const n of this.pruneSteps(full)) total += n;
    return total;
  }

  /** Purge périodique : mêmes étapes, en rendant la main à la boucle d'événements entre deux plages. */
  private pruneInBackground() {
    if (this.pruning || !this.db) return;
    this.pruning = true;
    const steps = this.pruneSteps();
    const next = () => {
      try {
        if (!this.db || steps.next().done) return void (this.pruning = false);
      } catch (err) {
        this.pruning = false;
        return void console.error(JSON.stringify({ msg: "journal : purge impossible", err: err instanceof Error ? err.message : String(err) }));
      }
      setImmediate(next);
    };
    next();
  }

  read(): DatabaseSync {
    if (!this.db) throw new HttpError(503, "Journal indisponible");
    return this.db;
  }

  close() {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    this.flush(true);
    this.db?.close();
    this.db = null;
  }
}

/** SQLITE_FULL (13) : base à sa taille maximale (max_page_count) ou disque plein. */
const isFull = (e: unknown) => (e as { errcode?: number }).errcode === 13 || /full/i.test(e instanceof Error ? e.message : "");

/**
 * Ouvre (ou crée) le journal. Le journal n'empêche jamais le démarrage : un fichier illisible ou d'un schéma plus récent
 * est mis de côté (renommé, jamais supprimé) et un journal neuf est créé ; en dernier recours, journalisation désactivée.
 */
export function openJournal(file: string | null, opts: JournalOptions): Journal {
  const maxBytes = opts.maxBytes ?? JOURNAL_MAX_BYTES;
  if (file === null) return new Journal(openFile(":memory:", maxBytes), opts);
  try {
    const db = openFile(file, maxBytes);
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
      return new Journal(openFile(file, maxBytes), opts);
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
  // Début du motif de route : texte simple comparé tel quel (intervalle indexé), JAMAIS une expression régulière ni un motif LIKE.
  route: z.string().trim().min(1).max(200).refine(routeText, "Route : texte commençant par « / », sans caractère de contrôle").optional(),
}).strict();
export const EventFilters = z.object({
  ...Common,
  action: z.string().trim().min(1).max(64).regex(/^[a-z0-9_.]+$/).optional(), // début du code (auth. = toutes les connexions)
}).strict();

/** Texte de route accepté : commence par « / », sans caractère de contrôle ; tout le reste ( ( ) [ ] * + ? $ ^ \ % _ ) est littéral. */
export function routeText(s: string) {
  return s.startsWith("/") && !/\p{Cc}/u.test(s);
}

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

type Where = { cond: string[]; args: (string | number)[]; table: string };
/** Branche d'une UNION (filtre propre à la branche, chacune servie par son index). */
type Arm = { cond: string; args: (string | number)[] };

/**
 * SQL d'une page : ordre (at, id) décroissant servi par les index. Avec des branches (`arms`), une UNION de sous-requêtes
 * déjà triées et limitées (chacune par son index), puis triée et limitée à nouveau : jamais de OR entre deux index.
 */
export function pageSql(w: Where, cols: string, limite: number, arms?: Arm[]) {
  const whereOf = (extra: string[]) => (extra.length ? `WHERE ${extra.join(" AND ")}` : "");
  const order = `ORDER BY at DESC, id DESC LIMIT ?`;
  if (!arms?.length) return { sql: `SELECT ${cols} FROM ${w.table} ${whereOf(w.cond)} ${order}`, args: [...w.args, limite + 1] };
  const one = (a: Arm) => `SELECT * FROM (SELECT ${cols} FROM ${w.table} ${whereOf([a.cond, ...w.cond])} ${order})`;
  return {
    sql: `SELECT * FROM (${arms.map(one).join(" UNION ")}) ${order}`,
    args: [...arms.flatMap((a) => [...a.args, ...w.args, limite + 1]), limite + 1],
  };
}

/** Page suivante : (at, id) strictement avant ceux de la ligne curseur. */
function page<T extends { id: number }>(jdb: DatabaseSync, w: Where, cols: string, avant: number | undefined, limite: number, arms?: Arm[]): { rows: T[]; next: number | null } {
  if (avant !== undefined) {
    const c = jdb.prepare(`SELECT at FROM ${w.table} WHERE id = ?`).get(avant) as { at: string } | undefined;
    if (!c) return { rows: [], next: null }; // ligne curseur purgée entre-temps
    w.cond.push("(at, id) < (?, ?)");
    w.args.push(c.at, avant);
  }
  const { sql, args } = pageSql(w, cols, limite, arms);
  const rows = jdb.prepare(sql).all(...args) as T[];
  const more = rows.length > limite;
  if (more) rows.pop();
  return { rows, next: more ? rows.at(-1)!.id : null };
}

/**
 * Début de route : intervalle [préfixe, préfixe + U+FFFF[ (index requests_route) au lieu d'un LIKE, que SQLite ne sert
 * pas par un index ici. Sensible à la casse, comme les routes (motifs en minuscules, paramètres :camelCase).
 */
const ROUTE_END = "￿";

/** Filtres des requêtes → SQL paramétré (exporté pour les tests de plan d'exécution). */
export function requestsWhere(f: z.infer<typeof RequestFilters>, user: number | null): Where {
  const w = where(f, user, "requests");
  if (f.methode) { w.cond.push("method = ?"); w.args.push(f.methode); }
  if (f.statut) {
    const lo = f.statut.endsWith("xx") ? Number(f.statut[0]) * 100 : Number(f.statut);
    w.cond.push("status BETWEEN ? AND ?");
    w.args.push(lo, f.statut.endsWith("xx") ? lo + 99 : lo);
  }
  if (f.route) { w.cond.push("route >= ? AND route < ?"); w.args.push(f.route, f.route + ROUTE_END); }
  return w;
}

/**
 * Filtres des événements. Personne : ses événements (user_id) ET ceux qui portent son identifiant (connexion échouée,
 * sans session) : deux branches indexées (events_user, events_actor) réunies par UNION, au lieu d'un OR.
 */
export function eventsWhere(f: z.infer<typeof EventFilters>, user: number | null, username: string | null): { w: Where; arms?: Arm[] } {
  const w = where(f, null, "events");
  if (f.action) { w.cond.push("action >= ? AND action < ?"); w.args.push(f.action, f.action + ROUTE_END); } // début du code (index events_action)
  if (user === 0) w.cond.push("user_id IS NULL");
  else if (user !== null) return { w, arms: [{ cond: "user_id = ?", args: [user] }, { cond: "actor = ? COLLATE NOCASE", args: [username ?? ""] }] };
  return { w };
}

const REQ_COLS = "id, at, method, route, status, ms, user_id, ip, size";
const EVT_COLS = "id, at, action, user_id, actor, ip, detail";

/** Requêtes filtrées, une page. L'export (journal-export.ts) reprend les mêmes filtres (requestsWhere, pageSql). */
function queryRequests(jdb: DatabaseSync, f: z.infer<typeof RequestFilters>, user: number | null) {
  return page<{ id: number; at: string; method: string; route: string; status: number; ms: number; user_id: number | null; ip: string | null; size: number | null }>(
    jdb, requestsWhere(f, user), REQ_COLS, f.avant, f.limite,
  );
}

function queryEvents(jdb: DatabaseSync, f: z.infer<typeof EventFilters>, user: number | null, username: string | null) {
  const { w, arms } = eventsWhere(f, user, username);
  return page<{ id: number; at: string; action: string; user_id: number | null; actor: string | null; ip: string | null; detail: string }>(
    jdb, w, EVT_COLS, f.avant, f.limite, arms,
  );
}

export const JOURNAL_COLS = { requests: REQ_COLS, events: EVT_COLS } as const;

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
  // Lectures filtrées du journal : débit propre, plus strict que la limite générale (S-06).
  app.get("/api/admin/journal/requetes", { config: { role: "gestion", rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (req): Promise<JournalPage<JournalRequest>> => {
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

  app.get("/api/admin/journal/evenements", { config: { role: "gestion", rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (req): Promise<JournalPage<JournalEvent>> => {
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
