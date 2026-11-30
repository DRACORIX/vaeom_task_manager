import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { RouterProvider, createMemoryRouter } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { ToastProvider } from "../src/components/Toast";
import Propositions, { REGISTRY } from "../src/propositions";
import { PROPOSALS, SLUG, TITLE } from "../src/propositions/centaines-de-taches";
import { makeFakeTasks } from "../src/propositions/donnees-fictives";
import * as Certs from "../src/propositions/certificats-ad-cs";
import { answerText, storageKey, suggestedLots } from "../src/propositions/kit";
import { reconnaitre } from "../src/propositions/maquettes-certificats";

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

describe("page « Certificats : demande à l'AD CS »", () => {
  const show = () => {
    const router = createMemoryRouter([{ path: "/propositions/*", element: <ToastProvider><Propositions /></ToastProvider> }], { initialEntries: [`/propositions/${Certs.SLUG}`] });
    return render(<RouterProvider router={router} />);
  };

  it("le registre liste la page ; propositions uniques, avec coût, lot et risques", () => {
    expect(REGISTRY.map((e) => e.slug)).toContain(Certs.SLUG);
    expect(new Set(Certs.PROPOSALS.map((p) => p.id)).size).toBe(Certs.PROPOSALS.length);
    for (const p of Certs.PROPOSALS) expect(p.lot && p.cost && p.deps && p.risks).toBeTruthy();
    expect(answerText(Certs.TITLE, Certs.PROPOSALS, { A: { choice: "valide", comment: "" } })).toContain("certificats 1 · correctif d'affichage (A)");
  });

  it("reconnaissance : clé privée cherchée dans tout le fichier, PFX refusé, chaîne PKCS#7 reconnue", () => {
    const enc = (s: string) => new TextEncoder().encode(s);
    const cert = "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n";
    // Clé placée après plus de 4 Kio de certificats : doit être détectée.
    const cleApres = enc(cert.repeat(120) + "-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----\n");
    expect(cleApres.length).toBeGreaterThan(4096);
    expect(reconnaitre(cleApres).kind).toBe("cle");
    expect(reconnaitre(cleApres).ok).toBe(false);
    // PKCS#12 : SEQUENCE { INTEGER 3, SEQUENCE { OID data … } }
    const pfx = new Uint8Array([0x30, 0x82, 0x01, 0x00, 0x02, 0x01, 0x03, 0x30, 0x82, 0x00, 0xf0, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x01, 0xa0]);
    expect(reconnaitre(pfx).titre).toBe("Fichier PFX : il contient une clé privée");
    expect(reconnaitre(pfx).ok).toBe(false);
    const p7b = new Uint8Array([0x30, 0x82, 0x01, 0x00, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x02, 0xa0]);
    expect(reconnaitre(p7b).kind).toBe("chaine");
    expect(reconnaitre(enc(cert)).kind).toBe("cert");
  });

  it("aucun nom d'hôte réel : seulement des adresses d'exemple", () => {
    const src = ["certificats-ad-cs.tsx", "maquettes-certificats.tsx"].map((f) => readFileSync(join(SRC, "propositions", f), "utf8")).join("\n");
    // Noms d'hôte (pas les noms de fichiers comme certnew.cer) : seules les adresses d'exemple sont permises.
    const hosts = src.match(/\b[a-z0-9.-]+\.(local|fr|com|net|org|corp|lan|intra)\b/g) ?? [];
    expect(hosts.length).toBeGreaterThan(0);
    for (const h of hosts) expect(h, h).toMatch(/(^|\.)exemple\.local$/);
  });

  it("dépôt : une clé privée est signalée et jamais acceptée ; la chaîne .p7b mène à l'étape 4", { timeout: 40_000 }, async () => {
    show();
    expect(await screen.findByRole("heading", { level: 1, name: Certs.TITLE }, slow)).toBeTruthy();
    const c = screen.getByRole("region", { name: Certs.PROPOSALS.find((p) => p.id === "C")!.title });
    await act(async () => fireEvent.click(within(c).getByRole("button", { name: /serveur\.key/ })));
    expect(within(c).getByRole("alert").textContent).toContain("Ceci est une clé privée : ne l'envoyez jamais");
    expect(within(c).queryByRole("button", { name: /Continuer/ })).toBeNull();
    await act(async () => fireEvent.click(within(c).getByRole("button", { name: /certnew\.p7b/ })));
    expect(within(c).getByRole("alert").textContent).toContain("C'est bien le certificat attendu");
    await act(async () => fireEvent.click(within(c).getByRole("button", { name: /Continuer/ })));
    expect(within(c).getByRole("heading", { name: "4. Vérifier et installer" })).toBeTruthy();
    expect((within(c).getByRole("button", { name: /Installer ce certificat/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});
