import { createHash } from "node:crypto";
import { PassThrough } from "node:stream";
import type { FastifyInstance } from "fastify";
import { LIVE_TYPES, type LiveEvent, type LiveType } from "@vaeom/shared";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { HttpError } from "./http.js";

/*
 * Temps réel (socle) : GET /api/events en Server-Sent Events.
 * - Authentifié par la session (cookie) comme toute route /api ; aucune donnée dans le flux : un simple signal
 *   { type } et le navigateur RELIT l'API (droits appliqués à la lecture, comme d'habitude).
 * - Bornes : EVENTS_MAX_PER_USER connexions par personne (la plus ancienne est fermée au-delà), EVENTS_MAX_TOTAL
 *   pour l'instance (refus 503 au-delà) ; client trop lent (tampon > MAX_BUFFER) : connexion fermée.
 * - Fermeture : déconnexion (immédiate), puis vérification groupée des sessions toutes les CHECK_MS (session
 *   supprimée, expirée, inactive, compte désactivé ou verrouillé) ; arrêt du serveur.
 * - Battement (« event: ping ») toutes les HEARTBEAT_MS : garde la connexion ouverte à travers les mandataires.
 */

export const HEARTBEAT_MS = 25_000;
const CHECK_MS = 10_000;
const MAX_BUFFER = 16 * 1024;

type Conn = { userId: number; sidHash: string; stream: PassThrough };

const hashSid = (sid: string) => createHash("sha256").update(sid).digest("hex");

export class EventHub {
  private byUser = new Map<number, Set<Conn>>();
  private count = 0;
  private pending = new Map<number, Set<LiveType>>();
  private scheduled = false;
  private timers: NodeJS.Timeout[] = [];

  constructor(private db: Db, private cfg: Pick<Config, "EVENTS_MAX_PER_USER" | "EVENTS_MAX_TOTAL" | "SESSION_IDLE_MINUTES">) {
    this.timers.push(setInterval(() => this.heartbeat(), HEARTBEAT_MS).unref());
    this.timers.push(setInterval(() => this.revalidate(), CHECK_MS).unref());
  }

  get size() {
    return this.count;
  }

  /** Nouvelle connexion ; null si l'instance est pleine. Au-delà de la limite par personne, la plus ancienne est fermée. */
  open(userId: number, sid: string): PassThrough | null {
    const set = this.byUser.get(userId) ?? new Set<Conn>();
    while (set.size >= this.cfg.EVENTS_MAX_PER_USER) this.drop(set.values().next().value!);
    if (this.count >= this.cfg.EVENTS_MAX_TOTAL) return null;
    const conn: Conn = { userId, sidHash: hashSid(sid), stream: new PassThrough() };
    set.add(conn);
    this.byUser.set(userId, set);
    this.count++;
    conn.stream.on("close", () => this.forget(conn));
    // Premier octet tout de suite : le navigateur voit la connexion ouverte (en-têtes envoyés sans attendre).
    conn.stream.write(": connecte\n\n");
    return conn.stream;
  }

  private forget(c: Conn) {
    const set = this.byUser.get(c.userId);
    if (set?.delete(c)) {
      this.count--;
      if (!set.size) this.byUser.delete(c.userId);
    }
  }

  private drop(c: Conn) {
    this.forget(c);
    c.stream.end();
  }

  private send(c: Conn, chunk: string) {
    if (c.stream.writableLength > MAX_BUFFER) return this.drop(c); // client qui ne lit plus : on coupe
    c.stream.write(chunk);
  }

  /** Signale `event` aux personnes `userIds`. Différé (fin du tour en cours) et dédoublonné par personne et par type. */
  publish(userIds: Iterable<number>, event: LiveEvent) {
    if (!LIVE_TYPES.includes(event.type)) return;
    for (const id of userIds) {
      if (!this.byUser.has(id)) continue;
      const s = this.pending.get(id) ?? new Set<LiveType>();
      s.add(event.type);
      this.pending.set(id, s);
    }
    if (this.pending.size && !this.scheduled) {
      this.scheduled = true;
      setImmediate(() => this.deliver());
    }
  }

