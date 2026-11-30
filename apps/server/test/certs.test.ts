import { X509Certificate, createPrivateKey, createPublicKey } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { effacerEntree } from "../../../deploy/certs/vaeom-certs.mjs";
import { PERIME_MS, analyser, blocsPem, caddyEnvFichiers, lireCaddyEnv, lireDemande, lireManifeste, perime, planReprise, resumer } from "../../../deploy/certs/verif.mjs";
import { genererJeu, type Jeu } from "./certs-outils.js";
import { auth, createUser, makeApp, setupAdmin } from "./helpers.js";

let j: Jeu;
beforeAll(() => {
  j = genererJeu();
}, 60_000);
afterAll(() => {
  if (j) rmSync(j.dir, { recursive: true, force: true });
});

const JOUR = 86_400_000;
const INTER = "CN=Intermediaire Test Vaeom";
const empreinte = (pem: string) => new X509Certificate(pem).fingerprint256;
const base = () => ({ certificat: j.ok.cert, chaine: j.inter.cert, cle: j.ok.cle, domaine: "vaeom.test", actuel: { mode: "fichiers", emetteur: INTER } });
const erreurs = (p: Parameters<typeof analyser>[0]) => analyser(p).erreurs.join(" | ");

describe("validation d'un certificat déposé (deploy/certs/verif.mjs, ADR-008)", () => {
  it("cas nominal : certificat, clé et chaîne séparés ; fichiers reconstruits, clé en PKCS#8", () => {
    const a = analyser(base());
    expect(a.erreurs).toEqual([]);
    expect(a.ok).toBe(true);
    expect(a.resume?.san).toContain("DNS:vaeom.test");
    expect(a.resume?.emetteur).toBe(INTER);
    expect(a.chaine.map((c) => c.empreinte)).toEqual([empreinte(j.ok.cert), empreinte(j.inter.cert)]);
    expect(a.fullchain!.match(/BEGIN CERTIFICATE/g)).toHaveLength(2);
    expect(a.cle!.startsWith("-----BEGIN PRIVATE KEY-----")).toBe(true);
    // Même clé, réécrite : la clé publique est identique.
    expect(createPublicKey(createPrivateKey(a.cle!)).export({ type: "spki", format: "pem" })).toBe(createPublicKey(createPrivateKey(j.ok.cle)).export({ type: "spki", format: "pem" }));
  });

  it("chaîne complète dans un seul fichier (avec la racine) et clé RSA 2048", () => {
    const a = analyser({ ...base(), certificat: j.okRsa.cert + j.inter.cert + j.racine.cert, chaine: "", cle: j.okRsa.cle });
    expect(a.erreurs).toEqual([]);
    expect(a.chaine).toHaveLength(3);
  });

  it("chaîne dans le désordre : remise dans l'ordre, signalée", () => {
    const a = analyser({ ...base(), certificat: j.racine.cert + j.ok.cert, chaine: j.inter.cert });
    expect(a.ok).toBe(true);
    expect(a.avertissements.join()).toContain("remise dans l'ordre");
    expect(a.chaine.map((c) => c.empreinte)).toEqual([empreinte(j.ok.cert), empreinte(j.inter.cert), empreinte(j.racine.cert)]);
    const sortie = blocsPem(a.fullchain!, "x").blocs.map((b) => new X509Certificate(b.der).fingerprint256);
    expect(sortie[0]).toBe(empreinte(j.ok.cert));
  });

  it("certificat sans lien avec la chaîne : refusé", () => {
    expect(erreurs({ ...base(), chaine: j.inter.cert + j.autreRacine.cert })).toContain("sans lien");
  });

  it("clé qui ne correspond pas au certificat : refusée", () => {
    expect(erreurs({ ...base(), cle: j.okRsa.cle })).toContain("ne correspond");
  });

  it("dates : expiré, quasi expiré (moins de 7 jours) refusés ; moins de 30 jours averti ; pas encore valide refusé", () => {
    const t = Date.now();
    expect(erreurs({ ...base(), maintenant: new Date(t + 400 * JOUR) })).toContain("expiré");
    expect(erreurs({ ...base(), maintenant: new Date(t + 360 * JOUR) })).toContain("quasi expiré");
    const proche = analyser({ ...base(), maintenant: new Date(t + 345 * JOUR) });
    expect(proche.ok).toBe(true);
    expect(proche.avertissements.join()).toMatch(/expire dans \d+ jours/);
    expect(erreurs({ ...base(), maintenant: new Date(t - 2 * JOUR) })).toContain("pas encore valide");
  });

  it("SAN absent : refusé (le nom commun ne suffit pas)", () => {
    expect(erreurs({ ...base(), certificat: j.sansSan.cert, cle: j.sansSan.cle })).toContain("SAN");
  });

  it("RSA 1024 refusé ; SHA-1 refusé", () => {
    expect(erreurs({ ...base(), certificat: j.rsa1024.cert, cle: j.rsa1024.cle })).toContain("RSA 1024");
    expect(erreurs({ ...base(), certificat: j.sha1.cert, cle: j.sha1.cle })).toMatch(/SHA-1/);
  });

  it("clé chiffrée refusée (PKCS#8 chiffré et ancien format Proc-Type)", () => {
    expect(erreurs({ ...base(), cle: j.cleChiffree })).toContain("chiffrée");
    const ancienne = "-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,0011\n\nAAAA\n-----END RSA PRIVATE KEY-----\n";
    expect(erreurs({ ...base(), cle: ancienne })).toContain("chiffrée");
  });

  it("bloc PEM étranger, clé dans le certificat, deux clés, PEM mal formé : refusés", () => {
    const pub = createPublicKey(createPrivateKey(j.ok.cle)).export({ type: "spki", format: "pem" }).toString();
    expect(erreurs({ ...base(), chaine: j.inter.cert + pub })).toContain("PUBLIC KEY");
    expect(erreurs({ ...base(), certificat: j.ok.cert + j.ok.cle })).toContain("clé privée");
    expect(erreurs({ ...base(), cle: j.ok.cle + j.okRsa.cle })).toContain("un seul bloc");
    expect(erreurs({ ...base(), certificat: j.ok.cert.replace("-----END CERTIFICATE-----", "") })).toContain("non fermé");
    expect(erreurs({ ...base(), certificat: j.ok.cert.replace(/\n([A-Za-z0-9+/]{10})/, "\n$1!") })).toContain("caractère inattendu");
  });

  it("texte hors des blocs : ignoré, signalé, jamais réécrit", () => {
    const a = analyser({ ...base(), certificat: `Bag Attributes\nsubject=CN = vaeom.test\n${j.ok.cert}` });
    expect(a.ok).toBe(true);
    expect(a.avertissements.join()).toContain("hors des blocs");
    expect(a.fullchain).not.toContain("Bag Attributes");
  });

  it("tailles : 64 Kio de certificats, 10 certificats, 16 Kio de clé au plus", () => {
    expect(erreurs({ ...base(), chaine: j.inter.cert + "x".repeat(65 * 1024) })).toContain("64 Kio");
    expect(erreurs({ ...base(), chaine: j.inter.cert.repeat(10) })).toContain("10 certificats");
    expect(erreurs({ ...base(), cle: j.ok.cle + " ".repeat(17 * 1024) })).toContain("16 Kio");
  });

  it("feuille d'autorité (CA:TRUE) refusée ; usage étendu sans serverAuth refusé", () => {
    expect(erreurs({ ...base(), certificat: j.feuilleCa.cert, cle: j.feuilleCa.cle })).toContain("CA:TRUE");
    expect(erreurs({ ...base(), certificat: j.ekuClient.cert, cle: j.ekuClient.cle })).toContain("serverAuth");
  });

  it("noms : domaine officiel exigé, joker d'un seul niveau, avertissement pour chaque autre adresse non couverte", () => {
    expect(erreurs({ ...base(), domaine: "autre.test" })).toContain("ne couvre pas l'adresse officielle");
    expect(analyser({ ...base(), domaine: "app.exemple.test" }).ok).toBe(true);
    expect(erreurs({ ...base(), domaine: "a.b.exemple.test" })).toContain("ne couvre pas");
    const a = analyser({ ...base(), aliases: ["192.0.2.10", "court"] });
    expect(a.ok).toBe(true);
    expect(a.avertissements.filter((m) => m.includes("autre adresse"))).toEqual([expect.stringContaining("« court »")]);
  });

  it("changement d'émetteur : refusé sans confirmation, accepté avec ; même émetteur sans confirmation", () => {
    const autre = { ...base(), certificat: j.autreEmetteur.cert, chaine: "", cle: j.autreEmetteur.cle };
    const sans = analyser(autre);
    expect(sans.ok).toBe(false);
    expect(sans.changementEmetteur).toBe(true);
    expect(sans.erreurs.join()).toContain("émetteur différent");
    const avec = analyser({ ...autre, confirmations: { emetteur: true } });
    expect(avec.ok).toBe(true);
    expect(analyser(base()).changementEmetteur).toBe(false);
  });

  it("passage du mode internal ou Let's Encrypt au certificat fourni : confirmation requise", () => {
    const p = { ...base(), actuel: { mode: "internal", emetteur: null } };
    expect(erreurs(p)).toContain("confirmation requise");
    const a = analyser({ ...p, confirmations: { bascule: true } });
    expect(a.ok).toBe(true);
    expect(a.bascule).toBe(true);
    expect(analyser({ ...base(), actuel: { mode: "letsencrypt", emetteur: null }, confirmations: { bascule: true } }).ok).toBe(true);
  });

  it("magasin de confiance : autorité inconnue = avertissement seulement", () => {
    expect(analyser({ ...base(), racines: [] }).avertissements.join()).toContain("autorité inconnue");
    const connue = analyser({ ...base(), racines: [j.racine.cert] });
    expect(connue.ok).toBe(true);
    expect(connue.avertissements.join()).not.toContain("autorité inconnue");
  });

  it("résumé public : aucun secret, empreinte SHA-256", () => {
    const r = resumer(new X509Certificate(j.ok.cert));
    expect(r.empreinte.split(":").every((o) => /^[0-9A-F]{2}$/.test(o)) && r.empreinte.length === 95).toBe(true);
    expect(JSON.stringify(r)).not.toContain("PRIVATE");
  });
});

