import { spawnSync } from "node:child_process";
import { X509Certificate, createPrivateKey, createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LiveEvent } from "@vaeom/shared";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { attendus, fichiersFournisAEffacer, lireCleAttente, restesAtomiques, viderZone } from "../../../deploy/certs/vaeom-certs.mjs";
import {
  AUTORITES_MAX, analyserAd, caddyEnvInterne, creerCsr, demandeExpiree, derEnfants, derLire, derOid, derTlv, empreinteSpki, genererCle, ipInterdite, lireAutorites, lireCaddyEnv,
  lireDemande, nomDns, normaliserIp, octetsIp, resumer, signeCertificats, validerNoms, verifierAutorite,
} from "../../../deploy/certs/verif.mjs";
import { certificatsPkcs7, estCleDer, reconnaitre } from "../src/certs-fichiers.js";
import { type Jeu, fichiersDivers, genererJeu, pkcs7, signerCsr } from "./certs-outils.js";
import { auth, createUser, makeApp, setupAdmin } from "./helpers.js";

/*
 * ADR-010 : demande de certificat à l'AD CS, mode local, autorités de l'entreprise. Noms contrôlés (entrées hostiles),
 * encodeur DER de la demande (relu octet par octet, et par openssl quand il est installé), lecteur DER / PKCS#7 borné,
 * appariement avec la clé en attente, clé et PFX refusés, routes (droits, confirmations, débit, audit, temps réel).
 */
let j: Jeu;
beforeAll(() => {
  j = genererJeu();
}, 60_000);
afterAll(() => {
  if (j) rmSync(j.dir, { recursive: true, force: true });
});

const OPENSSL = spawnSync("openssl", ["version"]).status === 0;
const b64 = (x: string | Buffer) => Buffer.from(x).toString("base64");
const nouvelleDemande = (algo: "rsa2048" | "rsa3072" | "p256" = "rsa2048", noms = { cn: "vaeom.test", san: ["vaeom.test"] }) => {
  const { privateKey, publicKey } = genererCle(algo);
  const n = validerNoms(noms);
  return { privateKey, publicKey, ...creerCsr({ privee: privateKey, publique: publicKey, ...n }) };
};

// ── Lecteur ASN.1 du test (indépendant de celui de verif.mjs) : vérifie aussi la forme DER minimale ──
type N = { tag: number; v: Buffer; raw: Buffer; kids: N[] };
function asn1(b: Buffer, prof = 0): N[] {
  expect(prof).toBeLessThan(12);
  const out: N[] = [];
  let p = 0;
  while (p < b.length) {
    const tag = b[p]!;
    let len = b[p + 1]!;
    let h = 2;
    if (len & 0x80) {
      const n = len & 0x7f;
      expect(n, "longueur définie").toBeGreaterThan(0);
      expect(b[p + 2], "longueur minimale").not.toBe(0);
      len = 0;
      for (let i = 0; i < n; i++) len = len * 256 + b[p + 2 + i]!;
      expect(len, "longueur minimale").toBeGreaterThanOrEqual(0x80);
      h = 2 + n;
    }
    expect(p + h + len).toBeLessThanOrEqual(b.length);
    const v = b.subarray(p + h, p + h + len);
    out.push({ tag, v, raw: b.subarray(p, p + h + len), kids: tag & 0x20 ? asn1(v, prof + 1) : [] });
    p += h + len;
  }
  return out;
}
const estOid = (n: N | undefined, oid: string) => !!n && n.raw.equals(derOid(oid));

