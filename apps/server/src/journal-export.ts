import { Readable } from "node:stream";
import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance } from "fastify";
import { JOURNAL_METHODS } from "@vaeom/shared";
import { z } from "zod";
import { audit } from "./audit.js";
import type { Db } from "./db.js";
import { HttpError, parse } from "./http.js";
import { type Journal, EventFilters, RequestFilters, eventsWhere, pageSql, requestsWhere, routeText } from "./journal.js";
import { displayName } from "./users.js";

/*
 * Export du journal complet, en CSV (par défaut) ou en JSON (format=json) (journal.db), administrateur seulement.
 * - Mêmes filtres que l'affichage, validés strictement (zod) ; la route est un texte simple comparé tel quel (jamais une
 *   expression régulière ni un motif LIKE fourni par le client).
 * - Volume borné : au-delà de EXPORT_MAX_ROWS lignes, refus 413 AVANT tout envoi (compte borné, servi par les index).
 *   Durée bornée : au-delà de EXPORT_MAX_MS, le fichier s'arrête sur une ligne qui le signale. Un seul export à la fois.
 * - Flux : pages de PAGE lignes lues par curseur (at, id), écrites au fil de l'eau ; jamais tout le résultat en mémoire.
 * - CSV RFC 4180, UTF-8 avec BOM, séparateur « ; » (Excel en français), fins de ligne CRLF ; texte toujours entre
 *   guillemets ; cellules commençant par = + - @ tabulation ou retour chariot, ou dont un segment après « , » ou « ; »
 *   commence par = + - @, préfixées d'une apostrophe (injection de formules, voir csvCell).
 * - Pas de route HEAD (exposeHeadRoute: false) : HEAD = 404, sans travail, sans audit, sans verrou.
 * - JSON : un tableau d'objets écrit au fil de l'eau (même pagination, mêmes bornes) ; chaque objet passe par
 *   JSON.stringify, qui échappe guillemets, barres obliques inverses et caractères de contrôle : le fichier reste valide
 *   quelles que soient les valeurs enregistrées. Pas de BOM, pas de neutralisation de formules (aucun tableur en jeu).
 * - L'export est lui-même journalisé (audit « journal.export », recopié dans journal.db).
 */

const EXPORT_MAX_ROWS = 100_000;
const EXPORT_MAX_MS = 120_000;
const PAGE = 1000;
const BOM = String.fromCharCode(0xfeff); // UTF-8 avec BOM : Excel reconnaît l'encodage
const MIN_DATE = "2000-01-01T00:00:00.000Z";

const iso = z.iso.datetime({ offset: true }).transform((s) => new Date(s).toISOString());
const ExportFilters = z.object({
  source: z.enum(["requetes", "evenements"]).default("requetes"),
  format: z.enum(["csv", "json"]).default("csv"),
  du: iso.optional(),
  au: iso.optional(),
  utilisateur: z.string().trim().min(1).max(64).optional(),
  ip: z.string().trim().max(64).regex(/^[0-9A-Fa-f:.]+$/).optional(),
  methode: z.enum(JOURNAL_METHODS).optional(),
  statut: z.string().regex(/^(?:[1-5]xx|[1-5]\d\d)$/).optional(),
  route: z.string().trim().min(1).max(200).refine(routeText, "Route : texte commençant par « / », sans caractère de contrôle").optional(),
  action: z.string().trim().min(1).max(64).regex(/^[a-z0-9_.]+$/).optional(),
}).strict().superRefine((f, ctx) => {
  const reqOnly = (["methode", "statut", "route"] as const).filter((k) => f[k] !== undefined);
  if (f.source === "evenements" && reqOnly.length) ctx.addIssue({ code: "custom", message: `Filtre réservé aux requêtes : ${reqOnly.join(", ")}` });
  if (f.source === "requetes" && f.action !== undefined) ctx.addIssue({ code: "custom", message: "Filtre réservé aux événements : action" });
});
type ExportFilters = z.infer<typeof ExportFilters>;

/**
 * Cellule CSV. Nombre : écrit tel quel. Texte : TOUJOURS entre guillemets (RFC 4180, guillemets doublés), même sans
 * séparateur, pour qu'un tableur qui découpe sur la virgule (au lieu du « ; ») ne crée pas de nouvelle cellule.
 * Formules neutralisées par une apostrophe en tête de la cellule entière : texte qui commence par = + - @ tabulation ou
 * retour chariot, ou dont un segment, après une virgule ou un point-virgule (espaces ignorés), commence par = + - @
 * (« a,=HYPERLINK(…) » : Excel découpant sur la virgule verrait « =HYPERLINK(…) » seul dans une cellule).
 */
