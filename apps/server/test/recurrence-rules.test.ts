import { describe, expect, it } from "vitest";
import {
  DEFAULT_HOLIDAYS, MAX_OCCURRENCES, Recurrence, SeriesPreviewInput, TaskInput, dayNumber, fromDayNumber, holidaysBetween, isSeriesDate, isoWeekday,
  recurrenceDates, recurrenceProblem, recurrenceSummary, seriesUntil, type OffDay, type RecurrenceInput,
} from "@vaeom/shared";

const R = (r: RecurrenceInput) => Recurrence.parse(r);
const never = { type: "jamais" } as const;
const weekend: OffDay = (n) => isoWeekday(n) >= 6;
const fr = new Set(holidaysBetween("2026-01-01", "2028-12-31", DEFAULT_HOLIDAYS).map((h) => dayNumber(h.date)));
const workOff: OffDay = (n) => weekend(n) || fr.has(n);
const dates = (r: RecurrenceInput, start: string, to: string, o: { from?: string; max?: number; isOff?: OffDay } = {}) =>
  recurrenceDates(R(r), start, { to, max: o.max ?? 1000, ...o });

/** Référence naïve : chaque jour depuis le début, testé par la définition de la règle (sans saut de période). */
function brute(r: Recurrence, start: string, from: string, to: string, isOff: OffDay): string[] {
  const out: string[] = [];
  const s = dayNumber(start);
  const sy = Number(start.slice(0, 4));
  const sm = Number(start.slice(5, 7)) - 1;
  for (let d = s; d <= dayNumber(to); d++) {
    const iso = fromDayNumber(d);
    const y = Number(iso.slice(0, 4));
    const m = Number(iso.slice(5, 7)) - 1;
    const day = Number(iso.slice(8, 10));
    const len = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const monthIdx = (y - sy) * 12 + m - sm;
    let ok = false;
    if (r.freq === "jour") ok = (d - s) % r.interval === 0 && (!r.workdaysOnly || !isOff(d));
    else if (r.freq === "semaine") {
      const w = (d - isoWeekday(d) + 1 - (s - isoWeekday(s) + 1)) / 7;
      ok = w % r.interval === 0 && r.weekdays.includes(isoWeekday(d));
    } else if (r.freq === "an") {
      const sd = Number(start.slice(8, 10));
      ok = m === sm && (y - sy) % r.interval === 0 && day === Math.min(sd, len);
    } else if (monthIdx % r.interval === 0) {
      const mm = r.monthly;
      if (mm.mode === "jour") ok = day === Math.min(mm.day, len);
      else if (mm.mode === "rang") ok = isoWeekday(d) === mm.weekday && (mm.nth === -1 ? day + 7 > len : Math.ceil(day / 7) === mm.nth);
      else {
        const days = Array.from({ length: len }, (_, i) => d - day + 1 + i).filter((x) => !isOff(x));
        ok = d === (mm.which === "premier" ? days[0] : days.at(-1));
      }
    }
    if (ok && iso >= from) out.push(iso);
  }
  return out;
}