describe("noms d'une demande à l'AD (validerNoms, décision du 2026-11-30)", () => {
  it("normalisés : minuscules, doublons retirés, IPv6 canonique ; CN présent dans le SAN", () => {
    const r = validerNoms({ cn: "Taches.Exemple.Local", san: ["taches.exemple.local", "TACHES.exemple.local", "taches", "192.0.2.20", "2001:DB8:0::1", "xn--tches-6ra.exemple.local"] }, "taches.exemple.local");
    expect(r.cn).toBe("taches.exemple.local");
    expect(r.san).toEqual([
      { type: "DNS", valeur: "taches.exemple.local" }, { type: "DNS", valeur: "taches" }, { type: "IP", valeur: "192.0.2.20" },
      { type: "IP", valeur: "2001:db8::1" }, { type: "DNS", valeur: "xn--tches-6ra.exemple.local" },
    ]);
    expect([...octetsIp("2001:db8::1")]).toEqual([0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
    expect([...octetsIp("::ffff:c000:214")].slice(10)).toEqual([0xff, 0xff, 0xc0, 0, 0x02, 0x14]);
    expect(normaliserIp("::ffff:192.0.2.20")).toBe("::ffff:c000:214");
  });

  it("entrées hostiles refusées : joker, injection, contrôle, IP mal formée, nom trop long, trop de noms", () => {
    const refus = (san: unknown[], cn: unknown = "vaeom.test") => () => validerNoms({ cn, san });
    expect(refus(["vaeom.test", "*.exemple.local"])).toThrow("génériques");
    for (const h of ["a b", "a;rm -rf /", "$(id)", "a\nb", "a\"b", "a/b", "a_b", "-a.test", "a-.test", "a..b", ".a", "ab--c.test", "1.2.3.4.5", "999.1.1.1", "01.2.3.4", "fe80::1%eth0", "x".repeat(64) + ".test", `${"a.".repeat(127)}a`]) {
      expect(refus(["vaeom.test", h]), h).toThrow(/invalide|253/);
    }
    expect(refus(["vaeom.test", "tâches.exemple.local"])).toThrow(/nom accentué.*« xn--/);
    expect(refus(["vaeom.test", 42])).toThrow();
    expect(refus("vaeom.test" as unknown as unknown[])).toThrow("liste");
    expect(refus([])).toThrow("au moins un nom");
    expect(refus(Array.from({ length: 21 }, (_, i) => `n${i}.test`), "n0.test")).toThrow("20 au plus");
    expect(refus(["192.0.2.20"], "192.0.2.20")).toThrow("pas une adresse IP");
    expect(refus([`${"a".repeat(61)}.test`], `${"a".repeat(61)}.test`)).toThrow("64 caractères");
    expect(refus(["autre.test"], "vaeom.test")).toThrow("figurer dans les noms couverts");
    expect(() => validerNoms({ cn: "autre.test", san: ["autre.test"] }, "vaeom.test")).toThrow("adresse officielle");
    expect(() => validerNoms({ cn: "a.test", san: ["a.test"] }, "192.0.2.20")).toThrow("exige un nom");
    expect(nomDns("taches")).toBe(true);
    expect(nomDns("*")).toBe(false);
  });
});

describe("demande PKCS#10 (encodeur DER de verif.mjs)", () => {
  for (const algo of ["rsa2048", "rsa3072", "p256"] as const) {
    it(`${algo} : relue octet par octet ; signature valide ; extensions demandées ; DER minimal`, () => {
      const d = nouvelleDemande(algo, { cn: "vaeom.test", san: ["vaeom.test", "court", "192.0.2.10", "2001:db8::5"] });
      const [csr, ...reste] = asn1(d.der);
      expect(reste).toEqual([]);
      const [info, alg, sig] = csr!.kids;
      expect(csr!.kids).toHaveLength(3);
      const [version, nom, spki, attrs] = info!.kids;
      expect(version!.raw).toEqual(Buffer.from([0x02, 0x01, 0x00]));
      const ava = nom!.kids[0]!.kids[0]!;
      expect(estOid(ava.kids[0], "2.5.4.3")).toBe(true);
      expect(ava.kids[1]!.tag).toBe(0x0c); // UTF8String
      expect(ava.kids[1]!.v.toString()).toBe("vaeom.test");
      expect(spki!.raw.equals(d.publicKey.export({ type: "spki", format: "der" }))).toBe(true);
      expect(attrs!.tag).toBe(0xa0);
      const attr = attrs!.kids[0]!;
      expect(estOid(attr.kids[0], "1.2.840.113549.1.9.14")).toBe(true);
      const exts = attr.kids[1]!.kids[0]!.kids;
      const ext = (oid: string) => exts.find((e) => estOid(e.kids[0], oid))!;
      const ku = ext("2.5.29.15");
      expect(ku.kids[1]!.raw).toEqual(Buffer.from([0x01, 0x01, 0xff])); // critique
      expect(asn1(ku.kids[2]!.v)[0]!.raw).toEqual(algo === "p256" ? Buffer.from([0x03, 0x02, 0x07, 0x80]) : Buffer.from([0x03, 0x02, 0x05, 0xa0]));
      expect(asn1(ext("2.5.29.37").kids[1]!.v)[0]!.kids[0]!.raw.equals(derOid("1.3.6.1.5.5.7.3.1"))).toBe(true);
      expect(asn1(ext("2.5.29.19").kids[1]!.v)[0]!.raw).toEqual(Buffer.from([0x30, 0x00]));
      const san = asn1(asn1(ext("2.5.29.17").kids[1]!.v)[0]!.v);
      expect(san.map((x) => [x.tag, x.tag === 0x82 ? x.v.toString("ascii") : x.v.length])).toEqual([[0x82, "vaeom.test"], [0x82, "court"], [0x87, 4], [0x87, 16]]);
      expect(estOid(alg!.kids[0], algo === "p256" ? "1.2.840.10045.4.3.2" : "1.2.840.113549.1.1.11")).toBe(true);
      expect(sig!.v[0]).toBe(0);
      expect(verify("sha256", info!.raw, d.publicKey, sig!.v.subarray(1))).toBe(true);
      expect(d.pem.startsWith("-----BEGIN CERTIFICATE REQUEST-----\n")).toBe(true);
      expect(d.empreinteSpki).toBe(empreinteSpki(d.publicKey));
    });
  }

  it.skipIf(!OPENSSL)("relue par openssl (req -verify) : signature, CN, SAN et extensions attendus", () => {
    for (const algo of ["rsa3072", "p256"] as const) {
      const d = nouvelleDemande(algo, { cn: "vaeom.test", san: ["vaeom.test", "192.0.2.10"] });
      const r = spawnSync("openssl", ["req", "-verify", "-noout", "-text"], { input: d.pem });
      const sortie = `${r.stdout}${r.stderr}`;
      expect(r.status, sortie).toBe(0);
      expect(sortie).toMatch(/verify OK/);
      expect(sortie).toMatch(/CN ?= ?vaeom.test/); // « CN=x » ou « CN = x » selon la version d'OpenSSL
      expect(sortie).toContain("DNS:vaeom.test, IP Address:192.0.2.10");
      expect(sortie).toContain("TLS Web Server Authentication");
      expect(sortie).toMatch(/Key Usage: critical/);
    }
  });

  it("noms revalidés par l'encodeur : jamais une valeur hostile dans la demande", () => {
    const { privateKey, publicKey } = genererCle("p256");
    expect(() => creerCsr({ privee: privateKey, publique: publicKey, cn: "a;b", san: [{ type: "DNS", valeur: "a;b" }] })).toThrow();
    expect(() => genererCle("rsa1024")).toThrow("type de clé");
  });
});

describe("lecteur DER borné (verif.mjs) et PKCS#7 (application, option V2)", () => {
  it("longueurs indéfinies, non minimales, trop grandes ou hors du parent : refusées ; étiquette longue refusée", () => {
    expect(() => derLire(Buffer.from([0x30, 0x80, 0, 0]), 0, 4)).toThrow("indéfinie");
    expect(() => derLire(Buffer.from([0x30, 0x81, 0x05, 1, 2, 3, 4, 5]), 0, 8)).toThrow("non minimale");
    expect(() => derLire(Buffer.from([0x30, 0x82, 0x00, 0x90]), 0, 4)).toThrow("non minimale");
    expect(() => derLire(Buffer.from([0x30, 0x84, 1, 0, 0, 0]), 0, 6)).toThrow("trop grande");
    expect(() => derLire(Buffer.from([0x30, 0x05, 1, 2]), 0, 4)).toThrow("au-delà");
    expect(() => derLire(Buffer.from([0x1f, 0x01, 0]), 0, 3)).toThrow("étiquette");
    expect(() => derEnfants(Buffer.from([0x30, 0x03, 0x02, 0x05, 0x00]), derLire(Buffer.from([0x30, 0x03, 0x02, 0x05, 0x00]), 0, 5))).toThrow("au-delà");
  });

  it("PKCS#7 dégénéré (DER) : certificats extraits ; octet en trop, signataire, plus de 10 certificats : refusés", () => {
    const p7 = pkcs7(j, [j.ok.cert, j.inter.cert, j.racine.cert], "DER");
    expect(certificatsPkcs7(p7).map((d) => new X509Certificate(d).fingerprint256)).toHaveLength(3);
    expect(() => certificatsPkcs7(Buffer.concat([p7, Buffer.from([0])]))).toThrow("en trop");
    expect(() => certificatsPkcs7(fichiersDivers(j).signe)).toThrow(/contenu inattendu|sans signature/);
    expect(() => certificatsPkcs7(pkcs7(j, Array(11).fill(j.racine.cert), "DER"))).toThrow("10 certificats");
  });

  it("reconnaissance au contenu : chaîne PEM / DER / PKCS7 / PKCS #7 SIGNED DATA / PKCS#7 dans « CERTIFICATE », certificat DER, autorité", () => {
    const p7der = pkcs7(j, [j.ok.cert, j.inter.cert], "DER");
    const p7pem = pkcs7(j, [j.ok.cert, j.inter.cert], "PEM").toString();
    expect(reconnaitre(p7der)).toMatchObject({ genre: "chaine", format: "pkcs7", nb: 2 });
    expect(reconnaitre(Buffer.from(p7pem))).toMatchObject({ genre: "chaine", format: "pkcs7", nb: 2 });
    expect(reconnaitre(Buffer.from(p7pem.replaceAll("PKCS7", "PKCS #7 SIGNED DATA")))).toMatchObject({ genre: "chaine", nb: 2 });
    expect(reconnaitre(Buffer.from(p7pem.replaceAll("PKCS7", "CERTIFICATE")))).toMatchObject({ genre: "chaine", format: "pkcs7", nb: 2 });
    expect(reconnaitre(Buffer.from(String.fromCharCode(0xfeff) + j.ok.cert))).toMatchObject({ genre: "certificat", format: "pem", nb: 1 });
    expect(reconnaitre(Buffer.from(j.ok.cert + j.inter.cert))).toMatchObject({ genre: "chaine", format: "pem", nb: 2 });
    expect(reconnaitre(Buffer.from(new X509Certificate(j.ok.cert).raw))).toMatchObject({ genre: "certificat", format: "der" });
    expect(reconnaitre(Buffer.from(j.racine.cert))).toMatchObject({ genre: "autorite" });
    const r = reconnaitre(p7der);
    expect(r.pem).toMatch(/^-----BEGIN CERTIFICATE-----/);
  });

  it("refus : clé privée (même après des certificats, chiffrée), PFX, demande PEM et DER, fichier vide ou inconnu", () => {
    const d = fichiersDivers(j);
    expect(reconnaitre(Buffer.from(j.ok.cert + j.inter.cert + j.ok.cle)).genre).toBe("cle");
    expect(reconnaitre(Buffer.from(j.cleChiffree)).genre).toBe("cle");
    expect(reconnaitre(d.pfx).genre).toBe("pfx");
    expect(reconnaitre(Buffer.from(d.csrPem)).genre).toBe("demande");
    expect(reconnaitre(d.csrDer).genre).toBe("demande");
    expect(reconnaitre(Buffer.from(nouvelleDemande().pem)).genre).toBe("demande");
    expect(reconnaitre(Buffer.alloc(0)).genre).toBe("inconnu");
    expect(reconnaitre(Buffer.from("\x89PNG\r\n")).genre).toBe("inconnu");
    expect(reconnaitre(Buffer.alloc(70 * 1024, 0x30)).raison).toContain("trop volumineux");
    expect(reconnaitre(Buffer.from([0x30, 0x80, 0x02, 0x01, 0x00, 0, 0])).genre).toBe("inconnu");
  });
});

describe("appariement et chaîne (analyserAd, ADR-010 § 5 et 6)", () => {
  const base = (certificat: string, spkiAttente: string | null, autres: Partial<Parameters<typeof analyserAd>[0]> = {}) =>
    analyserAd({ certificat, spkiAttente, domaine: "vaeom.test", actuel: { mode: "fichiers", emetteur: "CN=Intermediaire Test Vaeom" }, ...autres });

  it("certificat signé pour la demande en attente : accepté, chaîne complète ; aucune clé produite", () => {
    const d = nouvelleDemande();
    const cert = signerCsr(j, d.pem);
    const a = base(cert + j.inter.cert + j.racine.cert, d.empreinteSpki);
    expect(a.erreurs).toEqual([]);
    expect(a).toMatchObject({ ok: true, correspond: true, chaineComplete: true, autoriteUtilisee: false, algoCle: "RSA 2048 bits", cle: null });
    expect(a.fullchain!.match(/BEGIN CERTIFICATE/g)).toHaveLength(3);
    expect(a.autoritesDuFichier.map((x) => x.sujet)).toEqual(["CN=Intermediaire Test Vaeom", "CN=Racine Test Vaeom"]);
  });

  it("certificat seul : chaîne incomplète refusée ; complétée par les autorités enregistrées", () => {
    const d = nouvelleDemande();
    const cert = signerCsr(j, d.pem);
    expect(base(cert, d.empreinteSpki).erreurs.join()).toContain("chaîne incomplète : il manque l'autorité « Intermediaire Test Vaeom » qui a signé ce certificat. Enregistrez-la une fois dans « Autorité de l'entreprise »");
    const a = base(cert, d.empreinteSpki, { autorites: [j.inter.cert, j.racine.cert] });
    expect(a).toMatchObject({ ok: true, chaineComplete: true, autoriteUtilisee: true });
    // Une « autorité » qui n'en est pas une (feuille) ne complète rien.
    expect(base(cert, d.empreinteSpki, { autorites: [j.ok.cert] }).ok).toBe(false);
  });

  it("autre demande, ancien certificat, aucune demande : refus avec un message qui aide", () => {
    const d = nouvelleDemande();
    const autre = nouvelleDemande();
    const cert = signerCsr(j, autre.pem) + j.inter.cert + j.racine.cert;
    expect(base(cert, d.empreinteSpki).erreurs.join()).toContain("autre demande");
    expect(base(cert, d.empreinteSpki, { spkiEnService: autre.empreinteSpki }).erreurs.join()).toContain("déjà en service");
    expect(base(cert, null).erreurs.join()).toContain("aucune demande en attente");
    expect(base(cert, d.empreinteSpki).ok).toBe(false);
  });

  it("modèle « Utilisateur » (sans serverAuth, ou e-mail dans le SAN) : message dédié ; clé dans le fichier refusée", () => {
    const d = nouvelleDemande();
    const user = signerCsr(j, d.pem, { ext: "basicConstraints=critical,CA:FALSE\nextendedKeyUsage=clientAuth\nsubjectAltName=DNS:vaeom.test,email:x@exemple.local\n" });
    expect(base(user + j.inter.cert + j.racine.cert, d.empreinteSpki).erreurs.join()).toContain("mauvais modèle");
    expect(base(j.ok.cert + j.ok.cle, d.empreinteSpki).erreurs.join()).toContain("clé privée refusée");
  });

  it("autorités : CA:TRUE et keyCertSign exigés ; 5 au plus ; keyUsage lu sur le DER validé", () => {
    expect(signeCertificats(new X509Certificate(j.racine.cert).raw)).toBe(true);
    expect(signeCertificats(new X509Certificate(j.ok.cert).raw)).toBe(false);
    expect(signeCertificats(new X509Certificate(j.sansSan.cert).raw)).toBe(false);
    expect(verifierAutorite(new X509Certificate(j.racine.cert))).toEqual([]);
    expect(verifierAutorite(new X509Certificate(j.ok.cert)).join()).toContain("CA:TRUE");
    const r = lireAutorites(Array(AUTORITES_MAX + 1).fill(j.racine.cert).join("") + j.ok.cert);
    expect(r.valides).toHaveLength(AUTORITES_MAX);
    expect(r.refusees.at(-1)!.raison).toContain("ignorée");
    expect(lireAutorites(j.ok.cert).refusees[0]!.raison).toContain("CA:TRUE");
  });
});

describe("demandes au composant root (champs exacts par type ; ancien composant : refus sans danger)", () => {
  const id = "b".repeat(32);
  const at = new Date().toISOString();
  const emp = `${"CD:".repeat(31)}CD`;
  const nouvelles = {
    installer_ad: { type: "installer_ad", id, at, empreinte: emp, confirmeEmetteur: false, confirmeBascule: true },
    creer_demande_ad: { type: "creer_demande_ad", id, at, algo: "rsa3072", cn: "vaeom.test", san: ["vaeom.test", "192.0.2.10"] },
    annuler_demande_ad: { type: "annuler_demande_ad", id, at, empreinteSpki: emp },
    interne: { type: "interne", id, at, confirmeBascule: true },
    autorite: { type: "autorite", id, at, action: "ajouter", empreinte: emp, confirmeAutorite: true },
  };
  // Contrôle exact de l'ADR-008 (composant v0.18, avant cette version) : recopié tel quel.
  const ancienComposant = (texte: string) => {
    const d = JSON.parse(texte) as Record<string, unknown>;
    if (Object.keys(d).sort().join(",") !== "at,confirmeBascule,confirmeEmetteur,empreinte,id") throw new Error("demande : champs inattendus");
  };

  it("chaque type est lu tel quel ; l'ancien composant refuse chacun (champs exacts) au lieu de l'exécuter", () => {
    for (const [type, d] of Object.entries(nouvelles)) {
      const l = lireDemande(JSON.stringify(d));
      expect(l.type).toBe(type);
      expect(() => ancienComposant(JSON.stringify(d)), type).toThrow("champs inattendus");
    }
    expect(lireDemande(JSON.stringify(nouvelles.creer_demande_ad))).toMatchObject({ san: [{ type: "DNS", valeur: "vaeom.test" }, { type: "IP", valeur: "192.0.2.10" }] });
  });

  it("refus : type inconnu ou explicite « installer », champ en plus, type de clé hors liste, noms hostiles, confirmations absentes", () => {
    const refus = (d: object) => () => lireDemande(JSON.stringify(d));
    expect(refus({ ...nouvelles.interne, type: "shell" })).toThrow("type inconnu");
    expect(refus({ type: "installer", id, at, empreinte: emp, confirmeEmetteur: false, confirmeBascule: false })).toThrow("type inconnu");
    expect(refus({ ...nouvelles.interne, chemin: "/etc" })).toThrow("champs inattendus");
    expect(refus({ ...nouvelles.creer_demande_ad, algo: "rsa1024" })).toThrow("type de clé");
    expect(refus({ ...nouvelles.creer_demande_ad, san: ["vaeom.test", "$(id)"] })).toThrow("invalide");
    expect(refus({ ...nouvelles.creer_demande_ad, cn: "x\";\nrm" })).toThrow();
    expect(refus({ ...nouvelles.creer_demande_ad, san: Array(21).fill("a.test") })).toThrow("noms couverts");
    expect(refus({ ...nouvelles.interne, confirmeBascule: false })).toThrow("non confirmé");
    expect(refus({ ...nouvelles.autorite, confirmeAutorite: false })).toThrow("non confirmée");
    expect(refus({ ...nouvelles.autorite, action: "vider" })).toThrow("action");
    expect(refus({ ...nouvelles.annuler_demande_ad, empreinteSpki: "../x" })).toThrow("empreinte");
  });

  it("fichiers attendus par type : jamais de clé hors du dépôt ADR-008", () => {
    expect(attendus({ type: "installer" })).toEqual({ cert: true, cle: true });
    expect(attendus({ type: "installer_ad" })).toEqual({ cert: true, cle: false });
    expect(attendus({ type: "autorite", action: "ajouter" })).toEqual({ cert: true, cle: false });
    for (const t of ["autorite:retirer", "creer_demande_ad", "annuler_demande_ad", "interne"]) {
      const [type, action] = t.split(":");
      expect(attendus({ type: type!, action })).toEqual({ cert: false, cle: false });
    }
  });

  it("mode local : seules VAEOM_TLS et VAEOM_TLS_KEY changent, valeurs fixes", () => {
    const fichiers = "# Vaeom\nVAEOM_DOMAIN=vaeom.test\nVAEOM_TLS=\"/etc/caddy/certs/fullchain.pem\"\nVAEOM_TLS_KEY=\"/etc/caddy/certs/key.pem\"\n";
    const n = caddyEnvInterne(fichiers);
    expect(n).toBe("# Vaeom\nVAEOM_DOMAIN=vaeom.test\nVAEOM_TLS=\"internal\"\nVAEOM_TLS_KEY=\"\"\n");
    expect(lireCaddyEnv(n).mode).toBe("internal");
    expect(caddyEnvInterne(n)).toBe(n);
  });
});

// ── Routes ──
type Opts = { version?: number | null; mode?: string; demande?: ReturnType<typeof nouvelleDemande> | null; autorites?: string[]; aliases?: string[] };
async function preparer(o: Opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), "vaeom-certs-ad-"));
  mkdirSync(join(dir, "attente"));
  const enService = new X509Certificate(j.ok.cert);
  const etat = {
    version: 1, ...(o.version === null ? {} : { composantVersion: o.version ?? 3 }), type: "installer", etat: "aucune", id: null, maj: new Date().toISOString(),
    raison: null, avertissements: [], certificat: null,
    actuel: { mode: o.mode ?? "fichiers", domaine: "vaeom.test", aliases: o.aliases ?? ["192.0.2.10"], certificat: resumer(enService), empreinteSpki: empreinteSpki(enService.publicKey), autoriteLocale: null, releve: new Date().toISOString() },
    demandeAd: o.demande ? { etat: "en_attente", creee: new Date().toISOString(), expire: new Date(Date.now() + 30 * 86_400_000).toISOString(), cn: "vaeom.test", san: ["DNS:vaeom.test"], algo: "rsa2048", empreinteSpki: o.demande.empreinteSpki } : null,
    demandeAdExpiree: null,
    autorites: (o.autorites ?? []).map((p) => resumer(new X509Certificate(p))),
  };
  writeFileSync(join(dir, "etat.json"), JSON.stringify(etat));
  if (o.demande) writeFileSync(join(dir, "demande-ad.csr"), o.demande.pem);
  if (o.autorites) writeFileSync(join(dir, "autorites.pem"), o.autorites.join(""));
  const { app, db } = await makeApp({ CERTS_DIR: dir });
  const admin = await setupAdmin(app);
  return { app, db, dir, admin, etat };
}
const audits = (db: Awaited<ReturnType<typeof makeApp>>["db"], action: string) => db.prepare("SELECT actor, detail FROM audit WHERE action = ?").all(action) as { actor: string | null; detail: string }[];
const demandeDeposee = (dir: string) => JSON.parse(readFileSync(join(dir, "attente", "demande.json"), "utf8")) as Record<string, unknown>;

