import type { CertActuel, CertificatEtat, CertResume } from "@vaeom/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EnService, NouveauCertificat } from "../src/pages/Certificate";
import { generateKeyPairSync } from "node:crypto";
import { Autorites } from "../src/pages/certificat/Autorites";
import { KINDS, TypeBadge, cleDer, duree, triLocal } from "../src/pages/certificat/commun";
import { creerCsr, genererCle, validerNoms } from "../../../deploy/certs/verif.mjs";

/*
 * Page Certificat (ADR-010, décisions du 2026-11-30) : plus de fausse alerte en mode local (certificat de 12 h renouvelé
 * par Caddy), choix du mode d'un nouveau certificat, badges de type de fichier, tri local (clé et PFX jamais envoyés).
 */
vi.mock("../src/api", () => ({ api: { analyseAdFile: vi.fn(async () => ({ genre: "certificat", autoritesDuFichier: [] })) } }));
afterEach(() => cleanup());

const NOW = Date.parse("2026-11-30T10:00:00Z");
const H = 3_600_000;
const resume = (debut: number, fin: number, o: Partial<CertResume> = {}): CertResume => ({
  sujet: "", san: ["DNS:taches.exemple.local"], emetteur: "CN=Caddy Local Authority - ECC Intermediate",
  debut: new Date(debut).toISOString(), fin: new Date(fin).toISOString(), empreinte: `${"AB:".repeat(31)}AB`, serie: "01", ...o,
});
const actuel = (o: Partial<CertActuel>): CertActuel => ({
  mode: "internal", domaine: "taches.exemple.local", aliases: [], certificat: resume(NOW - 2 * H, NOW + 10 * H), empreinteSpki: null,
  autoriteLocale: resume(NOW - 10 * 86_400_000, Date.parse("2036-10-28T00:00:00Z"), { sujet: "CN=Caddy Local Authority - 2026 ECC Root" }), releve: new Date(NOW).toISOString(), ...o,
});

