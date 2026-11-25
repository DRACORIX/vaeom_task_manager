import type { Task } from "@vaeom/shared";
import { describe, expect, it } from "vitest";
import { matchesLabel, matchesSearch } from "../src/components/TaskFilters";

const task = (o: Partial<Task>) => ({ title: "", description: "", labels: [], ...o }) as unknown as Task;
const label = (id: number, name: string) => ({ id, name }) as unknown as Task["labels"][number];

describe("recherche dans les tâches", () => {
  const t = task({ title: "Préparer l'Été", description: "Réserver la salle (2e étage)", labels: [label(1, "Réunion")] });
  it("insensible à la casse et aux accents", () => {
    expect(matchesSearch(t, "ete")).toBe(true);
    expect(matchesSearch(t, "PREPARER")).toBe(true);
    expect(matchesSearch(t, "réunion")).toBe(true);
  });
  it("cherche dans le titre, les notes et les étiquettes ; chaque mot doit apparaître", () => {
    expect(matchesSearch(t, "salle reunion")).toBe(true);
    expect(matchesSearch(t, "salle cuisine")).toBe(false);
    expect(matchesSearch(t, "   ")).toBe(true);
  });
  it("texte brut, jamais une expression régulière", () => {
    expect(matchesSearch(t, "(2e")).toBe(true);
    expect(matchesSearch(t, ".*")).toBe(false);
    expect(matchesSearch(t, "[")).toBe(false);
  });
});

describe("filtre par catégorie", () => {
  const a = task({ labels: [label(3, "Client")] });
  const b = task({});
  it("toutes, sans étiquette ou une étiquette précise", () => {
    expect(matchesLabel(a, "toutes") && matchesLabel(b, "toutes")).toBe(true);
    expect(matchesLabel(a, "sans")).toBe(false);
    expect(matchesLabel(b, "sans")).toBe(true);
    expect(matchesLabel(a, "3")).toBe(true);
    expect(matchesLabel(b, "3")).toBe(false);
  });
});
