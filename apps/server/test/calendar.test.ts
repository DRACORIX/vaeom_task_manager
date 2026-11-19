import { DEFAULT_HOLIDAYS, easter, holidaysBetween, legalHolidays } from "@vaeom/shared";
import { describe, expect, it } from "vitest";
import { toInstant, toLocal } from "../src/time.js";
import { auth, createUser, makeApp, setupAdmin } from "./helpers.js";

describe("jours fériés", () => {
  it("Pâques connues (2024 à 2028)", () => {
    expect(["2024", "2025", "2026", "2027", "2028"].map((y) => easter(Number(y)).toISOString().slice(0, 10))).toEqual([
      "2024-03-31", "2025-04-20", "2026-04-05", "2027-03-28", "2028-04-16",
    ]);
  });

  it("France 2027 : 11 jours, fêtes mobiles correctes ; Alsace-Moselle : 13", () => {
    const l = legalHolidays(2027, { country: "FR", alsaceMoselle: false });
    expect(l).toHaveLength(11);
    expect(Object.fromEntries(l.map((h) => [h.id, h.date]))).toMatchObject({ "lundi-de-paques": "2027-03-29", ascension: "2027-05-06", "lundi-de-pentecote": "2027-05-17" });
    expect(legalHolidays(2027, { country: "FR", alsaceMoselle: true })).toHaveLength(13);
    expect(legalHolidays(2027, { country: "aucun", alsaceMoselle: false })).toEqual([]);
  });

  it("jours désactivés et jours personnalisés", () => {
    const cfg = { ...DEFAULT_HOLIDAYS, disabled: ["lundi-de-pentecote"], custom: [{ date: "2027-12-24", label: "Fermeture" }] };
    const l = holidaysBetween("2027-05-01", "2027-12-31", cfg);
    expect(l.find((h) => h.id === "lundi-de-pentecote")).toBeUndefined();
    expect(l.at(-1)).toEqual({ date: "2027-12-25", id: "noel", label: "Noël" });
    expect(l.find((h) => h.custom)).toEqual({ date: "2027-12-24", id: "perso-2027-12-24", label: "Fermeture", custom: true });
  });

  it("API : config admin, lecture pour tous, utilisateur standard refusé en écriture", async () => {
    const { app, db } = await makeApp();
    const admin = await setupAdmin(app);
    const u = await createUser(app, db, "u1");
    const cfg = { country: "FR", alsaceMoselle: true, disabled: [], custom: [{ date: "2027-08-16", label: "Pont" }] };
    expect((await app.inject({ method: "PUT", url: "/api/admin/holidays", headers: auth(u), payload: cfg })).statusCode).toBe(403);
    expect((await app.inject({ method: "PUT", url: "/api/admin/holidays", headers: auth(admin), payload: cfg })).statusCode).toBe(200);
    const l = (await app.inject({ url: "/api/calendar/holidays?from=2027-08-01&to=2027-12-31", headers: auth(u) })).json();
    expect(l.map((h: { id: string }) => h.id)).toEqual(["assomption", "perso-2027-08-16", "toussaint", "armistice-1918", "noel", "saint-etienne"]);
    expect((await app.inject({ url: "/api/calendar/holidays?from=2020-01-01&to=2027-01-01", headers: auth(u) })).statusCode).toBe(400);
  });
});

// ADR-005 : UTC en base, heure murale stable au changement d'heure.
describe("fuseau horaire", () => {
  it("9 h à Paris reste 9 h de part et d'autre du changement d'heure", () => {
    expect(toInstant("2027-03-26", "09:00", "Europe/Paris")).toBe("2027-03-26T08:00:00Z");
    expect(toInstant("2027-03-29", "09:00", "Europe/Paris")).toBe("2027-03-29T07:00:00Z");
    expect(toLocal("2027-03-29T07:00:00Z", "Europe/Paris")).toEqual({ date: "2027-03-29", time: "09:00" });
  });

  it("heure inexistante (2 h 30 le 28 mars 2027) décalée à 3 h 30 ; hémisphère sud", () => {
    expect(toLocal(toInstant("2027-03-28", "02:30", "Europe/Paris"), "Europe/Paris").time).toBe("03:30");
    expect(toInstant("2027-01-15", "09:00", "Australia/Sydney")).toBe("2027-01-14T22:00:00Z");
  });

  it("tâche avec créneau : stockée en UTC, relue en heure locale ; fuseau modifiable par l'admin", async () => {
    const { app, db } = await makeApp();
    const admin = await setupAdmin(app);
    const r = await app.inject({ method: "POST", url: "/api/tasks", headers: auth(admin), payload: { title: "Réunion", date: "2027-07-01", startTime: "09:00", endTime: "10:30" } });
    expect(r.json()).toMatchObject({ date: "2027-07-01", startTime: "09:00", endTime: "10:30" });
    expect(db.prepare("SELECT start_at s, end_at e FROM tasks").get()).toEqual({ s: "2027-07-01T07:00:00Z", e: "2027-07-01T08:30:00Z" });
    expect((await app.inject({ method: "PUT", url: "/api/admin/timezone", headers: auth(admin), payload: { timezone: "Mars/Olympus" } })).statusCode).toBe(400);
    await app.inject({ method: "PUT", url: "/api/admin/timezone", headers: auth(admin), payload: { timezone: "Asia/Tokyo" } });
    expect((await app.inject({ url: "/api/tasks", headers: auth(admin) })).json()[0]).toMatchObject({ startTime: "16:00" });
  });

  it("créneau incohérent : 400 (fin avant début, heure sans date)", async () => {
    const { app } = await makeApp();
    const admin = await setupAdmin(app);
    const bad = [{ date: "2027-07-01", startTime: "10:00", endTime: "09:00" }, { startTime: "10:00", endTime: "11:00" }];
    for (const b of bad) expect((await app.inject({ method: "POST", url: "/api/tasks", headers: auth(admin), payload: { title: "x", ...b } })).statusCode).toBe(400);
  });

  it("plage de dates : seules les tâches de la période", async () => {
    const { app } = await makeApp();
    const admin = await setupAdmin(app);
    for (const date of ["2027-06-30", "2027-07-15", "2027-08-01", null]) await app.inject({ method: "POST", url: "/api/tasks", headers: auth(admin), payload: { title: String(date), date } });
    const l = (await app.inject({ url: "/api/tasks?from=2027-07-01&to=2027-07-31", headers: auth(admin) })).json();
    expect(l.map((t: { title: string }) => t.title)).toEqual(["2027-07-15"]);
  });
});