describe("certificat en service : mode local sans fausse alerte", () => {
  it("mode local : « Renouvelé automatiquement », aucune action, pas de « 0 jours restants », pas de « Sujet » vide, validité de la racine de Caddy", () => {
    const { container } = render(<EnService a={actuel({})} maintenant={NOW} />);
    const texte = container.textContent ?? "";
    expect(texte).toContain("Renouvelé automatiquement");
    expect(texte).toContain("Aucune action nécessaire");
    expect(texte).not.toMatch(/jours restants|Expire bientôt|Expiré/);
    expect(screen.queryByText("Sujet")).toBeNull();
    expect(texte).toContain("renouvelé il y a 2 heures · durée de vie 12 heures (normal dans ce mode)");
    expect(texte).toContain("Autorité racine de Caddy");
    expect(texte).toMatch(/valable jusqu'au 28 octobre 2036/);
    expect(container.querySelector(".text-danger")).toBeNull();
  });

  it("mode local réellement expiré (renouvellement en échec) : alerte avec icône et mot", () => {
    render(<EnService a={actuel({ certificat: resume(NOW - 14 * H, NOW - 2 * H) })} maintenant={NOW} />);
    expect(screen.getByRole("alert").textContent).toContain("Certificat expiré");
  });

  it("certificat fourni : compte à rebours ; rouge seulement sous 30 jours, toujours avec « Expire bientôt »", () => {
    const fin = (j: number) => resume(NOW - 300 * 86_400_000, NOW + j * 86_400_000, { sujet: "CN=taches.exemple.local", emetteur: "CN=AC Exemple" });
    const loin = render(<EnService a={actuel({ mode: "fichiers", certificat: fin(200) })} maintenant={NOW} />);
    expect(loin.container.textContent).toContain("jours restants");
    expect(loin.container.textContent).not.toContain("Renouvelé automatiquement");
    expect(loin.container.querySelector(".text-danger")).toBeNull();
    cleanup();
    const proche = render(<EnService a={actuel({ mode: "fichiers", certificat: fin(20) })} maintenant={NOW} />);
    const alerte = proche.container.querySelector(".text-danger");
    expect(alerte?.textContent).toMatch(/Expire bientôt/);
    expect(alerte?.querySelector("svg")).not.toBeNull();
    expect(screen.getByText("Sujet")).toBeTruthy();
  });

  it("durées : en heures sous 2 jours, en jours au-delà", () => {
    expect(duree(12 * H)).toBe("12 heures");
    expect(duree(47 * H)).toBe("47 heures");
    expect(duree(3 * 86_400_000)).toBe("3 jours");
  });
});

const etat = (o: Partial<CertificatEtat> = {}): CertificatEtat => ({
  composant: true, composantVersion: 3, adDisponible: true, attente: false, attenteDepuis: null, interrompu: false, domaine: "taches.exemple.local",
  etat: null, demandeAd: null, autorites: [], nomsProposes: { cn: "taches.exemple.local", san: ["taches.exemple.local"] }, ...o,
});

describe("nouveau certificat : choix du mode", () => {
  it("trois choix : local, AD, import ; « Local » et « AD » désactivés tant qu'install.sh n'est pas relancé", () => {
    const choisir = vi.fn();
    render(<NouveauCertificat etat={etat({ composantVersion: 2, adDisponible: false })} choix={null} setChoix={choisir} />);
    const local = screen.getByRole("button", { name: /Local, généré automatiquement/ }) as HTMLButtonElement;
    const ad = screen.getByRole("button", { name: /Demander à l'AD de l'entreprise/ }) as HTMLButtonElement;
    const imp = screen.getByRole("button", { name: /Importer un certificat existant/ }) as HTMLButtonElement;
    expect([local.disabled, ad.disabled, imp.disabled]).toEqual([true, true, false]);
    expect(screen.getByRole("status").textContent).toContain("sudo bash install.sh");
    fireEvent.click(imp);
    expect(choisir).toHaveBeenCalledWith("import");
  });

  it("composant à jour : choix possibles, choix courant indiqué (aria-pressed)", () => {
    const choisir = vi.fn();
    render(<NouveauCertificat etat={etat()} choix="ad" setChoix={choisir} />);
    const ad = screen.getByRole("button", { name: /Demander à l'AD/ });
    expect(ad.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /Local/ }));
    expect(choisir).toHaveBeenCalledWith("local");
  });
});

describe("types de fichier : badge icône + texte", () => {
  it("libellés sans ambiguïté", () => {
    expect(KINDS.csr.label).toBe("Demande (.csr)");
    expect(KINDS.cert.label).toBe("Certificat (.cer, .crt)");
    expect(KINDS.chaine.label).toBe("Chaîne (.p7b)");
    expect(KINDS.cle.label).toBe("Clé privée (.key)");
    expect(KINDS.pfx.label).toBe("PFX (.pfx, .p12)");
    const { container } = render(<TypeBadge k="cle" />);
    expect(container.textContent).toBe("Clé privée (.key)");
    expect(container.querySelector("svg")).not.toBeNull();
  });

  it("tri local : une clé (même après des certificats) ou un PFX n'est jamais envoyé au serveur", () => {
    const enc = (s: string) => new TextEncoder().encode(s);
    expect(triLocal(enc("-----BEGIN CERTIFICATE-----\nMII\n-----END CERTIFICATE-----\n-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----\n"))).toBe("cle");
    expect(triLocal(enc("-----BEGIN ENCRYPTED PRIVATE KEY-----"))).toBe("cle");
    const pfx = new Uint8Array([0x30, 0x82, 0x01, 0x00, 0x02, 0x01, 0x03, 0x30, 0x82, 0x00, 0xf0, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x01]);
    expect(triLocal(pfx)).toBe("pfx");
    expect(triLocal(enc("-----BEGIN CERTIFICATE-----"))).toBeNull();
  });
});

describe("revue lot-certs-ad (app L1) : clé privée en DER binaire jamais envoyée par le navigateur", () => {
  it("PKCS#8, PKCS#1, SEC1 et PKCS#8 chiffré reconnus ; demande (CSR) non confondue avec une clé", () => {
    const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
    const ec = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey;
    for (const k of [
      rsa.export({ type: "pkcs8", format: "der" }), rsa.export({ type: "pkcs1", format: "der" }),
      ec.export({ type: "pkcs8", format: "der" }), ec.export({ type: "sec1", format: "der" }),
      rsa.export({ type: "pkcs8", format: "der", cipher: "aes-256-cbc", passphrase: "essai" }),
    ]) {
      expect(cleDer(new Uint8Array(k))).toBe(true);
      expect(triLocal(new Uint8Array(k))).toBe("cle");
    }
    const { privateKey, publicKey } = genererCle("p256");
    const csr = creerCsr({ privee: privateKey, publique: publicKey, ...validerNoms({ cn: "a.test", san: ["a.test"] }) });
    expect(cleDer(new Uint8Array(csr.der))).toBe(false);
    expect(triLocal(new Uint8Array(csr.der))).toBeNull();
  });
});

describe("recette serveur 2026-11-30 : certificat du serveur déposé dans « Autorité »", () => {
  it("message qui dit où le déposer et où trouver l'autorité", async () => {
    const { container } = render(<QueryClientProvider client={new QueryClient()}><Autorites etat={etat()} occupe={false} onEtat={() => {}} /></QueryClientProvider>);
    const input = container.querySelector("input[type=file]") as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File([new Uint8Array([0x30, 0x82, 0x01, 0x00])], "certnew.cer")] } });
    await waitFor(() => expect(container.textContent).toContain("certnew.cer est le certificat d'un serveur, pas celui de l'autorité"));
    expect(container.textContent).toContain("Download CA certificate");
  });
});

