import { PERM, TEAM_PERMS } from "@vaeom/shared";
import { describe, expect, it } from "vitest";
import { permDiff, togglePerm } from "../src/components/PermsReview";

describe("brouillon de droits", () => {
  it("récapitulatif : droits ajoutés et retirés, libellés exacts (« Gérer les étiquettes » compris)", () => {
    const before = PERM.voir | PERM.supprimer;
    const after = PERM.voir | PERM.modifier | PERM.etiquettes;
    expect(permDiff(before, after, TEAM_PERMS)).toEqual({ added: ["Modifier", "Gérer les étiquettes"], removed: ["Supprimer, annuler, archiver (tâches des autres)"] });
    expect(permDiff(after, after, TEAM_PERMS)).toEqual({ added: [], removed: [] });
  });

  it("bascule : tout droit implique « voir » ; retirer « voir » seul ne laisse rien", () => {
    expect(togglePerm(0, PERM.etiquettes)).toBe(PERM.voir | PERM.etiquettes);
    expect(togglePerm(PERM.voir | PERM.etiquettes, PERM.etiquettes)).toBe(PERM.voir);
    expect(togglePerm(PERM.voir, PERM.voir)).toBe(0);
  });
});
