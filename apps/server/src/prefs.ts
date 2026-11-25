import type { FastifyInstance } from "fastify";
import { DEFAULT_PREFS, Preferences, PreferencesPatch } from "@vaeom/shared";
import { type Db, now } from "./db.js";
import { HttpError, parse } from "./http.js";

/** Préférences lues : valeur stockée validée, sinon valeurs par défaut (une donnée corrompue ne casse rien). */
export function prefsOf(db: Db, userId: number): Preferences {
  const row = db.prepare("SELECT data FROM user_prefs WHERE user_id=?").get(userId) as { data: string } | undefined;
  if (!row) return DEFAULT_PREFS;
  try {
    const stored = JSON.parse(row.data) as Record<string, unknown>;
    // v0.3.0 : « veille » est devenu jour + colonne 2.
    if (stored.weekStart === "veille") Object.assign(stored, { weekStart: "jour", todayIndex: 1 });
    // v0.16.0 : « afficher les week-ends » devient « jours ouvrables seulement » (jours non travaillés réglables, samedi-dimanche par défaut).
    if ("weekends" in stored) {
      if (stored.workdaysOnly === undefined) stored.workdaysOnly = stored.weekends === false;
      delete stored.weekends;
    }
    const r = Preferences.safeParse({ ...DEFAULT_PREFS, ...stored });
    return r.success ? r.data : DEFAULT_PREFS;
  } catch {
    return DEFAULT_PREFS;
  }
}

/**
 * Ancienne clé « weekends » (« afficher les week-ends », avant v0.16.0) envoyée par un onglet resté ouvert pendant la mise
 * à jour : acceptée si c'est un booléen, convertie (false -> workdaysOnly true, true -> false) sauf si workdaysOnly est aussi
 * donné, puis retirée ; jamais enregistrée. Tout autre champ inconnu reste refusé (schéma strict).
 */
function legacyPatch(body: unknown): unknown {
  if (!body || typeof body !== "object" || Array.isArray(body) || !Object.hasOwn(body, "weekends")) return body;
  const { weekends, ...rest } = body as Record<string, unknown>;
  if (typeof weekends !== "boolean") throw new HttpError(400, "weekends : valeur booléenne attendue");
  return rest.workdaysOnly === undefined ? { ...rest, workdaysOnly: !weekends } : rest;
}

export async function prefsRoutes(app: FastifyInstance, db: Db) {
  app.get("/api/auth/preferences", async (req) => prefsOf(db, req.user!.id));

  // Modification partielle : fusion avec l'existant puis validation complète (cohérence début/fin de journée).
  app.patch("/api/auth/preferences", async (req) => {
    const patch = parse(PreferencesPatch, legacyPatch(req.body));
    const merged = Preferences.safeParse({ ...prefsOf(db, req.user!.id), ...patch });
    if (!merged.success) throw new HttpError(400, merged.error.issues[0]?.message ?? "Préférences invalides");
    const data = { ...merged.data, savedColors: [...new Set(merged.data.savedColors)] };
    db.prepare("INSERT INTO user_prefs(user_id,data,updated_at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at")
      .run(req.user!.id, JSON.stringify(data), now());
    return data;
  });
}