describe("routes Administration → Certificat (ADR-010)", () => {
  const ROUTES = [
    ["POST", "/api/admin/certificat/interne", { confirmeBascule: true }],
    ["POST", "/api/admin/certificat/demande-ad/verifier", { cn: "vaeom.test", san: ["vaeom.test"] }],
    ["POST", "/api/admin/certificat/demande-ad", { cn: "vaeom.test", san: ["vaeom.test"], algo: "rsa3072" }],
    ["DELETE", "/api/admin/certificat/demande-ad", { confirmeAnnulation: true }],
    ["GET", "/api/admin/certificat/demande-ad.csr", undefined],
    ["POST", "/api/admin/certificat/ad/analyse", { fichier: "AAAA" }],
    ["POST", "/api/admin/certificat/ad", { fichier: "AAAA", confirmeInstallation: true }],
    ["POST", "/api/admin/certificat/autorites", { fichier: "AAAA", empreinte: `${"AB:".repeat(31)}AB`, confirmeAutorite: true }],
    ["DELETE", `/api/admin/certificat/autorites/${"ab".repeat(32)}`, { confirmeAutorite: true }],
    ["GET", `/api/admin/certificat/autorites/${"ab".repeat(32)}/fichier`, undefined],
  ] as const;

  it("administrateur seulement : 403 pour un sous-administrateur et un utilisateur, rien n'est écrit", async () => {
    const { app, db, dir } = await preparer({ demande: nouvelleDemande() });
    const u = await createUser(app, db, "alice");
    const s = await createUser(app, db, "sophie");
    db.prepare("UPDATE users SET sub_admin=1 WHERE username='sophie'").run();
    for (const who of [u, s]) {
      for (const [method, url, payload] of ROUTES) {
        const r = await app.inject({ method, url, headers: auth(who), payload });
        expect(r.statusCode, `${method} ${url}`).toBe(403);
      }
    }
    expect(readdirSync(join(dir, "attente"))).toEqual([]);
  });

  it("état : composant ancien (sans composantVersion) = assistant désactivé ; v3 = activé ; noms proposés", async () => {
    const ancien = await preparer({ version: null });
    const e = (await ancien.app.inject({ url: "/api/admin/certificat", headers: auth(ancien.admin) })).json();
    expect(e).toMatchObject({ composantVersion: 2, adDisponible: false, demandeAd: null, autorites: [] });
    const r = await ancien.app.inject({ method: "POST", url: "/api/admin/certificat/demande-ad", headers: auth(ancien.admin), payload: { cn: "vaeom.test", san: ["vaeom.test"], algo: "rsa3072" } });
    expect(r.statusCode).toBe(412);
    expect(r.json().error).toContain("sudo bash install.sh");
    expect((await ancien.app.inject({ method: "POST", url: "/api/admin/certificat/interne", headers: auth(ancien.admin), payload: { confirmeBascule: true } })).statusCode).toBe(412);
    expect(readdirSync(join(ancien.dir, "attente"))).toEqual([]);
    const v3 = await preparer();
    expect((await v3.app.inject({ url: "/api/admin/certificat", headers: auth(v3.admin) })).json()).toMatchObject({
      composantVersion: 3, adDisponible: true, nomsProposes: { cn: "vaeom.test", san: ["vaeom.test", "192.0.2.10"] },
    });
  });

  it("noms : vérification (normalisés, avertissement pour un nom hors installation, erreur pour une entrée hostile)", async () => {
    const { app, admin } = await preparer();
    const v = (b: object) => app.inject({ method: "POST", url: "/api/admin/certificat/demande-ad/verifier", headers: auth(admin), payload: b });
    const ok = (await v({ cn: "VAEOM.test", san: ["vaeom.test", "192.0.2.10", "Ailleurs.exemple.local", "vaeom.test"] })).json();
    expect(ok).toMatchObject({ cn: "vaeom.test", san: ["vaeom.test", "192.0.2.10", "ailleurs.exemple.local"], erreur: null });
    expect(ok.avertissements).toHaveLength(1);
    expect(ok.avertissements[0]).toContain("ne mène peut-être pas à ce serveur");
    expect((await v({ cn: "vaeom.test", san: ["vaeom.test", "*.exemple.local"] })).json().erreur).toContain("génériques");
    expect((await v({ cn: "vaeom.test", san: ["vaeom.test"], extra: 1 })).statusCode).toBe(400);
  });

  it("création : demande exacte déposée (type, noms validés, aucune clé), audit avec les noms ; refus sans rien écrire ; ECDSA caché", async () => {
    const { app, admin, dir, db } = await preparer();
    const creer = (b: object) => app.inject({ method: "POST", url: "/api/admin/certificat/demande-ad", headers: auth(admin), payload: b });
    expect((await creer({ cn: "vaeom.test", san: ["vaeom.test", "x;y"], algo: "rsa3072" })).statusCode).toBe(400);
    expect((await creer({ cn: "vaeom.test", san: ["vaeom.test"], algo: "p256" })).statusCode).toBe(400);
    expect((await creer({ cn: "autre.test", san: ["autre.test"], algo: "rsa3072" })).json().error).toContain("adresse officielle");
    expect(readdirSync(join(dir, "attente"))).toEqual([]);
    const r = await creer({ cn: "vaeom.test", san: ["vaeom.test", "192.0.2.10", "Ailleurs.exemple.local"], algo: "rsa3072" });
    expect(r.statusCode).toBe(200);
    expect(readdirSync(join(dir, "attente"))).toEqual(["demande.json"]);
    const d = demandeDeposee(dir);
    expect(Object.keys(d).sort()).toEqual(["algo", "at", "cn", "id", "san", "type"]);
    expect(lireDemande(JSON.stringify(d))).toMatchObject({ type: "creer_demande_ad", cn: "vaeom.test", algo: "rsa3072" });
    expect(d.san).toEqual(["vaeom.test", "192.0.2.10", "ailleurs.exemple.local"]);
    const a = audits(db, "certificat.demande_ad");
    expect(a).toHaveLength(1);
    expect(a[0]!.detail).toContain("SAN=vaeom.test, 192.0.2.10, ailleurs.exemple.local");
    expect(a[0]!.detail).toContain("ne mène peut-être pas");
    expect((await creer({ cn: "vaeom.test", san: ["vaeom.test"], algo: "rsa3072" })).statusCode).toBe(409);
  });

  it("une seule demande en attente ; annulation de celle-ci (empreinte prise côté serveur) ; .csr téléchargé et journalisé", async () => {
    const dm = nouvelleDemande();
    const { app, admin, dir, db } = await preparer({ demande: dm });
    const e = (await app.inject({ url: "/api/admin/certificat", headers: auth(admin) })).json();
    expect(e.demandeAd).toMatchObject({ empreinteSpki: dm.empreinteSpki, pem: dm.pem });
    expect((await app.inject({ method: "POST", url: "/api/admin/certificat/demande-ad", headers: auth(admin), payload: { cn: "vaeom.test", san: ["vaeom.test"], algo: "rsa3072" } })).statusCode).toBe(409);
    const csr = await app.inject({ url: "/api/admin/certificat/demande-ad.csr", headers: auth(admin) });
    expect(csr.statusCode).toBe(200);
    expect(csr.headers["content-disposition"]).toBe("attachment; filename=\"demande-vaeom.test.csr\"");
    expect(csr.body).toBe(dm.pem);
    expect(csr.body).not.toContain("PRIVATE");
    expect(audits(db, "certificat.demande_telechargee")).toHaveLength(1);
    // Revue lot-certs-ad (app L2) : confirmation explicite exigée.
    expect((await app.inject({ method: "DELETE", url: "/api/admin/certificat/demande-ad", headers: auth(admin), payload: {} })).statusCode).toBe(400);
    expect((await app.inject({ method: "DELETE", url: "/api/admin/certificat/demande-ad", headers: auth(admin), payload: { confirmeAnnulation: false } })).statusCode).toBe(400);
    expect(readdirSync(join(dir, "attente"))).toEqual([]);
    const an = await app.inject({ method: "DELETE", url: "/api/admin/certificat/demande-ad", headers: auth(admin), payload: { confirmeAnnulation: true } });
    expect(an.statusCode).toBe(200);
    expect(demandeDeposee(dir)).toMatchObject({ type: "annuler_demande_ad", empreinteSpki: dm.empreinteSpki });
    expect(audits(db, "certificat.demande_annulation")).toHaveLength(1);
    const sans = await preparer();
    expect((await sans.app.inject({ method: "DELETE", url: "/api/admin/certificat/demande-ad", headers: auth(sans.admin), payload: { confirmeAnnulation: true } })).statusCode).toBe(404);
    expect((await sans.app.inject({ url: "/api/admin/certificat/demande-ad.csr", headers: auth(sans.admin) })).statusCode).toBe(404);
  });

  it("création et annulation limitées (5 par heure, et 3 dépôts en 10 minutes pour tout le serveur, S-48)", async () => {
    const { app, admin, dir, db } = await preparer();
    const codes: number[] = [];
    for (let k = 0; k < 6; k++) {
      rmSync(join(dir, "attente", "demande.json"), { force: true });
      codes.push((await app.inject({ method: "POST", url: "/api/admin/certificat/demande-ad", headers: auth(admin), payload: { cn: "vaeom.test", san: ["vaeom.test"], algo: "rsa2048" } })).statusCode);
    }
    // Plafond global (protège vaeom-certs.service de StartLimitBurst=5 en 10 minutes) atteint avant celui de la route.
    expect(codes).toEqual([200, 200, 200, 429, 429, 429]);
    expect(audits(db, "certificat.plafond").length).toBeGreaterThanOrEqual(1);
    // Le plafond vaut pour tous les types de demande (ici, le passage au certificat local).
    rmSync(join(dir, "attente", "demande.json"), { force: true });
    const r = await app.inject({ method: "POST", url: "/api/admin/certificat/interne", headers: auth(admin), payload: { confirmeBascule: true } });
    expect(r.statusCode).toBe(429);
    expect(r.json().error).toContain("10 minutes");
  });

  it("aperçu du fichier rendu : clé et PFX refusés, jamais renvoyés ni journalisés (seulement le fait) ; demande reconnue ; rien n'est écrit", async () => {
    const dm = nouvelleDemande();
    const { app, admin, dir, db } = await preparer({ demande: dm });
    const ap = (fichier: string | Buffer) => app.inject({ method: "POST", url: "/api/admin/certificat/ad/analyse", headers: auth(admin), payload: { fichier: b64(fichier) } });
    const cle = await ap(j.ok.cert + j.ok.cle);
    expect(cle.json()).toMatchObject({ genre: "cle", ok: false });
    expect(cle.body).not.toContain("PRIVATE");
    expect((await ap(fichiersDivers(j).pfx)).json()).toMatchObject({ genre: "pfx", ok: false });
    const au = audits(db, "certificat.cle_refusee");
    expect(au).toHaveLength(2);
    expect(au.map((x) => x.detail).join()).not.toMatch(/BEGIN|MII/);
    expect((await ap(dm.pem)).json()).toMatchObject({ genre: "demande", ok: false });
    const cert = signerCsr(j, dm.pem);
    const p7 = pkcs7(j, [cert, j.inter.cert, j.racine.cert], "DER");
    const bon = (await ap(p7)).json();
    expect(bon).toMatchObject({ genre: "chaine", format: "pkcs7", ok: true, correspond: true, chaineComplete: true, nbCertificats: 3 });
    expect(JSON.stringify(bon)).not.toContain("BEGIN");
    expect(readdirSync(join(dir, "attente"))).toEqual([]);
  });

  it("dépôt du fichier rendu : clic « Installer » exigé, certificats seuls déposés (aucune clé), demande exacte ; clé refusée sans rien écrire", async () => {
    const dm = nouvelleDemande();
    const { app, admin, dir, db } = await preparer({ demande: dm });
    const cert = signerCsr(j, dm.pem);
    const p7 = b64(pkcs7(j, [cert, j.inter.cert, j.racine.cert], "PEM"));
    const dep = (b: object) => app.inject({ method: "POST", url: "/api/admin/certificat/ad", headers: auth(admin), payload: b });
    expect((await dep({ fichier: p7 })).statusCode).toBe(400);
    expect((await dep({ fichier: p7, confirmeInstallation: false })).statusCode).toBe(400);
    const k = await dep({ fichier: b64(j.ok.cle), confirmeInstallation: true });
    expect(k.statusCode).toBe(400);
    expect(k.json().error).toContain("clé privée");
    expect((await dep({ fichier: b64(fichiersDivers(j).pfx), confirmeInstallation: true })).statusCode).toBe(400);
    expect((await dep({ fichier: b64(cert), confirmeInstallation: true })).json().error).toContain("chaîne incomplète");
    expect(readdirSync(join(dir, "attente"))).toEqual([]);
    const r = await dep({ fichier: p7, confirmeInstallation: true });
    expect(r.statusCode).toBe(200);
    expect(readdirSync(join(dir, "attente")).sort()).toEqual(["demande.json", "fullchain.pem"]);
    expect(readFileSync(join(dir, "attente", "fullchain.pem"), "utf8")).not.toContain("PRIVATE");
    const d = demandeDeposee(dir);
    expect(lireDemande(JSON.stringify(d))).toMatchObject({ type: "installer_ad", empreinte: new X509Certificate(cert).fingerprint256, confirmeEmetteur: false, confirmeBascule: false });
    expect(audits(db, "certificat.ad_depose")[0]!.detail).toContain(dm.empreinteSpki);
  });

  it("dépôt depuis le mode local : confirmation de bascule exigée puis transmise", async () => {
    const dm = nouvelleDemande();
    const { app, admin, dir } = await preparer({ demande: dm, mode: "internal" });
    const p7 = b64(pkcs7(j, [signerCsr(j, dm.pem), j.inter.cert, j.racine.cert], "DER"));
    const sans = await app.inject({ method: "POST", url: "/api/admin/certificat/ad", headers: auth(admin), payload: { fichier: p7, confirmeInstallation: true } });
    expect(sans.json().error).toContain("confirmation requise");
    const avec = await app.inject({ method: "POST", url: "/api/admin/certificat/ad", headers: auth(admin), payload: { fichier: p7, confirmeInstallation: true, confirmeBascule: true } });
    expect(avec.statusCode).toBe(200);
    expect(demandeDeposee(dir).confirmeBascule).toBe(true);
  });

  it("mode local : confirmation exigée ; déjà local = 409 ; demande exacte et journalisée", async () => {
    const { app, admin, dir, db } = await preparer({ mode: "fichiers" });
    const loc = (b: object) => app.inject({ method: "POST", url: "/api/admin/certificat/interne", headers: auth(admin), payload: b });
    expect((await loc({})).statusCode).toBe(400);
    expect((await loc({ confirmeBascule: false })).statusCode).toBe(400);
    expect((await loc({ confirmeBascule: true })).statusCode).toBe(200);
    expect(Object.keys(demandeDeposee(dir)).sort()).toEqual(["at", "confirmeBascule", "id", "type"]);
    expect(lireDemande(readFileSync(join(dir, "attente", "demande.json")))).toMatchObject({ type: "interne", confirmeBascule: true });
    expect(audits(db, "certificat.mode_local_demande")[0]!.detail).toContain("fichiers");
    const deja = await preparer({ mode: "internal" });
    expect((await deja.app.inject({ method: "POST", url: "/api/admin/certificat/interne", headers: auth(deja.admin), payload: { confirmeBascule: true } })).statusCode).toBe(409);
  });

  it("autorités : empreinte confirmée exigée, feuille refusée, ajout exact ; retrait ; téléchargement .crt", async () => {
    const { app, admin, dir, db } = await preparer();
    const racine = new X509Certificate(j.racine.cert);
    const ajout = (b: object) => app.inject({ method: "POST", url: "/api/admin/certificat/autorites", headers: auth(admin), payload: b });
    expect((await ajout({ fichier: b64(j.racine.cert), empreinte: racine.fingerprint256 })).statusCode).toBe(400);
    expect((await ajout({ fichier: b64(j.racine.cert), empreinte: new X509Certificate(j.inter.cert).fingerprint256, confirmeAutorite: true })).json().error).toContain("introuvable");
    expect((await ajout({ fichier: b64(j.ok.cert), empreinte: new X509Certificate(j.ok.cert).fingerprint256, confirmeAutorite: true })).json().error).toContain("CA:TRUE");
    expect(readdirSync(join(dir, "attente"))).toEqual([]);
    const p7 = pkcs7(j, [j.ok.cert, j.inter.cert, j.racine.cert], "DER");
    expect((await ajout({ fichier: b64(p7), empreinte: racine.fingerprint256, confirmeAutorite: true })).statusCode).toBe(200);
    expect(lireDemande(JSON.stringify(demandeDeposee(dir)))).toMatchObject({ type: "autorite", action: "ajouter", empreinte: racine.fingerprint256 });
    expect(new X509Certificate(readFileSync(join(dir, "attente", "fullchain.pem"))).fingerprint256).toBe(racine.fingerprint256);
    expect(audits(db, "certificat.autorite_demande")[0]!.detail).toContain(racine.fingerprint256);

    const avec = await preparer({ autorites: [j.racine.cert] });
    const hex = racine.fingerprint256.replaceAll(":", "").toLowerCase();
    const crt = await avec.app.inject({ url: `/api/admin/certificat/autorites/${hex}/fichier`, headers: auth(avec.admin) });
    expect(crt.statusCode).toBe(200);
    expect(crt.headers["content-disposition"]).toBe("attachment; filename=\"autorite-entreprise.crt\"");
    expect(new X509Certificate(crt.body).fingerprint256).toBe(racine.fingerprint256);
    expect((await avec.app.inject({ method: "DELETE", url: `/api/admin/certificat/autorites/${"0".repeat(64)}`, headers: auth(avec.admin), payload: { confirmeAutorite: true } })).statusCode).toBe(404);
    expect((await avec.app.inject({ method: "DELETE", url: `/api/admin/certificat/autorites/${hex}`, headers: auth(avec.admin), payload: {} })).statusCode).toBe(400);
    expect((await avec.app.inject({ method: "DELETE", url: `/api/admin/certificat/autorites/${hex}`, headers: auth(avec.admin), payload: { confirmeAutorite: true } })).statusCode).toBe(200);
    expect(demandeDeposee(avec.dir)).toMatchObject({ type: "autorite", action: "retirer", empreinte: racine.fingerprint256 });
    expect((await avec.app.inject({ method: "POST", url: "/api/admin/certificat/autorites", headers: auth(avec.admin), payload: { fichier: b64(j.racine.cert), empreinte: racine.fingerprint256, confirmeAutorite: true } })).statusCode).toBe(409);
  });

  it("résultats de root journalisés une fois (au nom de l'auteur) ; expiration d'une demande journalisée une fois (système)", async () => {
    const { app, admin, dir, db } = await preparer();
    await app.inject({ method: "POST", url: "/api/admin/certificat/demande-ad", headers: auth(admin), payload: { cn: "vaeom.test", san: ["vaeom.test"], algo: "rsa3072" } });
    const id = demandeDeposee(dir).id;
    rmSync(join(dir, "attente", "demande.json"));
    const dm = nouvelleDemande();
    const etat = JSON.parse(readFileSync(join(dir, "etat.json"), "utf8"));
    writeFileSync(join(dir, "etat.json"), JSON.stringify({ ...etat, type: "creer_demande_ad", etat: "demande_creee", id, demandeAd: { etat: "en_attente", creee: etat.maj, expire: etat.maj, cn: "vaeom.test", san: ["DNS:vaeom.test"], algo: "rsa3072", empreinteSpki: dm.empreinteSpki } }));
    for (let k = 0; k < 2; k++) await app.inject({ url: "/api/admin/certificat", headers: auth(admin) });
    const cr = audits(db, "certificat.demande_creee");
    expect(cr).toEqual([{ actor: "admin", detail: expect.stringContaining(dm.empreinteSpki) }]);
    writeFileSync(join(dir, "etat.json"), JSON.stringify({ ...etat, demandeAdExpiree: { empreinteSpki: dm.empreinteSpki, cn: "vaeom.test", expiree: etat.maj } }));
    for (let k = 0; k < 2; k++) await app.inject({ url: "/api/admin/certificat", headers: auth(admin) });
    expect(audits(db, "certificat.demande_expiree")).toEqual([{ actor: null, detail: expect.stringContaining("30 jours") }]);
  });

  it("temps réel : un signal « certificat » aux administrateurs seulement, après une écriture ; rien pour un aperçu", async () => {
    const { app, admin, db } = await preparer();
    await createUser(app, db, "alice");
    const adminId = (db.prepare("SELECT id FROM users WHERE username='admin'").get() as { id: number }).id;
    app.events.open(-1, "espion");
    const spy = vi.spyOn(app.events, "publish");
    const recus = () => new Set(spy.mock.calls.filter(([, e]) => (e as LiveEvent).type === "certificat").flatMap(([u]) => [...u]));
    await app.inject({ method: "POST", url: "/api/admin/certificat/demande-ad/verifier", headers: auth(admin), payload: { cn: "vaeom.test", san: ["vaeom.test"] } });
    expect(recus().size).toBe(0);
    await app.inject({ method: "POST", url: "/api/admin/certificat/interne", headers: auth(admin), payload: { confirmeBascule: true } });
    expect([...recus()]).toEqual([adminId]);
  });

  it("état falsifié (demande ou autorités hors format) : ignoré, jamais une erreur", async () => {
    const { app, admin, dir } = await preparer();
    const etat = JSON.parse(readFileSync(join(dir, "etat.json"), "utf8"));
    writeFileSync(join(dir, "etat.json"), JSON.stringify({ ...etat, demandeAd: { etat: "en_attente", cn: "x", san: Array(30).fill("DNS:x"), empreinteSpki: "../" } }));
    const r = await app.inject({ url: "/api/admin/certificat", headers: auth(admin) });
    expect(r.statusCode).toBe(200);
    expect(r.json().etat).toBeNull();
    expect(existsSync(join(dir, "attente"))).toBe(true);
  });
});

