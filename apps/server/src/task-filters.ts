import type { FastifyInstance } from "fastify";
import {
  type IgnoreToken, MAX_TASK_FILTERS, type TaskFilter, TaskFilterCriteria, TaskFilterInput, TaskFilterPatch, type TaskSort, type TaskSortId, naturalDir,
} from "@vaeom/shared";
import { type Db, now, tx } from "./db.js";
import { HttpError, IdParam, noContent, parse } from "./http.js";
import { prefsOf } from "./prefs.js";

/*
 * Liste des tâches : filtres enregistrés (par compte), tri et compactage des séries, calculés par le serveur.
 * Un filtre ne fait que RESTREINDRE la liste visible (requête SELECT de tasks.ts, ADR-004) : chaque critère est un « ET »
 * ajouté à cette requête, jamais une source de tâches. Chaque filtre appartient à UN environnement (team_id NULL = « Mes
 * tâches », sinon une équipe) : il ne s'applique qu'à la liste de cet environnement et ne cite que ses étiquettes (jamais
 * de mélange personnel / équipe). Étiquettes et équipe sont revérifiées à chaque lecture : supprimées ou devenues
 * invisibles (équipe quittée, droit « voir » retiré), elles sont ignorées et signalées.
 * Tri : liste blanche d'expressions SQL écrites ici ; aucune valeur du client n'est recopiée dans le SQL.
 */

type Row = { id: number; user_id: number; team_id: number | null; name: string; criteria: string; is_default: number; created_at: string; updated_at: string };
type Criteria = TaskFilterCriteria;
/** Critères réellement appliqués (après retrait de ce qui n'est plus visible) et ce qui a été ignoré. */
export type Effective = { criteria: Criteria; ignored: TaskFilter["ignored"] };

/** Critères stockés relus et revalidés (une donnée abîmée ne casse rien : filtre vide). */
function criteriaOf(raw: string): Criteria {
  try {
    const r = TaskFilterCriteria.safeParse(JSON.parse(raw));
    return r.success ? r.data : TaskFilterCriteria.parse({});
  } catch {
    return TaskFilterCriteria.parse({});
  }
}

/** Environnement d'un filtre : null = « Mes tâches » (personnel), sinon l'identifiant de l'équipe. */
type Env = number | null;

/**
 * Étiquettes de l'environnement que uid voit : personnel = ses étiquettes personnelles ; équipe = celles de l'équipe, s'il
 * y a « voir ». Une étiquette d'un autre environnement n'y est jamais, même visible ailleurs.
 */
function envLabels(db: Db, uid: number, env: Env, ids: number[]): Set<number> {
  if (!ids.length) return new Set();
  const rows = (env === null
    ? db.prepare("SELECT l.id FROM labels l WHERE l.id IN (SELECT value FROM json_each(?2)) AND l.team_id IS NULL AND l.owner_id = ?1").all(uid, JSON.stringify(ids))
    : db.prepare(`SELECT l.id FROM labels l WHERE l.id IN (SELECT value FROM json_each(?2)) AND l.team_id = ?3
        AND EXISTS (SELECT 1 FROM team_members m WHERE m.team_id = l.team_id AND m.user_id = ?1 AND (m.perms & 1) = 1)`).all(uid, JSON.stringify(ids), env)) as { id: number }[];
  return new Set(rows.map((r) => r.id));
}
const visibleTeam = (db: Db, uid: number, teamId: number) =>
  !!db.prepare("SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ? AND (perms & 1) = 1").get(teamId, uid);

/**
 * Critères ramenés à ce que uid voit maintenant dans l'environnement du filtre ; ce qui a disparu est compté (signalé à
 * l'interface), jamais appliqué. L'ancien critère « équipe » est toujours vidé : l'environnement le remplace.
 */
