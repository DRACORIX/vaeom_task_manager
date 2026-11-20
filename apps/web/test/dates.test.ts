import { describe, expect, it } from "vitest";
import { weekDays } from "../src/lib/dates";
import { loadLevel } from "../src/lib/load";

describe("vue semaine", () => {
  // 2026-11-18 est un mercredi.
  it("semaine civile, avec ou sans week-ends", () => {
    expect(weekDays("2026-11-18", "lundi", true)).toEqual(["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22"]);
    expect(weekDays("2026-11-18", "lundi", false)).toEqual(["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20"]);
  });
  it("aujourd'hui en premier : mer, jeu, ven, lun, mar sans les week-ends", () => {
    expect(weekDays("2026-11-18", "jour", false)).toEqual(["2026-11-18", "2026-11-19", "2026-11-20", "2026-11-23", "2026-11-24"]);
    expect(weekDays("2026-11-18", "jour", true)).toHaveLength(7);
  });
  it("jour J en 2e ou 3e colonne ; un lundi sans week-ends commence au vendredi", () => {
    expect(weekDays("2026-11-18", "jour", false, 1)[0]).toBe("2026-11-17");
    expect(weekDays("2026-11-18", "jour", false, 2)).toEqual(["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20"]);
    expect(weekDays("2026-11-23", "jour", false, 1)).toEqual(["2026-11-20", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26"]);
  });
  it("position bornée au nombre de colonnes", () => {
    expect(weekDays("2026-11-18", "jour", false, 6).at(-1)).toBe("2026-11-18");
  });
  it("un samedi masqué cède la place au lundi suivant", () => {
    expect(weekDays("2026-11-21", "jour", false)[0]).toBe("2026-11-23");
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
