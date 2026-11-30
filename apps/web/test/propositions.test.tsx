import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { RouterProvider, createMemoryRouter } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { ToastProvider } from "../src/components/Toast";
import Propositions, { REGISTRY } from "../src/propositions";
import { PROPOSALS, SLUG, TITLE } from "../src/propositions/centaines-de-taches";
import { makeFakeTasks } from "../src/propositions/donnees-fictives";
import { answerText, storageKey, suggestedLots } from "../src/propositions/kit";

const SRC = join(import.meta.dirname, "..", "src");
// Page chargée à la demande (lazy) : sous charge (suite complète), le premier affichage peut dépasser 1 s.
const slow = { timeout: 15_000 };
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]));

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("pages /propositions : développement uniquement", () => {
  it("main.tsx ne déclare la route que sous import.meta.env.DEV, par un import dynamique", () => {
    const main = readFileSync(join(SRC, "main.tsx"), "utf8").replace(/^\s*\/\/.*$/gm, ""); // sans les commentaires
    // La seule mention du dossier est l'import dynamique, dans la branche « vraie » du test DEV ; l'autre branche est vide.
    expect(main.match(/propositions/g)?.length).toBe(2); // chemin de la route + import()
    expect(main).toMatch(/const devRoutes = import\.meta\.env\.DEV\s*\?\s*\[\{ path: "\/propositions\/\*"[\s\S]*import\("\.\/propositions"\)[\s\S]*\]\s*:\s*\[\];/);
    expect(main).not.toMatch(/from\s+["']\.\/propositions/);
  });

  it("aucun autre fichier de l'application n'importe le dossier des propositions", () => {
    const outside = files(SRC).filter((f) => !f.includes(join("src", "propositions")) && !f.endsWith("main.tsx") && /\.(tsx?|css)$/.test(f));
    for (const f of outside) expect(readFileSync(f, "utf8"), f).not.toMatch(/propositions/);
  });
});

describe("page « Centaines de tâches »", () => {
  it("300 tâches fictives, toujours les mêmes", () => {
    const a = makeFakeTasks();
    expect(a).toHaveLength(300);
    expect(makeFakeTasks().map((t) => t.title)).toEqual(a.map((t) => t.title));
  });

  it("le registre liste la page ; chaque proposition a une lettre unique, un coût et un lot", () => {
    expect(REGISTRY.map((e) => e.slug)).toContain(SLUG);
    expect(new Set(PROPOSALS.map((p) => p.id)).size).toBe(PROPOSALS.length);
    expect(PROPOSALS.length).toBeGreaterThanOrEqual(6);
    for (const p of PROPOSALS) expect(p.lot && p.cost && p.deps && p.risks).toBeTruthy();
  });

  it("réponse à copier : choix, commentaires, lots des validées dans l'ordre conseillé", () => {
    const text = answerText(TITLE, PROPOSALS, { C: { choice: "valide", comment: "" }, A: { choice: "valide", comment: " ok  pour moi " }, B: { choice: "refuse", comment: "trop tôt" }, D: { choice: "discuter", comment: "" } });
    expect(text).toContain("- A [A3] Fondations : plus de liste coupée en silence : validé (ok pour moi)");
    expect(text).toContain(": refusé (trop tôt)");
    expect(text).toContain(": à discuter");
    expect(text).toContain(": sans réponse");
    expect(text).toContain("Lots suggérés pour les éléments validés : v0.20.0 · fondations (A) ; v0.21.0 · liste et recherche serveur (C)");
    expect(suggestedLots(PROPOSALS, {})).toEqual([]);
  });

  it("le choix est mémorisé dans le navigateur et repris au rechargement", { timeout: 40_000 }, async () => {
    const show = () => {
      const router = createMemoryRouter([{ path: "/propositions/*", element: <ToastProvider><Propositions /></ToastProvider> }], { initialEntries: [`/propositions/${SLUG}`] });
      return render(<RouterProvider router={router} />);
    };
    show();
    expect(await screen.findByRole("heading", { level: 1, name: TITLE }, slow)).toBeTruthy();
    const a = screen.getByRole("region", { name: PROPOSALS[0]!.title });
    await act(async () => fireEvent.click(within(a).getByRole("radio", { name: "Valider" })));
    expect(JSON.parse(localStorage.getItem(storageKey(SLUG))!).A.choice).toBe("valide");
    expect((screen.getByLabelText("Réponse à coller dans la conversation") as HTMLTextAreaElement).value).toContain(": validé");
    cleanup();
    show();
    const again = await screen.findByRole("region", { name: PROPOSALS[0]!.title }, slow);
    expect((within(again).getByRole("radio", { name: "Valider" }) as HTMLInputElement).checked).toBe(true);
  });

  it("stockage corrompu : la page s'affiche sans choix", { timeout: 20_000 }, async () => {
    localStorage.setItem(storageKey(SLUG), "{pas du json");
    const router = createMemoryRouter([{ path: "/propositions/*", element: <ToastProvider><Propositions /></ToastProvider> }], { initialEntries: [`/propositions/${SLUG}`] });
    render(<RouterProvider router={router} />);
    expect(await screen.findByText(/9 sans réponse/, {}, slow)).toBeTruthy();
  });
});