describe("demande et caddy.env (composant root)", () => {
  const ok = { id: "a".repeat(32), at: new Date().toISOString(), empreinte: `${"AB:".repeat(31)}AB`, confirmeEmetteur: false, confirmeBascule: false };

  it("demande : exactement les champs attendus, rien d'autre (aucun chemin, domaine ni commande)", () => {
    // ADR-010 : le type « installer » (absent du fichier, compatibilité ADR-008) est ajouté à la lecture.
    expect(lireDemande(JSON.stringify(ok))).toEqual({ type: "installer", ...ok });
    expect(() => lireDemande(JSON.stringify({ ...ok, chemin: "/etc/shadow" }))).toThrow("champs inattendus");
    expect(() => lireDemande(JSON.stringify({ ...ok, id: "../../x" }))).toThrow("identifiant");
    expect(() => lireDemande(JSON.stringify({ ...ok, confirmeBascule: "oui" }))).toThrow("confirmations");
    expect(() => lireDemande(JSON.stringify({ ...ok, empreinte: "x" }))).toThrow("empreinte");
    expect(() => lireDemande(`${JSON.stringify(ok)}${" ".repeat(8200)}`)).toThrow("trop longue");
    expect(() => lireDemande("[]")).toThrow();
    expect(() => lireDemande("{")).toThrow("illisible");
  });

  it("caddy.env : modes reconnus, seules VAEOM_TLS et VAEOM_TLS_KEY changent, valeurs fixes", () => {
    const interne = "# Vaeom\nVAEOM_DOMAIN=vaeom.test\nVAEOM_ALIASES=\"192.0.2.10 court\"\nVAEOM_TLS=\"internal\"\nVAEOM_TLS_KEY=\"\"\n";
    const c = lireCaddyEnv(interne);
    expect(c).toMatchObject({ domaine: "vaeom.test", aliases: ["192.0.2.10", "court"], mode: "internal" });
    const n = caddyEnvFichiers(interne);
    expect(n).toBe("# Vaeom\nVAEOM_DOMAIN=vaeom.test\nVAEOM_ALIASES=\"192.0.2.10 court\"\nVAEOM_TLS=\"/etc/caddy/certs/fullchain.pem\"\nVAEOM_TLS_KEY=\"/etc/caddy/certs/key.pem\"\n");
    expect(lireCaddyEnv(n).mode).toBe("fichiers");
    expect(caddyEnvFichiers(n)).toBe(n);
    expect(lireCaddyEnv("VAEOM_DOMAIN=vaeom.test\nVAEOM_TLS=\"admin@exemple.fr\"\n").mode).toBe("letsencrypt");
    expect(lireCaddyEnv("VAEOM_DOMAIN=vaeom.test\nVAEOM_TLS=\"/etc/caddy/certs/fullchain.pem /etc/caddy/certs/key.pem\"\n").mode).toBe("fichiers");
    expect(caddyEnvFichiers("VAEOM_DOMAIN=vaeom.test\nVAEOM_TLS=\"internal\"\n")).toContain("VAEOM_TLS_KEY=\"/etc/caddy/certs/key.pem\"");
    expect(() => lireCaddyEnv("VAEOM_DOMAIN=\"x;rm -rf /\"\n")).toThrow("VAEOM_DOMAIN");
    expect(() => lireCaddyEnv("VAEOM_DOMAIN=vaeom.test\nVAEOM_ALIASES=\"a $(id)\"\n")).toThrow("VAEOM_ALIASES");
  });
});