describe("règles de récurrence : calcul des dates", () => {
  it("quotidien : intervalle, jours ouvrés (week-end et fériés sautés, pas décalés)", () => {
    expect(dates({ freq: "jour", interval: 1, end: never }, "2026-12-30", "2027-01-03")).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]);
    expect(dates({ freq: "jour", interval: 2, end: never }, "2026-12-30", "2027-01-05")).toEqual(["2026-12-30", "2027-01-01", "2027-01-03", "2027-01-05"]);
    // 1er janvier férié, 2-3 week-end.
    expect(dates({ freq: "jour", interval: 1, workdaysOnly: true, end: never }, "2026-12-30", "2027-01-05", { isOff: workOff })).toEqual(["2026-12-30", "2026-12-31", "2027-01-04", "2027-01-05"]);
  });

  it("hebdomadaire : mardi et jeudi, du lundi au vendredi, toutes les 2 semaines ancrées sur la semaine de début", () => {
    // Début un mercredi : le mardi de cette semaine est avant le début, donc exclu.
    expect(dates({ freq: "semaine", interval: 1, weekdays: [4, 2], end: never }, "2026-12-02", "2026-12-15")).toEqual(["2026-12-03", "2026-12-08", "2026-12-10", "2026-12-15"]);
    expect(dates({ freq: "semaine", interval: 1, weekdays: [1, 2, 3, 4, 5], end: never }, "2026-12-04", "2026-12-09")).toEqual(["2026-12-04", "2026-12-07", "2026-12-08", "2026-12-09"]);
    expect(dates({ freq: "semaine", interval: 2, weekdays: [1], end: never }, "2026-12-02", "2027-01-05")).toEqual(["2026-12-14", "2026-12-28"]);
  });

  it("mensuel : le 31 devient le dernier jour d'un mois plus court ; le 1er", () => {
    expect(dates({ freq: "mois", interval: 1, monthly: { mode: "jour", day: 31 }, end: never }, "2027-01-31", "2027-05-31")).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31"]);
    expect(dates({ freq: "mois", interval: 1, monthly: { mode: "jour", day: 31 }, end: never }, "2028-01-31", "2028-02-29")).toEqual(["2028-01-31", "2028-02-29"]);
    expect(dates({ freq: "mois", interval: 3, monthly: { mode: "jour", day: 1 }, end: never }, "2026-12-01", "2027-12-31")).toEqual(["2026-12-01", "2027-03-01", "2027-06-01", "2027-09-01", "2027-12-01"]);
    // Début après le jour choisi : le premier mois est sauté.
    expect(dates({ freq: "mois", interval: 1, monthly: { mode: "jour", day: 1 }, end: never }, "2026-12-15", "2027-02-01")).toEqual(["2027-01-01", "2027-02-01"]);
  });

  it("mensuel : n-ième jour de semaine et dernier", () => {
    expect(dates({ freq: "mois", interval: 1, monthly: { mode: "rang", nth: 2, weekday: 2 }, end: never }, "2027-01-01", "2027-03-31")).toEqual(["2027-01-12", "2027-02-09", "2027-03-09"]);
    expect(dates({ freq: "mois", interval: 1, monthly: { mode: "rang", nth: -1, weekday: 5 }, end: never }, "2027-01-01", "2027-03-31")).toEqual(["2027-01-29", "2027-02-26", "2027-03-26"]);
    expect(dates({ freq: "mois", interval: 1, monthly: { mode: "rang", nth: 4, weekday: 7 }, end: never }, "2027-02-01", "2027-02-28")).toEqual(["2027-02-28"]);
  });

  it("mensuel : premier et dernier jour ouvré (fériés compris)", () => {
    // 1er janvier 2027 (vendredi) férié, 2-3 week-end → lundi 4.
    expect(dates({ freq: "mois", interval: 1, monthly: { mode: "ouvre", which: "premier" }, end: never }, "2027-01-01", "2027-02-28", { isOff: workOff })).toEqual(["2027-01-04", "2027-02-01"]);
    // 31 juillet 2027 = samedi → vendredi 30 ; 31 octobre 2027 = dimanche → vendredi 29.
    expect(dates({ freq: "mois", interval: 1, monthly: { mode: "ouvre", which: "dernier" }, end: never }, "2027-07-01", "2027-10-31", { isOff: workOff })).toEqual(["2027-07-30", "2027-08-31", "2027-09-30", "2027-10-29"]);
    // Le premier jour ouvré d'un mois dont le 1er (férié) est juste avant `from` : la période n'est pas manquée.
    expect(dates({ freq: "mois", interval: 1, monthly: { mode: "ouvre", which: "premier" }, end: never }, "2026-12-01", "2027-01-10", { from: "2027-01-02", isOff: workOff })).toEqual(["2027-01-04"]);
  });

  it("annuel : même jour ; le 29 février devient le 28 hors année bissextile", () => {
    expect(dates({ freq: "an", interval: 1, end: never }, "2028-02-29", "2032-03-01")).toEqual(["2028-02-29", "2029-02-28", "2030-02-28", "2031-02-28", "2032-02-29"]);
    expect(dates({ freq: "an", interval: 2, end: never }, "2026-07-14", "2031-01-01")).toEqual(["2026-07-14", "2028-07-14", "2030-07-14"]);
  });

  it("saut direct à la période utile : identique à un parcours jour par jour, pour des règles variées", () => {
    const rules: RecurrenceInput[] = [
      { freq: "jour", interval: 3, end: never },
      { freq: "jour", interval: 2, workdaysOnly: true, end: never },
      { freq: "semaine", interval: 3, weekdays: [1, 5, 7], end: never },
      { freq: "semaine", interval: 1, weekdays: [6], end: never },
      { freq: "mois", interval: 2, monthly: { mode: "jour", day: 30 }, end: never },
      { freq: "mois", interval: 5, monthly: { mode: "rang", nth: 3, weekday: 3 }, end: never },
      { freq: "mois", interval: 1, monthly: { mode: "rang", nth: -1, weekday: 1 }, end: never },
      { freq: "mois", interval: 1, monthly: { mode: "ouvre", which: "premier" }, end: never },
      { freq: "mois", interval: 4, monthly: { mode: "ouvre", which: "dernier" }, end: never },
      { freq: "an", interval: 3, end: never },
    ];
    for (const raw of rules) {
      for (const [start, from] of [["2026-01-31", "2026-01-31"], ["2026-03-17", "2027-05-02"], ["2026-11-29", "2028-02-28"]] as const) {
        const r = R(raw);
        const got = recurrenceDates(r, start, { from, to: "2028-12-31", max: 1000, isOff: workOff });
        expect(got, JSON.stringify({ raw, start, from })).toEqual(brute(r, start, from, "2028-12-31", workOff));
      }
    }
  });

  it("bornes : max respecté, aucune date si rien ne convient (sans boucle infinie), dates bornées à 2199", () => {
    expect(dates({ freq: "jour", interval: 1, end: never }, "2026-01-01", "2199-12-31", { max: 7 })).toHaveLength(7);
    // Tous les 7 jours depuis un samedi, jours ouvrés seulement : jamais. Parcours borné jusqu'en 2199.
    const t = performance.now();
    expect(dates({ freq: "jour", interval: 7, workdaysOnly: true, end: never }, "2026-12-05", "2199-12-31", { isOff: weekend })).toEqual([]);
    expect(performance.now() - t).toBeLessThan(500);
    expect(dates({ freq: "jour", interval: 1, end: never }, "2199-12-30", "9999-12-31")).toEqual(["2199-12-30", "2199-12-31"]);
    expect(dates({ freq: "jour", interval: 1, end: never }, "2026-01-01", "2026-12-31", { max: 0 })).toEqual([]);
  });

  it("fin : jusqu'au, après N fois (date de la N-ième occurrence), jamais", () => {
    expect(seriesUntil(R({ freq: "semaine", interval: 1, weekdays: [2, 4], end: { type: "nombre", count: 5 } }), "2026-12-01")).toBe("2026-12-15");
    expect(seriesUntil(R({ freq: "jour", interval: 1, end: { type: "date", until: "2027-01-31" } }), "2026-12-01")).toBe("2027-01-31");
    expect(seriesUntil(R({ freq: "jour", interval: 1, end: never }), "2026-12-01")).toBeNull();
    expect(seriesUntil(R({ freq: "jour", interval: 1, workdaysOnly: true, end: { type: "nombre", count: 3 } }), "2026-12-31", workOff)).toBe("2027-01-05");
    expect(seriesUntil(R({ freq: "an", interval: 10, end: { type: "nombre", count: MAX_OCCURRENCES } }), "2026-01-01")).toBe("2196-01-01");
  });

  it("dates civiles : pas de dérive (numéros de jour en UTC pur), dates impossibles refusées", () => {
    for (const d of ["2027-03-28", "2027-10-31", "2026-12-31", "2028-02-29"]) expect(fromDayNumber(dayNumber(d))).toBe(d);
    expect(isSeriesDate("2026-02-30")).toBe(false);
    expect(isSeriesDate("2027-02-29")).toBe(false);
    expect(isSeriesDate("1999-12-31")).toBe(false);
    expect(isSeriesDate("2200-01-01")).toBe(false);
    expect(isoWeekday(dayNumber("2026-11-26"))).toBe(4); // jeudi
  });
});