export function effective(db: Db, uid: number, c: Criteria, env: Env): Effective {
  const seen = envLabels(db, uid, env, [...c.hideLabels, ...c.onlyLabels]);
  const hideLabels = c.hideLabels.filter((l) => seen.has(l));
  const onlyLabels = c.onlyLabels.filter((l) => seen.has(l));
  return {
    // Équipe quittée : le filtre ne s'applique qu'à la liste de cette équipe, que la visibilité de SELECT vide déjà.
    criteria: { ...c, hideLabels, onlyLabels, teamId: null },
    ignored: { labels: c.hideLabels.length + c.onlyLabels.length - hideLabels.length - onlyLabels.length, team: env !== null && !visibleTeam(db, uid, env) },
  };
}

/**
 * À l'enregistrement : l'environnement doit être visible (équipe avec « voir ») et tout ce que le filtre cite doit en être
 * (même message qu'une étiquette existe ou non, ou qu'elle soit d'un autre environnement : rien n'est révélé).
 */
function checkEnv(db: Db, uid: number, env: Env, c: Criteria) {
  if (env !== null && !visibleTeam(db, uid, env)) throw new HttpError(400, "Équipe inconnue : un filtre ne s'enregistre que dans vos équipes");
  if (c.teamId !== null && c.teamId !== env) throw new HttpError(400, "Équipe refusée : un filtre ne vaut que pour son environnement (Mes tâches ou une équipe)");
  const ids = [...c.hideLabels, ...c.onlyLabels];
  if (envLabels(db, uid, env, ids).size !== new Set(ids).size) {
    throw new HttpError(400, "Étiquette refusée : un filtre ne cite que les étiquettes de son environnement (Mes tâches ou l'équipe)");
  }
}

/**
 * Filtre servi avec ses critères EFFECTIFS (ce qui n'est plus visible retiré, compté dans `ignored`) : le formulaire
 * repart de là, et l'enregistrer de nouveau passe la vérification (un identifiant d'étiquette supprimée ou d'équipe
 * quittée renvoyé tel quel serait refusé, sans moyen de le retirer depuis l'interface).
 */
const present = (db: Db, uid: number, r: Row): TaskFilter => {
  const e = effective(db, uid, criteriaOf(r.criteria), r.team_id);
  return { id: r.id, name: r.name, teamId: r.team_id, criteria: e.criteria, isDefault: !!r.is_default, createdAt: r.created_at, updatedAt: r.updated_at, ignored: e.ignored };
};

/** Filtre enregistré de uid et son environnement (jamais celui d'un autre : 404 sans dire s'il existe). */
export function loadFilter(db: Db, uid: number, id: number): { criteria: Criteria; env: Env } {
  const r = db.prepare("SELECT criteria, team_id FROM task_filters WHERE id = ? AND user_id = ?").get(id, uid) as { criteria: string; team_id: number | null } | undefined;
  if (!r) throw new HttpError(404, "Filtre introuvable");
  return { criteria: criteriaOf(r.criteria), env: r.team_id };
}

/** Critères retirés pour cette fois (pastilles de la liste) : le filtre enregistré n'est pas modifié. */
export function withoutIgnored(c: Criteria, ignore: readonly IgnoreToken[]): Criteria {
  if (!ignore.length) return c;
  const has = (t: string) => ignore.includes(t as IgnoreToken);
  return {
    ...c,
    period: has("periode") ? null : c.period,
    states: has("etats") ? [] : c.states,
    importantOnly: has("importantes") ? false : c.importantOnly,
    noLabel: has("sans_etiquette") ? false : c.noLabel,
    hideLabels: c.hideLabels.filter((l) => !has(`e${l}`)),
    onlyLabels: c.onlyLabels.filter((l) => !has(`e${l}`)),
  };
}

// ── Dates des périodes ───────────────────────────────────────────────
/** Dates civiles utiles aux périodes, dans le fuseau de l'installation ; la semaine va du lundi au dimanche. */
export type Bounds = { today: string; weekStart: string; weekEnd: string; monthStart: string; monthEnd: string };
export function periodBounds(tz: string, at: Date = new Date()): Bounds {
  const d = Temporal.Instant.fromEpochMilliseconds(at.getTime()).toZonedDateTimeISO(tz).toPlainDate();
  const ws = d.subtract({ days: d.dayOfWeek - 1 });
  return {
    today: d.toString(), weekStart: ws.toString(), weekEnd: ws.add({ days: 6 }).toString(),
    monthStart: d.with({ day: 1 }).toString(), monthEnd: d.with({ day: d.daysInMonth }).toString(),
  };
}