describe("routes Administration → Certificat", () => {
  const preparer = async (opts: { composant?: boolean; mode?: string } = {}) => {
    const dir = mkdtempSync(join(tmpdir(), "vaeom-certs-app-"));
    if (opts.composant !== false) {
      mkdirSync(join(dir, "attente"));
      const actuel = { mode: opts.mode ?? "fichiers", domaine: "vaeom.test", aliases: [], certificat: resumer(new X509Certificate(j.ok.cert)), releve: new Date().toISOString() };
      writeFileSync(join(dir, "etat.json"), JSON.stringify({ version: 1, etat: "aucune", id: null, maj: new Date().toISOString(), raison: null, avertissements: [], certificat: null, actuel }));
    }
    const { app, db } = await makeApp({ CERTS_DIR: dir });
    const admin = await setupAdmin(app);
    return { app, db, dir, admin };
  };
  const corps = (o: Record<string, unknown> = {}) => ({ certificat: j.ok.cert, chaine: j.inter.cert, cle: j.ok.cle, ...o });

  it("état : composant présent ou absent (développement, install.sh non relancé)", async () => {
    const { app, admin } = await preparer();
    const r = (await app.inject({ url: "/api/admin/certificat", headers: auth(admin) })).json();
    expect(r).toMatchObject({ composant: true, attente: false, domaine: "vaeom.test", etat: { etat: "aucune", actuel: { mode: "fichiers" } } });
    const absent = await preparer({ composant: false });
    expect((await absent.app.inject({ url: "/api/admin/certificat", headers: auth(absent.admin) })).json()).toMatchObject({ composant: false, etat: null });
    const dep = await absent.app.inject({ method: "POST", url: "/api/admin/certificat", headers: auth(absent.admin), payload: corps() });
    expect(dep.statusCode).toBe(412);
    expect(dep.json().error).toContain("Composant d'installation absent");
  });

  it("réservé à l'administrateur : 403 pour un sous-administrateur et un utilisateur", async () => {
    const { app, db } = await preparer();
    const u = await createUser(app, db, "alice");
    const s = await createUser(app, db, "sophie");
    db.prepare("UPDATE users SET sub_admin=1 WHERE username='sophie'").run();
    for (const who of [u, s]) {
      for (const [method, url] of [["GET", "/api/admin/certificat"], ["POST", "/api/admin/certificat/analyse"], ["POST", "/api/admin/certificat"]] as const) {
        const r = await app.inject({ method, url, headers: auth(who), payload: method === "POST" ? corps() : undefined });
        expect(r.statusCode, `${method} ${url}`).toBe(403);
      }
    }
  });

  it("aperçu : résumé et avertissements, jamais la clé ni la chaîne réécrite, rien n'est écrit", async () => {
    const { app, admin, dir } = await preparer();
    const r = await app.inject({ method: "POST", url: "/api/admin/certificat/analyse", headers: auth(admin), payload: corps() });
    expect(r.statusCode).toBe(200);
    const a = r.json();
    expect(a).toMatchObject({ ok: true, changementEmetteur: false, bascule: false, resume: { empreinte: empreinte(j.ok.cert) } });
    expect(r.body).not.toContain("PRIVATE KEY");
    expect(r.body).not.toContain("BEGIN CERTIFICATE");
    expect(readdirSync(join(dir, "attente"))).toEqual([]);
    expect((await app.inject({ method: "POST", url: "/api/admin/certificat/analyse", headers: auth(admin), payload: { ...corps(), chemin: "/etc" } })).statusCode).toBe(400);
  });

  it("dépôt : trois noms fixes dans la zone d'attente, demande sans chemin ni domaine, audit sans la clé ; une seule demande à la fois", async () => {
    const { app, admin, dir, db } = await preparer();
    const r = await app.inject({ method: "POST", url: "/api/admin/certificat", headers: auth(admin), payload: corps() });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ composant: true, attente: true });
    const att = join(dir, "attente");
    expect(readdirSync(att).sort()).toEqual(["demande.json", "fullchain.pem", "key.pem"]);
    const d = JSON.parse(readFileSync(join(att, "demande.json"), "utf8"));
    expect(Object.keys(d).sort()).toEqual(["at", "confirmeBascule", "confirmeEmetteur", "empreinte", "id"]);
    expect(lireDemande(readFileSync(join(att, "demande.json")))).toMatchObject({ empreinte: empreinte(j.ok.cert), confirmeEmetteur: false, confirmeBascule: false });
    expect(readFileSync(join(att, "key.pem"), "utf8")).toContain("BEGIN PRIVATE KEY");
    const au = db.prepare("SELECT action, detail FROM audit WHERE action LIKE 'certificat.%'").all() as { action: string; detail: string }[];
    expect(au).toHaveLength(1);
    expect(au[0]).toMatchObject({ action: "certificat.depose" });
    expect(au[0]!.detail).toContain(empreinte(j.ok.cert));
    expect(au[0]!.detail).not.toContain("PRIVATE");
    const encore = await app.inject({ method: "POST", url: "/api/admin/certificat", headers: auth(admin), payload: corps() });
    expect(encore.statusCode).toBe(409);
  });

  it("dépôt refusé par la pré-validation : rien n'est écrit", async () => {
    const { app, admin, dir } = await preparer();
    const r = await app.inject({ method: "POST", url: "/api/admin/certificat", headers: auth(admin), payload: corps({ cle: j.okRsa.cle }) });
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toContain("ne correspond");
    expect(readdirSync(join(dir, "attente"))).toEqual([]);
  });

  it("autre émetteur, passage depuis internal : confirmation exigée puis transmise à root", async () => {
    const { app, admin, dir } = await preparer();
    const autre = corps({ certificat: j.autreEmetteur.cert, chaine: "", cle: j.autreEmetteur.cle });
    const sans = await app.inject({ method: "POST", url: "/api/admin/certificat", headers: auth(admin), payload: autre });
    expect(sans.statusCode).toBe(400);
    expect(sans.json().error).toContain("confirmation requise");
    const avec = await app.inject({ method: "POST", url: "/api/admin/certificat", headers: auth(admin), payload: { ...autre, confirmeEmetteur: true } });
    expect(avec.statusCode).toBe(200);
    expect(JSON.parse(readFileSync(join(dir, "attente", "demande.json"), "utf8")).confirmeEmetteur).toBe(true);

    const i = await preparer({ mode: "internal" });
    const ap = (await i.app.inject({ method: "POST", url: "/api/admin/certificat/analyse", headers: auth(i.admin), payload: corps() })).json();
    expect(ap).toMatchObject({ ok: false, bascule: true });
    expect((await i.app.inject({ method: "POST", url: "/api/admin/certificat", headers: auth(i.admin), payload: corps({ confirmeBascule: true }) })).statusCode).toBe(200);
    expect(JSON.parse(readFileSync(join(i.dir, "attente", "demande.json"), "utf8")).confirmeBascule).toBe(true);
  });

  it("résultat du composant root recopié une seule fois dans le journal d'audit, au nom de l'administrateur", async () => {
    const { app, admin, dir, db } = await preparer();
    await app.inject({ method: "POST", url: "/api/admin/certificat", headers: auth(admin), payload: corps() });
    const d = JSON.parse(readFileSync(join(dir, "attente", "demande.json"), "utf8"));
    // Simulation de root : demande traitée, zone d'attente vidée, état écrit.
    for (const n of ["demande.json", "fullchain.pem", "key.pem"]) rmSync(join(dir, "attente", n));
    const etat = JSON.parse(readFileSync(join(dir, "etat.json"), "utf8"));
    writeFileSync(join(dir, "etat.json"), JSON.stringify({ ...etat, etat: "installe", id: d.id, certificat: resumer(new X509Certificate(j.ok.cert)) }));
    for (let k = 0; k < 2; k++) {
      const r = (await app.inject({ url: "/api/admin/certificat", headers: auth(admin) })).json();
      expect(r).toMatchObject({ attente: false, etat: { etat: "installe" } });
    }
    const au = db.prepare("SELECT actor, detail FROM audit WHERE action='certificat.installe'").all() as { actor: string; detail: string }[];
    expect(au).toEqual([{ actor: "admin", detail: expect.stringContaining(empreinte(j.ok.cert)) }]);
    expect(existsSync(join(dir, "attente"))).toBe(true);
  });

  it("état illisible ou falsifié : ignoré (jamais une erreur 500)", async () => {
    const { app, admin, dir } = await preparer();
    writeFileSync(join(dir, "etat.json"), "{\"etat\":\"pirate\"}");
    const r = await app.inject({ url: "/api/admin/certificat", headers: auth(admin) });
    expect(r.statusCode).toBe(200);
    expect(r.json().etat).toBeNull();
    writeFileSync(join(dir, "etat.json"), "x".repeat(70 * 1024));
    expect((await app.inject({ url: "/api/admin/certificat", headers: auth(admin) })).json().etat).toBeNull();
  });

  // Revue de sécurité de la v0.18.0 : un « en_cours » ou une demande sans nouvelle depuis 10 minutes ne bloque plus.
  it("revue v0.18.0 : « en_cours » de plus de 10 minutes tenu pour interrompu ; le dépôt redevient possible", async () => {
    const { app, admin, dir } = await preparer();
    const etat = JSON.parse(readFileSync(join(dir, "etat.json"), "utf8"));
    const ecrire = (maj: string) => writeFileSync(join(dir, "etat.json"), JSON.stringify({ ...etat, etat: "en_cours", id: "a".repeat(32), maj }));
    ecrire(new Date(Date.now() - 60_000).toISOString());
    expect((await app.inject({ url: "/api/admin/certificat", headers: auth(admin) })).json()).toMatchObject({ interrompu: false, attente: false });
    expect((await app.inject({ method: "POST", url: "/api/admin/certificat", headers: auth(admin), payload: corps() })).statusCode).toBe(409);
    ecrire(new Date(Date.now() - PERIME_MS - 60_000).toISOString());
    expect((await app.inject({ url: "/api/admin/certificat", headers: auth(admin) })).json()).toMatchObject({ interrompu: true, attente: false, etat: { etat: "en_cours" } });
    const r = await app.inject({ method: "POST", url: "/api/admin/certificat", headers: auth(admin), payload: corps() });
    expect(r.statusCode).toBe(200);
    expect(readdirSync(join(dir, "attente")).sort()).toEqual(["demande.json", "fullchain.pem", "key.pem"]);
  });

  it("revue v0.18.0 : demande jamais prise en charge depuis plus de 10 minutes (même un dossier) : remplacée au dépôt suivant", async () => {
    const { app, admin, dir } = await preparer();
    const att = join(dir, "attente");
    // Demande récente : 409 (une seule à la fois).
    writeFileSync(join(att, "demande.json"), "{}");
    expect((await app.inject({ method: "POST", url: "/api/admin/certificat", headers: auth(admin), payload: corps() })).statusCode).toBe(409);
    // Abandonnée : plus d'attente affichée, mais « interrompu » ; dépôt accepté, restes remplacés.
    rmSync(join(att, "demande.json"));
    mkdirSync(join(att, "demande.json"));
    writeFileSync(join(att, "demande.json", "dedans"), "x");
    writeFileSync(join(att, "key.pem"), "ancienne");
    const vieux = new Date(Date.now() - PERIME_MS - 60_000);
    utimesSync(join(att, "demande.json"), vieux, vieux);
    expect((await app.inject({ url: "/api/admin/certificat", headers: auth(admin) })).json()).toMatchObject({ attente: false, interrompu: true });
    const r = await app.inject({ method: "POST", url: "/api/admin/certificat", headers: auth(admin), payload: corps() });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ attente: true, interrompu: false });
    expect(lireDemande(readFileSync(join(att, "demande.json")))).toMatchObject({ empreinte: empreinte(j.ok.cert) });
    expect(readFileSync(join(att, "key.pem"), "utf8")).toContain("BEGIN PRIVATE KEY");
  });
});

