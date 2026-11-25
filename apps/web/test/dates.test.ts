import { describe, expect, it } from "vitest";
import { isOffDay, monthGrid, startOfWeek, weekColumns, weekDays } from "../src/lib/dates";

const ALL = { firstDayOfWeek: 1, nonWorkingDays: [6, 7], workdaysOnly: false };
const WD = { ...ALL, workdaysOnly: true };
import { loadLevel } from "../src/lib/load";

describe("vue semaine", () => {
  // 2026-11-18 est un mercredi.
  it("semaine civile, avec ou sans week-ends", () => {
    expect(weekDays("2026-11-18", "lundi", ALL)).toEqual(["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22"]);
    expect(weekDays("2026-11-18", "lundi", WD)).toEqual(["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20"]);
  });
  it("aujourd'hui en premier : mer, jeu, ven, lun, mar sans les week-ends", () => {
    expect(weekDays("2026-11-18", "jour", WD)).toEqual(["2026-11-18", "2026-11-19", "2026-11-20", "2026-11-23", "2026-11-24"]);
    expect(weekDays("2026-11-18", "jour", ALL)).toHaveLength(7);
  });
  it("jour J en 2e ou 3e colonne ; un lundi sans week-ends commence au vendredi", () => {
    expect(weekDays("2026-11-18", "jour", WD, 1)[0]).toBe("2026-11-17");
    expect(weekDays("2026-11-18", "jour", WD, 2)).toEqual(["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20"]);
    expect(weekDays("2026-11-23", "jour", WD, 1)).toEqual(["2026-11-20", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26"]);
  });
  it("position bornée au nombre de colonnes", () => {
    expect(weekDays("2026-11-18", "jour", WD, 6).at(-1)).toBe("2026-11-18");
  });
  it("un samedi masqué cède la place au lundi suivant", () => {
    expect(weekDays("2026-11-21", "jour", WD)[0]).toBe("2026-11-23");
  });
});

describe("semaine réglable (premier jour, jours non travaillés)", () => {
  it("semaine commençant le samedi", () => {
    const p = { ...ALL, firstDayOfWeek: 6 };
    expect(startOfWeek("2026-11-18", 6)).toBe("2026-11-14");
    expect(startOfWeek("2026-11-21", 6)).toBe("2026-11-21");
    expect(weekDays("2026-11-18", "lundi", p)).toEqual(["2026-11-14", "2026-11-15", "2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20"]);
    expect(monthGrid("2026-11-18", 6)[0]![0]).toBe("2026-10-31");
    expect(monthGrid("2026-11-18")[0]![0]).toBe("2026-10-26");
  });
  it("vendredi-samedi non travaillés : dimanche → jeudi en jours ouvrables seulement", () => {
    const p = { firstDayOfWeek: 7, nonWorkingDays: [5, 6], workdaysOnly: true };
    expect(isOffDay("2026-11-20", p)).toBe(true);
    expect(isOffDay("2026-11-22", p)).toBe(false);
    expect(weekColumns(p)).toBe(5);
    expect(weekDays("2026-11-18", "lundi", p)).toEqual(["2026-11-15", "2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19"]);
    // Fenêtre glissante : un vendredi masqué cède la place au dimanche.
    expect(weekDays("2026-11-20", "jour", p)[0]).toBe("2026-11-22");
  });
  it("sans jour non travaillé : 7 colonnes même en jours ouvrables seulement", () => {
    expect(weekDays("2026-11-18", "jour", { ...WD, nonWorkingDays: [] })).toHaveLength(7);
  });
});

describe("charge de la journée", () => {
  it("vert → bordeaux, surcharge au-delà de 8 h ou de 90 %", () => {
    expect(loadLevel(120, 600).label).toBe("léger");
    expect(loadLevel(480, 600)).toMatchObject({ label: "chargé", overloaded: false });
    expect(loadLevel(570, 600)).toMatchObject({ label: "très chargé", overloaded: true });
    expect(loadLevel(490, 720).overloaded).toBe(true);
  });
});
