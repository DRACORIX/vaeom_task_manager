// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LABELS } from "../src/pages/Audit";

/*
 * Libellés du journal : toute action d'audit écrite par le serveur doit avoir un libellé lisible dans la page Journal.
 * Une nouvelle action sans libellé fait échouer ce test (au lieu d'afficher un code technique à l'administrateur).
 */
describe("libellés du journal", () => {
  it("chaque action d'audit écrite par le serveur a un libellé lisible", () => {
    const dir = new URL("../../server/src/", import.meta.url);
    const actions = new Set<string>();
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".ts"))) {
      const src = readFileSync(new URL(f, dir), "utf8");
      // Appels audit(db, req, "a.b" …) / auditCli(db, "a.b" …), y compris les actions choisies par une condition.
      for (const call of src.matchAll(/audit(?:Cli)?\(([^;]*?)\);/gs)) {
        for (const m of call[1]!.matchAll(/["'`]([a-z]+\.[a-z_.]+)["'`]/g)) actions.add(m[1]!);
      }
      // Événements écrits directement dans le journal (journal.pertes…).
      for (const m of src.matchAll(/action: "([a-z]+\.[a-z_.]+)"/g)) actions.add(m[1]!);
    }
    // admin.compte_${…} : trois actions construites par le serveur.
    for (const a of ["admin.compte_desactive", "admin.compte_reactive", "admin.compte_deverrouille"]) actions.add(a);
    expect(actions.size).toBeGreaterThan(30);
    expect([...actions].filter((a) => !(a in LABELS))).toEqual([]);
  });
});
