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
 * - Bornes : EVENTS_MAX_PER_USER connexions par personne (refus 429 au-delà pour une autre session, les
 *   ouvertes restent ; même session : sa plus ancienne connexion est remplacée ; fermer la plus ancienne ferait reconnecter son onglet, qui fermerait à son tour la suivante :
 *   boucle sans fin), EVENTS_MAX_TOTAL pour l'instance (refus 503 au-delà) ; client trop lent (tampon > MAX_BUFFER) :
 *   connexion fermée. Le navigateur n'ouvre qu'un flux pour tous ses onglets (web/src/lib/live.ts).
 * - Fermeture : déconnexion, nouvelle connexion ou inscription depuis le navigateur, compte désactivé ou supprimé
 *   (immédiate), puis vérification groupée des sessions toutes les CHECK_MS (session supprimée, expirée, inactive,
 *   compte désactivé) ; arrêt du serveur. Un compte verrouillé (échecs de connexion d'un tiers) garde ses sessions
 *   valides, comme l'API : le verrouillage n'empêche que les nouvelles connexions.
 * - Le flux ne compte pas comme activité : il ne prolonge pas la session (security.ts, last_seen_at).
 * - Battement (« event: ping ») toutes les HEARTBEAT_MS : garde la connexion ouverte à travers les mandataires.
 */

const HEARTBEAT_MS = 25_000;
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

  /**
   * Nouvelle connexion ; "personne" si la personne a déjà sa limite de flux, "instance" si l'instance est pleine.
   * Limite atteinte mais une connexion de la MÊME session existe (même navigateur : connexion à demi ouverte d'un
   * portable sorti de veille, relais entre onglets) : la plus ancienne de cette session est remplacée. Les sessions
   * distinctes ne se remplacent jamais (pas de boucle entre navigateurs) : 429.
   */
  open(userId: number, sid: string): PassThrough | "personne" | "instance" {
    const set = this.byUser.get(userId) ?? new Set<Conn>();
    const sidHash = hashSid(sid);
    if (set.size >= this.cfg.EVENTS_MAX_PER_USER) {
      const same = [...set].find((c) => c.sidHash === sidHash);
      if (!same) return "personne";
      this.drop(same);
    }
    if (this.count >= this.cfg.EVENTS_MAX_TOTAL) return "instance";
    const conn: Conn = { userId, sidHash, stream: new PassThrough() };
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

  /**
   * Ferme une connexion. `fin` : le serveur y met fin exprès (déconnexion, compte désactivé, session invalide) ; le
   * navigateur, prévenu par « event: fin », retente aussitôt (et tombe sur 401 → page de connexion) au lieu d'attendre.
   */
  private drop(c: Conn, fin = false) {
    this.forget(c);
    if (fin && c.stream.writableLength <= MAX_BUFFER) c.stream.write("event: fin\ndata: {}\n\n");
    c.stream.end();
  }

  /** Personnes ayant au moins un flux ouvert (réglage d'instance changé : tout le monde relit). */
  connected(): number[] {
    return [...this.byUser.keys()];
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

  /** Ferme les flux d'une session (déconnexion ; ancienne session d'un navigateur à la connexion ou l'inscription). */
  closeSession(sid: string) {
    const h = hashSid(sid);
    if (!this.count) return;
    for (const set of [...this.byUser.values()]) for (const c of [...set]) if (c.sidHash === h) this.drop(c, true);
  }

  /** Ferme tous les flux d'une personne (compte désactivé, supprimé, mot de passe réinitialisé). */
  closeUser(userId: number) {
    for (const c of [...(this.byUser.get(userId) ?? [])]) this.drop(c, true);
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
            WHERE s.id_hash IN (SELECT value FROM json_each(?)) AND u.disabled_at IS NULL AND s.expires_at > ? AND s.last_seen_at > ?`)
          .all(JSON.stringify([...new Set(all.map((c) => c.sidHash))]), t.toISOString(), idle) as { h: string }[]).map((r) => r.h),
      );
    } catch {
      return; // base momentanément indisponible : nouvel essai au prochain tour
    }
    for (const c of all) if (!ok.has(c.sidHash)) this.drop(c, true);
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

/**
 * `version` : version de l'application servie par ce processus, annoncée en tête de flux (« event: hello ») ; le
 * navigateur la compare à celle de la page chargée et propose de recharger après une mise à jour (bandeau).
 */
export async function eventRoutes(app: FastifyInstance, hub: EventHub, version: () => string) {
  app.get("/api/events", async (req, reply) => {
    const u = req.user!;
    const stream = hub.open(u.id, u.sid);
    if (stream === "personne") throw new HttpError(429, "Trop de connexions en temps réel pour ce compte");
    if (stream === "instance") throw new HttpError(503, "Trop de connexions en temps réel : réessayez plus tard");
    stream.write(`event: hello\ndata: ${JSON.stringify({ version: version() })}\n\n`);
    req.raw.on("close", () => stream.destroy());
    return reply
      .header("Content-Type", "text/event-stream; charset=utf-8")
      .header("Cache-Control", "no-store, no-transform")
      .header("X-Accel-Buffering", "no")
      .send(stream);
  });
}
