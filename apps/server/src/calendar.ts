import type { FastifyInstance } from "fastify";
import { CivilDate, HolidayConfig, holidaysBetween, legalHolidays } from "@vaeom/shared";
import { z } from "zod";
import { audit } from "./audit.js";
import type { Db } from "./db.js";
import { HttpError, parse } from "./http.js";
import { holidayConfig, setSetting, timezone } from "./settings.js";
import { isValidZone, todayIn } from "./time.js";

export async function calendarRoutes(app: FastifyInstance, db: Db) {
  // Contexte d'affichage : fuseau de l'instance et « aujourd'hui » dans ce fuseau (le navigateur peut être ailleurs).
  app.get("/api/calendar/context", async () => {
    const tz = timezone(db);
    return { timezone: tz, today: todayIn(tz), now: new Date().toISOString() };
  });

  app.get("/api/calendar/holidays", async (req) => {
    const q = parse(z.object({ from: CivilDate, to: CivilDate }), req.query);
    if (q.to < q.from || Number(q.to.slice(0, 4)) - Number(q.from.slice(0, 4)) > 2) throw new HttpError(400, "Période invalide (3 ans maximum)");
    return holidaysBetween(q.from, q.to, holidayConfig(db));
  });

  app.get("/api/admin/holidays", { config: { role: "admin" } }, async () => {
    const cfg = holidayConfig(db);
    const year = Number(todayIn(timezone(db)).slice(0, 4));
    // Catalogue des jours légaux (année en cours) pour cocher / décocher.
    return { config: cfg, catalog: legalHolidays(year, { country: "FR", alsaceMoselle: true }) };
  });

  app.put("/api/admin/holidays", { config: { role: "admin" } }, async (req) => {
    const cfg = parse(HolidayConfig, req.body);
    setSetting(db, "jours_feries", JSON.stringify(cfg));
    audit(db, req, "admin.jours_feries", `${cfg.country}${cfg.alsaceMoselle ? " + Alsace-Moselle" : ""}, ${cfg.disabled.length} désactivé(s), ${cfg.custom.length} personnalisé(s)`);
    return { config: cfg };
  });

  app.put("/api/admin/timezone", { config: { role: "admin" } }, async (req) => {
    const b = parse(z.object({ timezone: z.string().max(64) }).strict(), req.body);
    if (!isValidZone(b.timezone)) throw new HttpError(400, "Fuseau horaire inconnu");
    setSetting(db, "timezone", b.timezone);
    audit(db, req, "admin.fuseau", b.timezone);
    return { timezone: b.timezone };
  });
}
