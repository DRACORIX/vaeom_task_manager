import type { Absence, Task } from "@vaeom/shared";
import { describe, expect, it } from "vitest";
import { durationOf, placeAt, snap, warningsFor } from "../src/lib/planning";

const task = (x: Partial<Task>) => ({ id: 1, title: "T", date: "2026-12-01", startTime: null, endTime: null, status: "a_faire", cancelled: false, ...x }) as Task;
const abs = (x: Partial<Absence>) => ({ id: 1, userId: 7, userName: "Anne", mine: false, type: null, startDate: "2026-12-01", endDate: "2026-12-01", period: "journee", note: "", reasonTeams: [], reasonUsers: [], ...x }) as Absence;

describe("aide au placement", () => {
  it("durée conservée : créneau actuel, sinon estimation, sinon 1 h ; borné à la journée", () => {
    expect(durationOf({ startTime: "09:00", endTime: "10:30" })).toBe(90);
    expect(durationOf({ estimateMinutes: 45 })).toBe(45);
    expect(durationOf({})).toBe(60);
    expect(placeAt("2026-12-02", "14:00", { startTime: "09:00", endTime: "10:30" })).toEqual({ date: "2026-12-02", startTime: "14:00", endTime: "15:30" });
    expect(placeAt("2026-12-02", "23:30", {})).toEqual({ date: "2026-12-02", startTime: "23:30", endTime: "23:59" });
    expect(placeAt("2026-12-02", null, { startTime: "09:00", endTime: "10:00" })).toEqual({ date: "2026-12-02", startTime: null, endTime: null });
    expect([snap(67), snap(-5), snap(2000)]).toEqual([60, 0, 1425]);
  });

  it("avertissements : chevauchement (hors elle-même, faites, annulées), absence, férié, non travaillé, passé", () => {
    const tasks = [
      task({ id: 2, title: "Réunion", startTime: "10:00", endTime: "11:00" }),
      task({ id: 3, title: "Faite", startTime: "10:00", endTime: "11:00", status: "fait" }),
      task({ id: 4, title: "Moi", startTime: "10:00", endTime: "11:00" }),
      task({ id: 5, title: "Contiguë", startTime: "11:00", endTime: "12:00" }),
    ];
    const slot = { date: "2026-12-01", startTime: "10:30", endTime: "11:00" };
    expect(warningsFor(slot, { tasks, exceptId: 4 }).map((w) => w.text)).toEqual(["Chevauche « Réunion » (10:00–11:00)"]);
    expect(warningsFor({ ...slot, startTime: null, endTime: null }, { tasks })).toEqual([]);
    expect(warningsFor(slot, { tasks: [], absences: [abs({ period: "apres_midi" })] })).toEqual([]);
    expect(warningsFor(slot, { tasks: [], absences: [abs({})], people: [9] })).toEqual([]);
    expect(warningsFor(slot, { tasks: [], absences: [abs({})] }).map((w) => w.kind)).toEqual(["absence"]);
    expect(warningsFor(slot, { tasks: [], holidays: [{ date: "2026-12-01", id: "x", label: "Fête" }], isOff: () => true, today: "2026-12-05" }).map((w) => w.kind)).toEqual(["ferie", "passe"]);
    expect(warningsFor(slot, { tasks: [], isOff: () => true }).map((w) => w.kind)).toEqual(["non_travaille"]);
  });
});