/** Tâche ouverte : ni faite ni annulée. */
const OPEN = "t.status <> 'fait' AND t.cancelled_at IS NULL";
const STATE_SQL: Record<Criteria["states"][number], string> = {
  a_faire: "(t.status = 'a_faire' AND t.cancelled_at IS NULL)",
  en_cours: "(t.status = 'en_cours' AND t.cancelled_at IS NULL)",
  fait: "(t.status = 'fait' AND t.cancelled_at IS NULL)",
  annulee: "t.cancelled_at IS NOT NULL",
};

/**
 * Critères → conditions SQL ajoutées (ET) à la requête de liste ; `p` ajoute un paramètre et renvoie sa marque (?N).
 * Seuls les identifiants (JSON d'entiers validés) et les dates calculées ici passent en paramètres.
 */
export function criteriaSql(c: Criteria, b: Bounds, p: (v: string | number) => string): string {
  const w: string[] = [];
  const labelsIn = (ids: number[]) => `EXISTS (SELECT 1 FROM task_labels tl WHERE tl.task_id = t.id AND tl.label_id IN (SELECT value FROM json_each(${p(JSON.stringify(ids))})))`;
  if (c.hideLabels.length) w.push(`NOT ${labelsIn(c.hideLabels)}`);
  if (c.onlyLabels.length) w.push(labelsIn(c.onlyLabels));
  if (c.noLabel) w.push("NOT EXISTS (SELECT 1 FROM task_labels tl WHERE tl.task_id = t.id)");
  if (c.states.length) w.push(`(${c.states.map((s) => STATE_SQL[s]).join(" OR ")})`);
  if (c.teamId !== null) w.push(`t.team_id = ${p(c.teamId)}`);
  if (c.importantOnly) w.push("t.important = 1");
  const between = (from: string, to: string) => {
    const [f, e] = [p(from), p(to)];
    return `(t.due_date BETWEEN ${f} AND ${e} OR t.deadline_date BETWEEN ${f} AND ${e})`;
  };
  switch (c.period) {
    case "aujourdhui": w.push(between(b.today, b.today)); break;
    case "semaine": w.push(between(b.weekStart, b.weekEnd)); break;
    case "mois": w.push(between(b.monthStart, b.monthEnd)); break;
    case "avant_fin_mois": w.push(`(t.deadline_date IS NOT NULL AND t.deadline_date <= ${p(b.monthEnd)})`); break;
    // En retard : ouverte, et son échéance (à défaut son jour prévu) est passée.
    case "en_retard": w.push(`(${OPEN} AND coalesce(t.deadline_date, t.due_date) < ${p(b.today)})`); break;
    case "sans_date": w.push("(t.due_date IS NULL AND t.deadline_date IS NULL)"); break;
    case null: break;
  }
  return w.map((x) => ` AND ${x}`).join("");
}

// ── Tri ──────────────────────────────────────────────────────────────
// Clés de tri par critère, des expressions fixes (liste blanche). Une valeur absente (pas encore faite, sans échéance…)
// est toujours placée après les autres, quel que soit le sens.
/**
 * Clé de tri des textes (titres, noms d'étiquettes et de filtres) : sans accents ni majuscules, ligatures dépliées,
 * pour que « Écrire » se range entre « D » et « F » (et non après « Z » comme en comparaison binaire ou NOCASE, qui
 * ne connaît que l'ASCII). Fonction SQL déterministe enregistrée sur la connexion par sortKeyFunction ; le texte
 * d'origine départage ensuite (ordre stable).
 */