describe("revue v0.18.0 : composant root (logique testable hors Ubuntu)", () => {
  it("périmé : plus de 10 minutes, ou instant illisible ; un instant futur ne l'est pas", () => {
    const now = Date.parse("2026-11-26T12:00:00Z");
    expect(perime("2026-11-26T11:55:00Z", now)).toBe(false);
    expect(perime("2026-11-26T11:49:00Z", now)).toBe(true);
    expect(perime("2026-11-26T13:00:00Z", now)).toBe(false);
    expect(perime("n'importe quoi", now)).toBe(true);
    expect(perime(null, now)).toBe(true);
  });

  it("reprise au lancement : rien hors « en_cours » ; manifeste de cette demande = restaurer ; sinon rien n'avait changé", () => {
    const id = "b".repeat(32);
    const m = JSON.stringify({ id, avaitFichiers: true, envChange: false });
    expect(planReprise(null, m)).toBeNull();
    expect(planReprise({ etat: "installe", id }, m)).toBeNull();
    expect(planReprise({ etat: "en_cours", id }, m)).toMatchObject({ id, restaurer: { avaitFichiers: true, envChange: false }, raison: expect.stringContaining("interruption pendant") });
    expect(planReprise({ etat: "en_cours", id }, null)).toMatchObject({ restaurer: null, raison: expect.stringContaining("interruption avant") });
    // Manifeste d'une autre demande, falsifié ou incomplet : ignoré (jamais restaurer une sauvegarde étrangère).
    expect(planReprise({ etat: "en_cours", id: "c".repeat(32) }, m)?.restaurer).toBeNull();
    expect(lireManifeste(JSON.stringify({ id, avaitFichiers: "oui", envChange: false }), id)).toBeNull();
    expect(lireManifeste(JSON.stringify({ id, avaitFichiers: true, envChange: false, chemin: "/etc" }), id)).toBeNull();
    expect(lireManifeste("{", id)).toBeNull();
    expect(lireManifeste(m, null)).toBeNull();
  });

  it("effacement prudent (revue lot-certs-ad, M1) : un fichier, un dossier VIDE ; jamais de récursion ; un lien est effacé lui-même, jamais sa cible", () => {
    const d = mkdtempSync(join(tmpdir(), "vaeom-effacer-"));
    try {
      const dehors = join(d, "dehors");
      mkdirSync(dehors);
      writeFileSync(join(dehors, "precieux"), "à garder");
      writeFileSync(join(d, "demande.json"), "{}");
      expect(effacerEntree(join(d, "demande.json"))).toBe(true);
      expect(existsSync(join(d, "demande.json"))).toBe(false);
      expect(effacerEntree(join(d, "absent"))).toBe(false);
      mkdirSync(join(d, "vide"));
      expect(effacerEntree(join(d, "vide"))).toBe(true);
      mkdirSync(join(d, "dossier", "sous"), { recursive: true });
      writeFileSync(join(d, "dossier", "sous", "f"), "x");
      let liens = true;
      try {
        symlinkSync(dehors, join(d, "dossier", "lien"), "junction");
        symlinkSync(dehors, join(d, "lien-dossier"), "junction");
      } catch {
        liens = false; // Windows sans le droit de créer des liens : le reste est vérifié
      }
      // Dossier non vide : refusé, rien n'est parcouru ni effacé dedans.
      expect(() => effacerEntree(join(d, "dossier"))).toThrow();
      expect(readFileSync(join(d, "dossier", "sous", "f"), "utf8")).toBe("x");
      if (liens) {
        expect(effacerEntree(join(d, "lien-dossier"))).toBe(true);
        expect(existsSync(join(d, "lien-dossier"))).toBe(false);
      }
      expect(readFileSync(join(dehors, "precieux"), "utf8")).toBe("à garder");
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});