describe("clé de la demande : jamais lisible par l'application", () => {
  it("aucun chemin de clé ni dossier demande-ad dans le code de l'application ; la demande ne contient que la clé publique", () => {
    const src = readdirSync(new URL("../src/", import.meta.url)).filter((f) => f.endsWith(".ts")).map((f) => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8")).join("\n");
    // Seuls la demande publiée (demande-ad.csr) et les routes /demande-ad sont connus ; jamais le dossier de la clé.
    expect(src).not.toMatch(/join\([^)]*"demande-ad"|vaeom-certs\/demande-ad|demande-ad\/key/);
    expect(src).toContain("\"demande-ad.csr\"");
    const d = nouvelleDemande();
    expect(d.pem).not.toContain("PRIVATE");
    // La clé publique de la demande est bien celle de la clé générée (aucune autre clé n'y figure).
    expect(empreinteSpki(createPublicKey(createPrivateKey(d.privateKey.export({ type: "pkcs8", format: "pem" }))))).toBe(d.empreinteSpki);
  });
});

describe("revue de sécurité lot-certs-ad : correctifs", () => {
  it("root M1 : zone d'attente vidée sans récursion ; demande.json en dossier non vide mis de côté (pas de boucle), son contenu intact", () => {
    const d = mkdtempSync(join(tmpdir(), "vaeom-zone-"));
    try {
      writeFileSync(join(d, "fullchain.pem"), "x");
      writeFileSync(join(d, "key.pem"), "x");
      mkdirSync(join(d, "demande.json", "sous"), { recursive: true });
      writeFileSync(join(d, "demande.json", "sous", "precieux"), "à garder");
      viderZone((nom) => join(d, nom));
      const restes = readdirSync(d);
      expect(restes).not.toContain("fullchain.pem");
      expect(restes).not.toContain("key.pem");
      expect(restes).not.toContain("demande.json");
      const cote = restes.find((n) => n.startsWith(".refuse-"))!;
      expect(readFileSync(join(d, cote, "sous", "precieux"), "utf8")).toBe("à garder");
      mkdirSync(join(d, "demande.json"));
      viderZone((nom) => join(d, nom));
      expect(existsSync(join(d, "demande.json"))).toBe(false);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("root L1 : caractère non ASCII refusé AVANT la mise en minuscules (signe kelvin) ; IP non spécifiée, boucle locale, IPv4 dans IPv6 refusées", () => {
    const n = (x: string, cn = "a.test") => () => validerNoms({ cn, san: ["a.test", x] });
    expect(n("\u212Aa.test")).toThrow("ASCII");
    expect(() => validerNoms({ cn: "\u212Aa.test", san: ["ka.test"] })).toThrow("ASCII");
    expect(n("t\u0430ches.test")).toThrow(); // « а » cyrillique
    for (const ip of ["::ffff:192.0.2.20", "::ffff:c000:214", "::", "::1", "0:0:0:0:0:0:0:1", "127.0.0.1", "127.1.2.3", "0.0.0.0"]) expect(n(ip), ip).toThrow("adresse IP refusée");
    expect(ipInterdite("192.0.2.20")).toBe(false);
    expect(ipInterdite("2001:db8::1")).toBe(false);
    expect(validerNoms({ cn: "a.test", san: ["a.test", "2001:db8::1", "192.0.2.20"] }).san).toHaveLength(3);
  });

  it("root L2 : date d'expiration illisible = demande expirée", () => {
    expect(demandeExpiree("pas une date")).toBe(true);
    expect(demandeExpiree(undefined)).toBe(true);
    expect(demandeExpiree(new Date(Date.now() - 1000).toISOString())).toBe(true);
    expect(demandeExpiree(new Date(Date.now() + 86_400_000).toISOString())).toBe(false);
  });

  it("root L3 : clé en attente illisible = refus (jamais une exception)", () => {
    expect(lireCleAttente("-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n")).toBeNull();
    expect(lireCleAttente(Buffer.from([0x30, 0x03, 1, 2, 3]))).toBeNull();
    const { privateKey } = genererCle("p256");
    expect(lireCleAttente(privateKey.export({ type: "pkcs8", format: "pem" }))?.asymmetricKeyType).toBe("ec");
  });

  it("root L4 et L5 : fichiers fournis effacés en mode local ; restes *.nouveau de demande-ad/ repérés", () => {
    expect(fichiersFournisAEffacer("internal", true, false)).toBe(true);
    expect(fichiersFournisAEffacer("internal", false, true)).toBe(true);
    expect(fichiersFournisAEffacer("internal", false, false)).toBe(false);
    expect(fichiersFournisAEffacer("fichiers", true, true)).toBe(false);
    expect(fichiersFournisAEffacer(undefined, true, true)).toBe(false);
    expect(restesAtomiques(["key.pem", "key.pem.nouveau", "demande.json.nouveau", "demande.json", 3])).toEqual(["key.pem.nouveau", "demande.json.nouveau"]);
  });

  it("app L1 : clé privée en DER binaire (PKCS#8, PKCS#1, SEC1, PKCS#8 chiffré) reconnue et refusée, journalisée sans contenu", async () => {
    const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
    const ec = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey;
    const cles = [
      rsa.export({ type: "pkcs8", format: "der" }), rsa.export({ type: "pkcs1", format: "der" }),
      ec.export({ type: "pkcs8", format: "der" }), ec.export({ type: "sec1", format: "der" }),
      rsa.export({ type: "pkcs8", format: "der", cipher: "aes-256-cbc", passphrase: "essai" }),
    ];
    for (const k of cles) {
      expect(estCleDer(k)).toBe(true);
      expect(reconnaitre(k).genre).toBe("cle");
    }
    expect(estCleDer(Buffer.from(new X509Certificate(j.ok.cert).raw))).toBe(false);
    expect(estCleDer(fichiersDivers(j).csrDer)).toBe(false);
    expect(estCleDer(pkcs7(j, [j.ok.cert], "DER"))).toBe(false);
    const { app, admin, db } = await preparer({ demande: nouvelleDemande() });
    const r = await app.inject({ method: "POST", url: "/api/admin/certificat/ad/analyse", headers: auth(admin), payload: { fichier: cles[4]!.toString("base64") } });
    expect(r.json()).toMatchObject({ genre: "cle", ok: false });
    const au = audits(db, "certificat.cle_refusee");
    expect(au).toHaveLength(1);
    expect(au[0]!.detail).toBe("clé privée refusée, non enregistrée");
  });

  it("app L3 : PKCS#7 accepté seulement avec un encapContentInfo « data » sans contenu", () => {
    const cert = Buffer.from(new X509Certificate(j.ok.cert).raw);
    const p7 = (encap: Buffer) => derTlv(0x30, Buffer.concat([derOid("1.2.840.113549.1.7.2"), derTlv(0xa0, derTlv(0x30, Buffer.concat([
      Buffer.from([0x02, 0x01, 0x01]), derTlv(0x31, Buffer.alloc(0)), encap, derTlv(0xa0, cert), derTlv(0x31, Buffer.alloc(0)),
    ])))]));
    expect(certificatsPkcs7(p7(derTlv(0x30, derOid("1.2.840.113549.1.7.1"))))).toHaveLength(1);
    expect(() => certificatsPkcs7(p7(derTlv(0x30, Buffer.concat([derOid("1.2.840.113549.1.7.1"), derTlv(0xa0, derTlv(0x04, Buffer.from("x")))]))))).toThrow("contenu inattendu");
    expect(() => certificatsPkcs7(p7(derTlv(0x30, derOid("1.2.840.113549.1.9.16.1.4"))))).toThrow("contenu inattendu");
  });
});