describe("S-20 : changement d'émetteur en attente de confirmation sur le serveur", () => {
  it("bandeau : rien n'a changé, commande à lancer, avant / après avec émetteur et empreinte, échéance", async () => {
    const { ConfirmationServeur, COMMANDE_CONFIRMER, confirmationDe } = await import("../src/pages/certificat/Confirmation");
    const c = {
      id: "e".repeat(32), type: "installer" as const, creee: new Date(NOW).toISOString(), expire: new Date(NOW + 24 * H).toISOString(),
      avant: { mode: "fichiers", sujet: "CN=taches.exemple.local", emetteur: "CN=AC Entreprise", empreinte: `${"AB:".repeat(31)}AB`, debut: new Date(NOW).toISOString(), fin: new Date(NOW + 300 * 86_400_000).toISOString(), san: [] },
      apres: { mode: "fichiers", sujet: "CN=taches.exemple.local", emetteur: "CN=Autre AC", empreinte: `${"CD:".repeat(31)}CD`, debut: new Date(NOW).toISOString(), fin: new Date(NOW + 365 * 86_400_000).toISOString(), san: [] },
    };
    expect(confirmationDe({ confirmation: c } as unknown as CertificatEtat)).toEqual(c);
    expect(confirmationDe(undefined)).toBeNull();
    const { container } = render(<ConfirmationServeur c={c} />);
    const t = container.textContent ?? "";
    expect(COMMANDE_CONFIRMER).toBe("sudo vaeom certificat-confirmer");
    expect(t).toContain("En attente de confirmation sur le serveur");
    expect(t).toContain("rien n'a changé");
    expect(t).toContain(COMMANDE_CONFIRMER);
    expect(t).toContain("sudo vaeom certificat-annuler");
    expect(t).toContain("CN=AC Entreprise");
    expect(t).toContain("CN=Autre AC");
    expect(t).toContain(`${"CD:".repeat(31)}CD`);
    expect(container.querySelector("svg")).not.toBeNull();
  });
});