describe("règles de récurrence : schéma strict", () => {
  const bad: unknown[] = [
    { freq: "jour", interval: 0, end: never },
    { freq: "jour", interval: 32, end: never },
    { freq: "jour", interval: 1.5, end: never },
    { freq: "semaine", interval: 53, weekdays: [1], end: never },
    { freq: "semaine", interval: 1, weekdays: [], end: never },
    { freq: "semaine", interval: 1, weekdays: [0], end: never },
    { freq: "semaine", interval: 1, weekdays: [8], end: never },
    { freq: "semaine", interval: 1, weekdays: [1, 1], end: never },
    { freq: "semaine", interval: 1, weekdays: Array(1000).fill(1), end: never },
    { freq: "mois", interval: 13, monthly: { mode: "jour", day: 1 }, end: never },
    { freq: "mois", interval: 1, monthly: { mode: "jour", day: 32 }, end: never },
    { freq: "mois", interval: 1, monthly: { mode: "jour", day: 0 }, end: never },
    { freq: "mois", interval: 1, monthly: { mode: "rang", nth: 5, weekday: 1 }, end: never },
    { freq: "mois", interval: 1, monthly: { mode: "rang", nth: 0, weekday: 1 }, end: never },
    { freq: "mois", interval: 1, monthly: { mode: "ouvre", which: "milieu" }, end: never },
    { freq: "mois", interval: 1, end: never },
    { freq: "an", interval: 11, end: never },
    { freq: "heure", interval: 1, end: never },
    { freq: "jour", interval: 1, end: { type: "nombre", count: 1001 } },
    { freq: "jour", interval: 1, end: { type: "nombre", count: 0 } },
    { freq: "jour", interval: 1, end: { type: "date", until: "2026-02-30" } },
    { freq: "jour", interval: 1, end: { type: "date", until: "31/12/2026" } },
    { freq: "jour", interval: 1, end: { type: "jamais", count: 3 } },
    { freq: "jour", interval: 1, end: never, rrule: "FREQ=SECONDLY" },
    { freq: "jour", interval: 1, workdaysOnly: "oui", end: never },
    { freq: "semaine", interval: 1, weekdays: [1], workdaysOnly: true, end: never },
    "FREQ=DAILY;INTERVAL=1",
    null,
    { freq: "jour", interval: 1 },
  ];
  it.each(bad.map((b, i) => [i, b]))("refusée (%i)", (_i, b) => {
    expect(Recurrence.safeParse(b).success).toBe(false);
  });

  it("acceptée et normalisée (jours triés) ; création : récurrence sans date refusée", () => {
    expect(R({ freq: "semaine", interval: 1, weekdays: [4, 2], end: never })).toMatchObject({ weekdays: [2, 4] });
    expect(R({ freq: "jour", interval: 1, end: never })).toMatchObject({ workdaysOnly: false });
    expect(TaskInput.safeParse({ title: "x", recurrence: { freq: "jour", interval: 1, end: never } }).success).toBe(false);
    expect(TaskInput.safeParse({ title: "x", date: "2026-12-01", recurrence: { freq: "jour", interval: 1, end: never } }).success).toBe(true);
    expect(SeriesPreviewInput.safeParse({ date: "2026-12-01", recurrence: { freq: "jour", interval: 1, end: never }, extra: 1 }).success).toBe(false);
    expect(recurrenceProblem(R({ freq: "jour", interval: 1, end: { type: "date", until: "2026-11-30" } }), "2026-12-01")).toMatch(/suivre/);
    expect(recurrenceProblem(R({ freq: "jour", interval: 1, end: never }), "2026-02-31")).toMatch(/date/);
  });
});