export const SORT_KEY_FN = "vaeom_cle_tri";
export const sortKey = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").replace(/œ/g, "oe").replace(/Œ/g, "OE").replace(/æ/g, "ae").replace(/Æ/g, "AE").replace(/ß/g, "ss").toLocaleLowerCase("fr");
export function sortKeyFunction(db: Db) {
  db.function(SORT_KEY_FN, { deterministic: true }, (v) => (typeof v === "string" ? sortKey(v) : v));
}
const LABEL_NAME = `(SELECT min(${SORT_KEY_FN}(l.name)) FROM task_labels tl JOIN labels l ON l.id = tl.label_id WHERE tl.task_id = t.id)`;
// Durée : somme des créneaux (ADR-011, une tâche à plusieurs créneaux compte 3 h pour 11-12 h, 15-16 h, 18-19 h, pas
// l'enveloppe de 8 h), sinon le créneau unique, sinon la durée estimée. Même règle que plannedMinutes côté client.
const DURATION = `coalesce((SELECT sum(julianday(ts.end_at) - julianday(ts.start_at)) * 1440 FROM task_slots ts WHERE ts.task_id = t.id),
  CASE WHEN t.start_at IS NOT NULL AND t.end_at IS NOT NULL THEN (julianday(t.end_at) - julianday(t.start_at)) * 1440 ELSE t.estimate_minutes END)`;
// Automatique : la date propre à la colonne de la tâche (la liste est affichée en colonnes par état, chacune garde l'ordre
// du serveur) : annulée → annulation, faite → réalisation, en cours → prise en charge, à faire → ajout. Une date absente
// (tâche d'avant ces colonnes) se rabat sur la dernière modification.
const AUTO = `CASE WHEN t.cancelled_at IS NOT NULL THEN t.cancelled_at
  WHEN t.status = 'fait' THEN coalesce(t.done_at, t.updated_at)
  WHEN t.status = 'en_cours' THEN coalesce(t.started_at, t.updated_at)
  ELSE t.created_at END`;
const SORT_KEYS: Record<TaskSortId, readonly string[]> = {
  auto: [AUTO],
  ajout: ["t.created_at"],
  prise_en_charge: ["t.started_at"],
  realisation: ["t.done_at"],
  echeance: ["t.deadline_date", "t.deadline_at", "t.due_date"],
  date: ["t.due_date", "t.start_at"],
  modification: ["t.updated_at"],
  titre: [`${SORT_KEY_FN}(t.title)`, "t.title"],
  importance: ["t.important"],
  duree: [DURATION],
  etiquette: [LABEL_NAME],
};
/** ORDER BY d'un tri validé : sens appliqué aux clés, valeurs absentes en dernier, départage stable par identifiant. */
export function orderSql(s: TaskSort): string {
  const dir = s.dir === "asc" ? "ASC" : "DESC";
  const keys = SORT_KEYS[s.by];
  if (!keys) throw new HttpError(400, "Tri inconnu");
  const parts = keys.map((k) => `(${k}) IS NULL, ${k} ${dir}`);
  // Importance égale : la plus proche d'abord (comme avant) ; puis la plus récente.
  if (s.by === "importance") parts.push("t.due_date IS NULL, t.due_date ASC");
  return [...parts, `t.id ${s.by === "ajout" || s.by === "auto" ? dir : "DESC"}`].join(", ");
}

// ── Compactage des séries ────────────────────────────────────────────
/**
 * Liste compactée : une ligne par série parmi les tâches déjà filtrées (droits puis critères) : la prochaine occurrence
 * ouverte (la plus proche par jour prévu, à défaut par date de la règle), sinon la dernière. series_total = occurrences
 * retenues, series_upcoming = celles ouvertes à partir d'aujourd'hui. Une occurrence détachée (series_id NULL) reste une
 * ligne normale. Le tri et la limite s'appliquent APRÈS le compactage.
 */