  private deliver() {
    this.scheduled = false;
    const pending = this.pending;
    this.pending = new Map();
    for (const [userId, types] of pending) {
      for (const c of [...(this.byUser.get(userId) ?? [])]) for (const type of types) this.send(c, `data: ${JSON.stringify({ type })}\n\n`);
    }
  }

  heartbeat() {
    for (const set of [...this.byUser.values()]) for (const c of [...set]) this.send(c, "event: ping\ndata: {}\n\n");
  }

  /** Ferme les flux d'une session (déconnexion). */
  closeSession(sid: string) {
    const h = hashSid(sid);
    for (const set of [...this.byUser.values()]) for (const c of [...set]) if (c.sidHash === h) this.drop(c);
  }

  /** Ferme tous les flux d'une personne. */
  closeUser(userId: number) {
    for (const c of [...(this.byUser.get(userId) ?? [])]) this.drop(c);
  }

  /** Une seule requête pour toutes les connexions : ferme celles dont la session n'est plus valide. */
  revalidate() {
    if (!this.count) return;
    const all = [...this.byUser.values()].flatMap((s) => [...s]);
    const t = new Date();
    const idle = new Date(t.getTime() - this.cfg.SESSION_IDLE_MINUTES * 60e3).toISOString();
    let ok: Set<string>;
    try {
      ok = new Set(
        (this.db.prepare(`SELECT s.id_hash h FROM sessions s JOIN users u ON u.id = s.user_id
            WHERE s.id_hash IN (SELECT value FROM json_each(?)) AND u.disabled_at IS NULL AND s.expires_at > ? AND s.last_seen_at > ?
              AND (u.locked_until IS NULL OR u.locked_until <= ?)`)
          .all(JSON.stringify([...new Set(all.map((c) => c.sidHash))]), t.toISOString(), idle, t.toISOString()) as { h: string }[]).map((r) => r.h),
      );
    } catch {
      return; // base momentanément indisponible : nouvel essai au prochain tour
    }
    for (const c of all) if (!ok.has(c.sidHash)) this.drop(c);
  }

  close() {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    for (const set of [...this.byUser.values()]) for (const c of [...set]) this.drop(c);
  }
}

// Le bus d'une instance, retrouvé à partir de sa base métier (notify() et destroySession() n'ont que la base).
const registry = new WeakMap<Db, EventHub>();
export const attachHub = (db: Db, hub: EventHub) => registry.set(db, hub);
export const hubOf = (db: Db) => registry.get(db);
/** Bus interne : signale un événement aux personnes concernées (sans effet si aucune n'est connectée). */
export const publish = (db: Db, userIds: Iterable<number>, event: LiveEvent) => registry.get(db)?.publish(userIds, event);

export async function eventRoutes(app: FastifyInstance, db: Db, hub: EventHub) {
  app.get("/api/events", async (req, reply) => {
    const u = req.user!;
    // Compte verrouillé : pas de flux (la vérification périodique fermerait aussitôt la connexion).
    const lock = db.prepare("SELECT locked_until l FROM users WHERE id=?").get(u.id) as { l: string | null } | undefined;
    if (lock?.l && Date.parse(lock.l) > Date.now()) throw new HttpError(403, "Compte verrouillé");
    const stream = hub.open(u.id, u.sid);
    if (!stream) throw new HttpError(503, "Trop de connexions en temps réel : réessayez plus tard");
    req.raw.on("close", () => stream.destroy());
    return reply
      .header("Content-Type", "text/event-stream; charset=utf-8")
      .header("Cache-Control", "no-store, no-transform")
      .header("X-Accel-Buffering", "no")
      .send(stream);
  });
}
