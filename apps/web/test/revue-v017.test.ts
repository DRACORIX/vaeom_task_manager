import { ChecklistItemInput } from "@vaeom/shared";
import { describe, expect, it } from "vitest";
import { checklistPayload } from "../src/components/ChecklistEditor";
import { LABELS } from "../src/pages/Audit";

/** Correctifs de la revue de sécurité de la v0.17.0, côté interface. */

describe("liste envoyée par la fenêtre de tâche", () => {
  const loaded = [{ id: 1, text: "a", done: false }, { id: 2, text: "b", done: true }];

  it("done n'est envoyé pour un élément existant que si la coche a changé dans la fenêtre", () => {
    // Seul « b » est renommé : aucune coche envoyée (celle de « a », posée ailleurs entre-temps, est gardée par le serveur).
    expect(checklistPayload([{ id: 1, text: "a", done: false }, { id: 2, text: " b renommé ", done: true }], loaded))
      .toEqual([{ id: 1, text: "a" }, { id: 2, text: "b renommé" }]);
    // Coches changées ici : envoyées, dans les deux sens.
    expect(checklistPayload([{ id: 1, text: "a", done: true }, { id: 2, text: "b", done: false }], loaded))
      .toEqual([{ id: 1, text: "a", done: true }, { id: 2, text: "b", done: false }]);
    // Nouvel élément : done toujours envoyé.
    expect(checklistPayload([{ text: "c" }, { text: "d", done: true }], loaded)).toEqual([{ text: "c", done: false }, { text: "d", done: true }]);
  });

  it("liste inchangée : même charge que la liste chargée (rien n'est envoyé) ; charge acceptée par le schéma partagé", () => {
    const same = checklistPayload(loaded, loaded);
    expect(same).toEqual([{ id: 1, text: "a" }, { id: 2, text: "b" }]);
    for (const it of same) expect(ChecklistItemInput.parse(it)).toEqual(it); // done reste absent : pas de « false » par défaut
  });
});

describe("page Journal : libellés lisibles", () => {
  it("nouvelles actions d'audit de la v0.17.0", () => {
    for (const code of ["tache.liste_modifiee", "tache.liste_cochee", "tache.liste_decochee", "tache.archivee", "journal.export", "equipe.droits_reprise"]) {
      expect(LABELS[code], code).toBeTruthy();
      expect(LABELS[code]).not.toContain(".");
    }
  });
});