export function compactSql(base: string, order: string, today: string, tail: string, p: (v: string | number) => string): string {
  const day = "coalesce(b.due_date, b.series_date)";
  const open = "(b.status <> 'fait' AND b.cancelled_at IS NULL)";
  // Fenêtres calculées sur les seules occurrences (colonnes étroites), puis jointes : la liste entière n'est lue qu'une fois.
  return `WITH base AS MATERIALIZED (${base}),
    s AS (SELECT b.id, row_number() OVER (PARTITION BY b.series_id ORDER BY ${open} DESC, CASE WHEN ${open} THEN ${day} END ASC, ${day} DESC, b.id DESC) rk,
      count(*) OVER (PARTITION BY b.series_id) tot,
      sum(CASE WHEN ${open} AND ${day} >= ${p(today)} THEN 1 ELSE 0 END) OVER (PARTITION BY b.series_id) up
      FROM base b WHERE b.series_id IS NOT NULL)
    SELECT t.*, s.tot series_total, s.up series_upcoming FROM base t LEFT JOIN s ON s.id = t.id
    WHERE t.series_id IS NULL OR s.rk = 1 ORDER BY ${order}${tail}`;
}

// ── Paramètres de liste (GET /api/tasks) ─────────────────────────────
/** Options de liste résolues : critères effectifs, tri, compactage, série dépliée. */
export type ListOptions = { criteria: Criteria | null; sort: TaskSort; compact: boolean; series: number | null; bounds: Bounds };
export type ListQuery = {
  vue?: "liste"; tri?: TaskSortId; sens?: "asc" | "desc"; filtre?: number; occurrences?: boolean; serie?: number; ignorer?: IgnoreToken[];
  owner?: number; team?: number;
};

/**
 * Tri appliqué : celui demandé (tri, sens), sinon celui du filtre, sinon celui mémorisé par la personne. Série dépliée :
 * par date. null = liste historique (agenda, tableau de bord) : ordre inchangé. Un filtre ne s'applique qu'à la liste de
 * son environnement (owner = soi pour « Mes tâches », team = son équipe) : ailleurs, 400.
 */
export function listOptions(db: Db, uid: number, q: ListQuery, tz: string): ListOptions | null {
  if (!q.vue && !q.tri && !q.filtre && !q.serie) return null;
  let criteria: Criteria | null = null;
  if (q.filtre) {
    const f = loadFilter(db, uid, q.filtre);
    const here = f.env === null ? q.owner === uid && q.team === undefined : q.team === f.env && q.owner === undefined;
    if (!here) throw new HttpError(400, "Ce filtre appartient à un autre environnement (Mes tâches ou une autre équipe)");
    criteria = withoutIgnored(effective(db, uid, f.criteria, f.env).criteria, q.ignorer ?? []);
  }
  const sort: TaskSort = q.serie && !q.tri
    ? { by: "date", dir: "asc" }
    : q.tri ? { by: q.tri, dir: q.sens ?? naturalDir(q.tri) } : (criteria?.sort ?? prefsOf(db, uid).taskSort);
  const compact = q.vue === "liste" && !q.occurrences && !criteria?.everyOccurrence && !q.serie;
  return { criteria, sort, compact, series: q.serie ?? null, bounds: periodBounds(tz) };
}