describe("règles de récurrence : résumé en français", () => {
  const S = (r: RecurrenceInput, start?: string) => recurrenceSummary(R(r), start);
  it.each([
    [{ freq: "jour", interval: 1, end: never }, "Tous les jours"],
    [{ freq: "jour", interval: 1, workdaysOnly: true, end: never }, "Tous les jours ouvrés"],
    [{ freq: "jour", interval: 3, end: { type: "nombre", count: 10 } }, "Tous les 3 jours, 10 fois"],
    [{ freq: "semaine", interval: 1, weekdays: [4, 2], end: { type: "date", until: "2026-12-31" } }, "Toutes les semaines le mardi et le jeudi, jusqu'au 31/12/2026"],
    [{ freq: "semaine", interval: 1, weekdays: [1, 2, 3, 4, 5], end: never }, "Toutes les semaines du lundi au vendredi"],
    [{ freq: "semaine", interval: 2, weekdays: [1, 3, 5], end: never }, "Toutes les 2 semaines le lundi, le mercredi et le vendredi"],
    [{ freq: "mois", interval: 1, monthly: { mode: "jour", day: 1 }, end: never }, "Tous les mois le 1er"],
    [{ freq: "mois", interval: 1, monthly: { mode: "jour", day: 31 }, end: never }, "Tous les mois le 31 (ou le dernier jour du mois)"],
    [{ freq: "mois", interval: 3, monthly: { mode: "rang", nth: 2, weekday: 2 }, end: never }, "Tous les 3 mois le deuxième mardi"],
    [{ freq: "mois", interval: 1, monthly: { mode: "rang", nth: -1, weekday: 5 }, end: never }, "Tous les mois le dernier vendredi"],
    [{ freq: "mois", interval: 1, monthly: { mode: "ouvre", which: "premier" }, end: never }, "Tous les mois le premier jour ouvré"],
  ] as [RecurrenceInput, string][])("%j → %s", (r, text) => expect(S(r)).toBe(text));
  it("annuel : jour et mois de la date de début", () => {
    expect(S({ freq: "an", interval: 1, end: never }, "2027-07-14")).toBe("Tous les ans le 14 juillet");
    expect(S({ freq: "an", interval: 2, end: never }, "2027-03-01")).toBe("Tous les 2 ans le 1er mars");
  });
});