export function csvCell(v: string | number | null | undefined): string {
  if (typeof v === "number") return String(v);
  if (v === null || v === undefined) return ""; // cellule vide
  let s = v;
  if (/^[=+\-@\t\r]/.test(s) || /[,;][\s]*[=+\-@]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}
export const csvLine = (cells: (string | number | null | undefined)[]) => `${cells.map(csvCell).join(";")}\r\n`;

/**
 * Lignes d'export JSON : un tableau dont chaque élément est écrit à part (« [ », puis une virgule et un saut de ligne
 * entre deux objets, puis « ] »).
 * `row` passe par JSON.stringify : l'échappement des valeurs ne dépend jamais de leur contenu.
 */
export const jsonRow = (row: Record<string, string | number | boolean | null>, first: boolean) => `${first ? "" : ",\n"}${JSON.stringify(row)}`;

/** Date lisible par Excel (AAAA-MM-JJ HH:MM:SS, UTC). */
const day = (at: string) => `${at.slice(0, 10)} ${at.slice(11, 19)}`;
/** Horodatage compact pour le nom du fichier. */
const stamp = (d = new Date()) => d.toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");

type Account = { username: string; name: string };
/** Comptes d'une page en une requête (pas de N+1). */
function accounts(db: Db, ids: (number | null)[]) {
  const uniq = [...new Set(ids.filter((x): x is number => x !== null))];
  const m = new Map<number, Account>();
  if (!uniq.length) return m;
  const rows = db.prepare("SELECT id, username, first_name, last_name FROM users WHERE id IN (SELECT value FROM json_each(?))").all(JSON.stringify(uniq)) as { id: number; username: string; first_name: string; last_name: string }[];
  for (const r of rows) m.set(r.id, { username: r.username, name: displayName(r) });
  return m;
}

type Where = ReturnType<typeof requestsWhere>;
type Arms = ReturnType<typeof eventsWhere>["arms"];
type Cursor = { at: string; id: number };

/** Une page après le curseur (ordre (at, id) décroissant, servi par les index ; filtres reconstruits à chaque page). */
function pageAfter<T extends Cursor>(jdb: DatabaseSync, build: () => { w: Where; arms?: Arms }, cols: string, cursor: Cursor | null, n: number) {
  const { w, arms } = build();
  if (cursor) {
    w.cond.push("(at, id) < (?, ?)");
    w.args.push(cursor.at, cursor.id);
  }
  const { sql, args } = pageSql(w, cols, n, arms);
  const rows = jdb.prepare(sql).all(...args) as T[];
  const more = rows.length > n;
  if (more) rows.pop();
  return { rows, more };
}

/** Nombre de lignes, borné à max + 1 (servi par les index : jamais de comptage complet du journal). */
function countUpTo(jdb: DatabaseSync, build: () => { w: Where; arms?: Arms }, max: number) {
  const { w, arms } = build();
  const { sql, args } = pageSql(w, "id, at", max, arms);
  return (jdb.prepare(`SELECT count(*) n FROM (${sql})`).get(...args) as { n: number }).n;
}

type ReqRow = Cursor & { method: string; route: string; status: number; ms: number; user_id: number | null; ip: string | null; size: number | null };
type EvtRow = Cursor & { action: string; user_id: number | null; actor: string | null; ip: string | null; detail: string };

export async function journalExportRoutes(app: FastifyInstance, db: Db, journal: Journal, opts: { maxRows?: number; maxMs?: number } = {}) {
  const maxRows = opts.maxRows ?? EXPORT_MAX_ROWS;
  const maxMs = opts.maxMs ?? EXPORT_MAX_MS;
  let running = false; // un seul export à la fois sur l'instance

  // Pas de HEAD automatique (Fastify en crée un pour chaque GET) : il ferait tout le travail, l'audit et prendrait le verrou.
  // Lecture coûteuse (tout un intervalle du journal) : débit propre, plus strict que la limite générale (S-06).
  app.get("/api/admin/journal/export", { config: { role: "admin", rateLimit: { max: 60, timeWindow: "1 minute" } }, exposeHeadRoute: false }, async (req, reply) => {
    const f = parse(ExportFilters, req.query);
    // Bornes de dates : pas avant 2000, pas au-delà de demain ; sans fin donnée, l'instant de la demande (instantané stable).
    const nowIso = new Date().toISOString();
    const limit = new Date(Date.now() + 864e5).toISOString();
    for (const d of [f.du, f.au]) if (d && (d < MIN_DATE || d > limit)) throw new HttpError(400, "Date hors des bornes (de l'an 2000 à demain)");
    const au = f.au ?? nowIso;
    if (f.du && f.du > au) throw new HttpError(400, "Période invalide : le début est après la fin");
    if (running) throw new HttpError(429, "Un export du journal est déjà en cours : réessayez dans un instant");

    // Compte « utilisateur » résolu par le serveur, comme pour l'affichage.
    let user: number | null = null;
    let username: string | null = null;
    if (f.utilisateur !== undefined) {
      if (f.utilisateur.toLowerCase() === "anonyme") user = 0;
      else {
        const r = db.prepare("SELECT id, username FROM users WHERE username = ? COLLATE NOCASE").get(f.utilisateur) as { id: number; username: string } | undefined;
        user = r ? r.id : -1;
        username = r ? r.username : f.utilisateur;
      }
    }
    const common = { du: f.du, au, utilisateur: f.utilisateur, ip: f.ip, limite: 1 };
    const build = f.source === "requetes"
      ? () => ({ w: requestsWhere(RequestFilters.parse({ ...common, methode: f.methode, statut: f.statut, route: f.route }), user) })
      : () => eventsWhere(EventFilters.parse({ ...common, action: f.action }), user, username);

    journal.flush(); // file en mémoire écrite d'abord : l'export est à jour
    const jdb = journal.read();
    const total = countUpTo(jdb, build, maxRows);
    if (total > maxRows) throw new HttpError(413, `Plus de ${maxRows.toLocaleString("fr-FR")} lignes : resserrez les filtres (période, compte, route…)`);

    const filters = Object.entries({ du: f.du, au: f.au, utilisateur: f.utilisateur, ip: f.ip, methode: f.methode, statut: f.statut, route: f.route, action: f.action })
      .filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${v}`).join(", ");
    audit(db, req, "journal.export", `${f.source} : ${total} ligne(s) ; format : ${f.format}${filters ? ` ; filtres : ${filters}` : ""}`);

    const header = f.source === "requetes"
      ? ["Date (UTC)", "Méthode", "Route", "Statut", "Durée (ms)", "Identifiant", "Nom", "Adresse IP", "Taille (octets)"]
      : ["Date (UTC)", "Événement", "Identifiant", "Nom", "Identifiant saisi", "Adresse IP", "Détail"];
    const cols = f.source === "requetes" ? "id, at, method, route, status, ms, user_id, ip, size" : "id, at, action, user_id, actor, ip, detail";
    const started = Date.now();
    const json = f.format === "json";

    async function* lines() {
      yield json ? "[\n" :`${BOM}${csvLine(header)}`;
      let cursor: Cursor | null = null;
      let sent = 0;
      while (sent < total) {
        if (Date.now() - started > maxMs) {
          const msg = `Export interrompu : durée maximale atteinte (${sent} ligne(s) écrites sur ${total}). Resserrez les filtres.`;
          // JSON : un dernier objet le signale, et le tableau est refermé (fichier toujours valide).
          yield json ? `${jsonRow({ interrompu: true, message: msg }, sent === 0)}\n]\n` : csvLine([`# ${msg}`]);
          return;
        }
        const { rows, more }: { rows: (ReqRow | EvtRow)[]; more: boolean } = pageAfter<ReqRow | EvtRow>(jdb, build, cols, cursor, Math.min(PAGE, total - sent));
        if (!rows.length) break;
        const acc = accounts(db, rows.map((r) => r.user_id));
        let chunk = "";
        for (const r of rows) {
          const a = r.user_id === null ? null : acc.get(r.user_id);
          const who = r.user_id === null ? ["", ""] : [a?.username ?? "", a?.name ?? `compte supprimé (n° ${r.user_id})`];
          const first = sent === 0 && chunk === "";
          if (json) {
            const identifiant = who[0] || null;
            const nom = who[1] || null;
            chunk += "method" in r
              ? jsonRow({ date: r.at, methode: r.method, route: r.route, statut: r.status, dureeMs: r.ms, identifiant, nom, ip: r.ip, taille: r.size }, first)
              : jsonRow({ date: r.at, evenement: r.action, identifiant, nom, identifiantSaisi: r.actor, ip: r.ip, detail: r.detail }, first);
          } else if ("method" in r) chunk += csvLine([day(r.at), r.method, r.route, r.status, r.ms, ...who, r.ip, r.size]);
          else chunk += csvLine([day(r.at), r.action, ...who, r.actor, r.ip, r.detail]);
        }
        yield chunk;
        sent += rows.length;
        if (!more) break;
        const last: Cursor = rows.at(-1)!;
        cursor = { at: last.at, id: last.id };
        await new Promise((r) => setImmediate(r)); // rend la main entre deux pages
      }
      if (json) yield "\n]\n";
    }

    running = true;
    const stream = Readable.from(lines(), { objectMode: false });
    // Fin normale (« end »), coupure du client ou erreur (« close ») : l'export suivant est permis.
    const release = () => (running = false);
    stream.once("end", release);
    stream.once("close", release);
    // Client qui ne lit plus (connexion ouverte, flux bloqué) : coupé au-delà de la durée maximale, le verrou est rendu.
    const killer = setTimeout(() => stream.destroy(), maxMs + 30_000).unref();
    stream.once("close", () => clearTimeout(killer));
    return reply
      .header("Content-Type", json ? "application/json; charset=utf-8" : "text/csv; charset=utf-8")
      .header("Content-Disposition", `attachment; filename="vaeom-journal-${f.source}-${stamp()}.${f.format}"`)
      .header("Cache-Control", "no-store")
      .send(stream);
  });
}