// ── Routes ───────────────────────────────────────────────────────────
export async function taskFilterRoutes(app: FastifyInstance, db: Db) {
  // Clé de tri des textes (tri par titre ou étiquette de GET /api/tasks, ordre des filtres) : enregistrée sur la connexion de l'application.
  sortKeyFunction(db);
  const all = (uid: number) => db.prepare(`SELECT * FROM task_filters WHERE user_id = ? ORDER BY ${SORT_KEY_FN}(name), name, id`).all(uid) as Row[];
  const one = (uid: number, id: number) => {
    const r = db.prepare("SELECT * FROM task_filters WHERE id = ? AND user_id = ?").get(id, uid) as Row | undefined;
    if (!r) throw new HttpError(404, "Filtre introuvable");
    return r;
  };
  // Nom unique, plafond et filtre « par défaut » : par environnement (« Mes tâches », chaque équipe).
  const sameName = (uid: number, env: Env, name: string, except = 0) =>
    (db.prepare("SELECT name FROM task_filters WHERE user_id = ? AND team_id IS ? AND id <> ?").all(uid, env, except) as { name: string }[])
      .some((r) => r.name.toLocaleLowerCase("fr") === name.toLocaleLowerCase("fr"));
  const full = (uid: number, env: Env) =>
    (db.prepare("SELECT count(*) n FROM task_filters WHERE user_id = ? AND team_id IS ?").get(uid, env) as { n: number }).n >= MAX_TASK_FILTERS;
  const TOO_MANY = `${MAX_TASK_FILTERS} filtres au plus par environnement : supprimez-en un avant d'en ajouter`;

  app.get("/api/task-filters", async (req) => all(req.user!.id).map((r) => present(db, req.user!.id, r)));

  app.post("/api/task-filters", async (req, reply) => {
    const uid = req.user!.id;
    const b = parse(TaskFilterInput, req.body);
    // Onglet resté ouvert sur l'ancienne version : l'ancien critère « équipe » donne l'environnement.
    const env = b.teamId !== undefined ? b.teamId : b.criteria.teamId;
    checkEnv(db, uid, env, b.criteria);
    const ts = now();
    const id = tx(db, () => {
      if (full(uid, env)) throw new HttpError(409, TOO_MANY);
      if (sameName(uid, env, b.name)) throw new HttpError(409, "Vous avez déjà un filtre de ce nom ici");
      if (b.isDefault) db.prepare("UPDATE task_filters SET is_default = 0 WHERE user_id = ? AND team_id IS ?").run(uid, env);
      return Number(db.prepare("INSERT INTO task_filters(user_id,team_id,name,criteria,is_default,created_at,updated_at) VALUES(?,?,?,?,?,?,?)")
        .run(uid, env, b.name, JSON.stringify({ ...b.criteria, teamId: null }), b.isDefault ? 1 : 0, ts, ts).lastInsertRowid);
    });
    return reply.code(201).send(present(db, uid, one(uid, id)));
  });

  app.patch("/api/task-filters/:id", async (req) => {
    const uid = req.user!.id;
    const id = IdParam(req.params);
    const p = parse(TaskFilterPatch, req.body);
    if (!Object.keys(p).length) throw new HttpError(400, "Aucune modification demandée");
    const cur = one(uid, id);
    const env = p.teamId !== undefined ? p.teamId : cur.team_id;
    const moved = env !== cur.team_id;
    // Changement d'environnement sans nouveaux critères : les critères actuels doivent valoir dans le nouveau.
    const criteria = p.criteria ?? (moved ? effective(db, uid, criteriaOf(cur.criteria), cur.team_id).criteria : null);
    if (criteria) checkEnv(db, uid, env, criteria);
    const name = p.name ?? cur.name;
    if ((p.name !== undefined || moved) && sameName(uid, env, name, id)) throw new HttpError(409, "Vous avez déjà un filtre de ce nom ici");
    const isDefault = p.isDefault === undefined ? !!cur.is_default : p.isDefault;
    tx(db, () => {
      if (moved && full(uid, env)) throw new HttpError(409, TOO_MANY);
      if (isDefault) db.prepare("UPDATE task_filters SET is_default = 0 WHERE user_id = ? AND team_id IS ? AND id <> ?").run(uid, env, id);
      db.prepare("UPDATE task_filters SET team_id = ?, name = ?, criteria = ?, is_default = ?, updated_at = ? WHERE id = ? AND user_id = ?").run(
        env, name, criteria ? JSON.stringify({ ...criteria, teamId: null }) : cur.criteria, isDefault ? 1 : 0, now(), id, uid,
      );
    });
    return present(db, uid, one(uid, id));
  });

  app.delete("/api/task-filters/:id", async (req, reply) => {
    const uid = req.user!.id;
    const id = IdParam(req.params);
    if (!Number(db.prepare("DELETE FROM task_filters WHERE id = ? AND user_id = ?").run(id, uid).changes)) throw new HttpError(404, "Filtre introuvable");
    return noContent(reply);
  });
}
