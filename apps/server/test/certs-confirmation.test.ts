import { execFileSync } from "node:child_process";
import { X509Certificate, createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  COMPOSANT_VERSION, CONFIRMATION_HEURES, SAUVEGARDES_MAX, analyser, empreinteTexte, exigeConfirmation, lireOperation, lireOrdre, nomSauvegarde, operationConfirmation,
  referenceEnPlace, resumeOperation, sansControle, sauvegardesAEffacer, texteConfirmation, variablesCaddy,
} from "../../../deploy/certs/verif.mjs";
import { DEPOTS_MAX } from "../src/certs.js";
import { genererJeu, type Jeu } from "./certs-outils.js";
import { auth, makeApp, setupAdmin } from "./helpers.js";

/*
 * Audit de sécurité du 2026-12-03, lot 2b (système, certificat, installation) :
 * S-20 (confirmation sur le serveur d'un changement d'émetteur), S-17 / S-18 / S-49 (bacs à sable systemd),
 * S-35 (délais de Caddy), S-45 (terminal de root), S-47 (commandes console dans le bac à sable), S-48 (plafond),
 * S-19 / T-01 / T-02 / S-66 (APT, versions d'Ubuntu, désinstallation). Les fichiers de déploiement sont relus ici :
 * ils ne s'exécutent que sur un vrai serveur (Ubuntu), où ces réglages restent à vérifier (docs/INSTALLATION.md).
 */
const deploy = (f: string) => readFileSync(new URL(`../../../deploy/${f}`, import.meta.url), "utf8");
const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);
const CSI_C1 = String.fromCharCode(0x9b);
const RLO = String.fromCharCode(0x202e);

const resume = (emetteur: string, empreinte = "AA:".repeat(31) + "AA") => ({
  sujet: "CN=vaeom.test", san: ["DNS:vaeom.test"], emetteur, debut: "2026-12-01T00:00:00.000Z", fin: "2027-12-01T00:00:00.000Z", empreinte, serie: "01",
});

describe("S-20 : changement d'émetteur confirmé sur le serveur (verif.mjs)", () => {
  it("le composant publie la version 4 (confirmation sur le serveur)", () => {
    expect(COMPOSANT_VERSION).toBeGreaterThanOrEqual(4);
  });

  it("à confirmer : autre émetteur, changement de mode, passage au certificat local ; pas le renouvellement", () => {
    expect(exigeConfirmation("installer", { changementEmetteur: true, bascule: false })).toBe(true);
    expect(exigeConfirmation("installer", { changementEmetteur: false, bascule: true })).toBe(true);
    expect(exigeConfirmation("installer_ad", { changementEmetteur: true })).toBe(true);
    expect(exigeConfirmation("installer_ad", { bascule: true })).toBe(true);
    expect(exigeConfirmation("interne", null)).toBe(true);
    // Renouvellement par le même émetteur, en mode « fichiers » : inchangé.
    expect(exigeConfirmation("installer", { changementEmetteur: false, bascule: false })).toBe(false);
    expect(exigeConfirmation("installer_ad", { changementEmetteur: false, bascule: false })).toBe(false);
    for (const t of ["creer_demande_ad", "annuler_demande_ad", "autorite"]) expect(exigeConfirmation(t, { changementEmetteur: true, bascule: true })).toBe(false);
  });

  it("référence de la configuration en place : empreinte en mode fichiers, mode seul sinon (certificats qui changent seuls)", () => {
    expect(referenceEnPlace({ mode: "fichiers", certificat: { empreinte: "AB" } })).toBe("fichiers:AB");
    expect(referenceEnPlace({ mode: "internal", certificat: { empreinte: "CD" } })).toBe("internal");
    expect(referenceEnPlace({ mode: "letsencrypt", certificat: null })).toBe("letsencrypt");
    expect(referenceEnPlace(null)).toBe("inconnu");
  });

  it("opération : relue à l'identique, refusée si sa forme change ; ordre = identifiant seul", () => {
    const op = operationConfirmation({ id: "a".repeat(32), type: "installer" }, { mode: "fichiers", certificat: resume("CN=AD Entreprise") }, { mode: "fichiers", certificat: resume("CN=Autre", "BB:".repeat(31) + "BB") }, new Date("2026-12-03T10:00:00Z"));
    expect(op.expire).toBe(new Date(Date.parse("2026-12-03T10:00:00Z") + CONFIRMATION_HEURES * 3_600_000).toISOString());
    expect(op.reference).toBe(`fichiers:${"AA:".repeat(31)}AA`);
    expect(lireOperation(JSON.stringify(op))).toEqual(op);
    expect(lireOperation(JSON.stringify({ ...op, type: "autorite" }))).toBeNull();
    expect(lireOperation(JSON.stringify({ ...op, id: "../x" }))).toBeNull();
    expect(lireOperation(JSON.stringify({ ...op, chemin: "/etc/shadow" }))).toBeNull();
    expect(lireOperation(JSON.stringify({ ...op, avant: { ...op.avant, cle: "x" } }))).toBeNull();
    expect(lireOperation("pas du json")).toBeNull();
    expect(lireOperation(null)).toBeNull();
    const pub = resumeOperation(op)!;
    expect(Object.keys(pub).sort()).toEqual(["apres", "avant", "creee", "expire", "id", "type"]);
    expect(JSON.stringify(pub)).not.toContain("reference");
    expect(lireOrdre(`${op.id}\n`)).toEqual({ id: op.id, resume: null });
    const h = empreinteTexte(texteConfirmation(op));
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(lireOrdre(`${op.id} ${h}\n`)).toEqual({ id: op.id, resume: h });
    expect(lireOrdre(`${op.id} ${h.toUpperCase()}`)).toBeNull();
    expect(lireOrdre(`${op.id} ${h} x`)).toBeNull();
    expect(lireOrdre("oui")).toBeNull();
    expect(lireOrdre(`${op.id}\n${op.id}`)).toBeNull();
    expect(lireOrdre(null)).toBeNull();
    // Même identifiant (il vient de la demande, donc du compte vaeom), autre contenu : autre texte, autre empreinte.
    const autre = operationConfirmation({ id: op.id, type: "installer" }, { mode: "fichiers", certificat: resume("CN=AD Entreprise") }, { mode: "fichiers", certificat: resume("CN=Autre", "DD:".repeat(31) + "DD") }, new Date("2026-12-03T10:00:00Z"));
    expect(empreinteTexte(texteConfirmation(autre))).not.toBe(h);
    // Empreinte des octets UTF-8 exacts (comme « sha256sum resume.txt » dans deploy/vaeom).
    expect(empreinteTexte("é\n")).toBe(createHash("sha256").update(Buffer.from([0xc3, 0xa9, 0x0a])).digest("hex"));
  });

  it("texte affiché à root : avant / après (émetteur, empreinte, dates), sans aucun caractère de contrôle", () => {
    const hostile = `CN=Pirate${ESC}]52;c;ZXZpbA==${BEL}${CSI_C1}2J${RLO}`;
    const op = operationConfirmation({ id: "b".repeat(32), type: "installer" }, { mode: "fichiers", certificat: resume("CN=AD Entreprise") }, { mode: "fichiers", certificat: { ...resume(hostile, "CC:".repeat(31) + "CC"), sujet: hostile } });
    const t = texteConfirmation(op);
    expect(t).toContain("AVANT");
    expect(t).toContain("APRÈS");
    expect(t).toContain("CN=AD Entreprise");
    expect(t).toContain(`${"CC:".repeat(31)}CC`);
    expect(t).toContain("du 2026-12-01 au 2027-12-01");
    expect(t).toContain("l'émetteur change");
    // Aucun contrôle sauf les fins de ligne.
    expect([...t].filter((ch) => { const n = ch.codePointAt(0)!; return (n < 32 && n !== 10) || (n >= 0x7f && n <= 0x9f) || n === 0x202e; })).toEqual([]);
    const local = texteConfirmation(operationConfirmation({ id: "c".repeat(32), type: "interne" }, { mode: "fichiers", certificat: resume("CN=AD Entreprise") }, { mode: "internal", certificat: null }));
    expect(local).toContain("certificat local");
    expect(local).toContain("retirés de Caddy");
    expect(local).toContain("/var/lib/vaeom-certs/sauvegardes");
    expect(sansControle(`a${ESC}b\nc`)).toBe("a b c");
  });

  it("sauvegardes de l'ancienne clé : rotation, seuls les noms attendus comptent", () => {
    expect(nomSauvegarde(new Date("2026-12-03T10:11:12.345Z"))).toBe("20261203T101112Z");
    const noms = ["20261201T000000Z", "20261202T000000Z", "20261203T000000Z", "20261204T000000Z", "20261205T000000Z", "20261206T000000Z", "20261206T000000Z-1", "../etc", "x.nouveau"];
    expect(sauvegardesAEffacer(noms)).toEqual(["20261201T000000Z", "20261202T000000Z"]);
    expect(sauvegardesAEffacer(noms).length).toBe(noms.filter((n) => /^\d{8}T/.test(n)).length - SAUVEGARDES_MAX);
    expect(sauvegardesAEffacer(["20261201T000000Z"])).toEqual([]);
  });

  it("variables de Caddy relues dans caddy.env (rechargement sans systemctl) : valeurs brutes, guillemets retirés, rien d'autre", () => {
    expect(variablesCaddy("# x\nVAEOM_DOMAIN=vaeom.test\nVAEOM_ALIASES=\"a b\"\nVAEOM_TLS=\"internal\"\nVAEOM_TLS_KEY=\"\"\nPATH=/tmp\nVAEOM_AUTRE=1\n"))
      .toEqual({ VAEOM_DOMAIN: "vaeom.test", VAEOM_ALIASES: "a b", VAEOM_TLS: "internal", VAEOM_TLS_KEY: "" });
  });
});

describe("S-20 : « même émetteur » prouvé par la signature, pas par le nom", () => {
  let j: Jeu;
  let faux: { cert: string; cle: string };
  beforeAll(() => {
    j = genererJeu();
    // Autorité fabriquée sous le nom EXACT de l'intermédiaire de l'entreprise, autre clé ; feuille valide pour le domaine.
    const f = (n: string) => join(j.dir, n);
    const ossl = (args: string[]) => execFileSync("openssl", args, { cwd: j.dir, stdio: ["ignore", "pipe", "pipe"] });
    const ec = ["-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:P-256"];
    ossl(["genpkey", ...ec, "-out", f("faux-ca.key")]);
    ossl(["req", "-new", "-x509", "-config", f("min.cnf"), "-key", f("faux-ca.key"), "-subj", "/CN=Intermediaire Test Vaeom", "-days", "3650", "-out", f("faux-ca.pem"), "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign,cRLSign"]);
    ossl(["genpkey", ...ec, "-out", f("faux.key")]);
    ossl(["req", "-new", "-config", f("min.cnf"), "-key", f("faux.key"), "-subj", "/CN=vaeom.test", "-out", f("faux.csr")]);
    writeFileSync(f("faux.ext"), "[e]\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:vaeom.test\n");
    ossl(["x509", "-req", "-in", f("faux.csr"), "-CA", f("faux-ca.pem"), "-CAkey", f("faux-ca.key"), "-set_serial", "99", "-days", "365", "-sha256", "-extfile", f("faux.ext"), "-extensions", "e", "-out", f("faux.pem")]);
    faux = { cert: readFileSync(f("faux.pem"), "utf8"), cle: readFileSync(f("faux.key"), "utf8") };
  }, 60_000);
  afterAll(() => {
    if (j) rmSync(j.dir, { recursive: true, force: true });
  });
  const INTER = "CN=Intermediaire Test Vaeom";
  const enService = () => [new X509Certificate(j.ok.cert), new X509Certificate(j.inter.cert)];

  it("renouvellement signé par l'autorité en service : appliqué sans confirmation", () => {
    const a = analyser({ certificat: j.okRsa.cert, chaine: j.inter.cert, cle: j.okRsa.cle, domaine: "vaeom.test", actuel: { mode: "fichiers", emetteur: INTER, chaine: enService() } });
    expect(a.erreurs).toEqual([]);
    expect(a.autoriteInconnue).toBe(false);
    expect(exigeConfirmation("installer", a)).toBe(false);
  });

  it("autorité fabriquée sous le même nom : valide, mais en attente de confirmation sur le serveur", () => {
    const a = analyser({ certificat: faux.cert, cle: faux.cle, domaine: "vaeom.test", actuel: { mode: "fichiers", emetteur: INTER, chaine: enService() } });
    expect(a.resume?.emetteur).toBe(INTER);
    expect(a.ok).toBe(true);
    expect(a.changementEmetteur).toBe(false);
    expect(a.autoriteInconnue).toBe(true);
    expect(exigeConfirmation("installer", a)).toBe(true);
    // Le texte montré à root le dit, alors que le nom est identique.
    const op = operationConfirmation({ id: "e".repeat(32), type: "installer" }, { mode: "fichiers", certificat: resume(INTER) }, { mode: "fichiers", certificat: { ...resume(INTER), empreinte: a.resume!.empreinte } });
    expect(texteConfirmation(op)).toContain("même NOM d'émetteur");
    // Sans la chaîne en service (ancien appel, application) : comparaison par le nom seulement.
    expect(analyser({ certificat: faux.cert, cle: faux.cle, domaine: "vaeom.test", actuel: { mode: "fichiers", emetteur: INTER } }).autoriteInconnue).toBe(false);
  });

  it("chaîne en service illisible ou sans autorité : confirmation sur le serveur", () => {
    const a = analyser({ certificat: j.okRsa.cert, chaine: j.inter.cert, cle: j.okRsa.cle, domaine: "vaeom.test", actuel: { mode: "fichiers", emetteur: INTER, chaine: [] } });
    expect(a.autoriteInconnue).toBe(true);
    // La feuille en service elle-même ne compte pas comme autorité.
    const b = analyser({ certificat: j.ok.cert, chaine: j.inter.cert, cle: j.ok.cle, domaine: "vaeom.test", actuel: { mode: "fichiers", emetteur: INTER, chaine: [new X509Certificate(j.ok.cert)] } });
    expect(b.autoriteInconnue).toBe(true);
  });
});

describe("S-45 : filtre des sorties relayées vers le terminal de root (install.sh, vaeom)", () => {
  const filtres = [/^filtre\(\) \{ (LC_ALL=C sed .*); \}$/m.exec(deploy("install.sh"))?.[1], /^filtre\(\) \{\n {2}(LC_ALL=C sed .*)\n\}$/m.exec(deploy("vaeom"))?.[1]];
  it("même filtre dans les deux scripts, C1 remplacés (jamais recollés)", () => {
    expect(filtres[0]).toBeDefined();
    expect(filtres[0]).toBe(filtres[1]);
    expect(filtres[0]).toContain("s/\\xc2[\\x80-\\x9f]/?/g");
  });
  // Exécuté seulement là où sed (GNU) existe : poste Linux, Git Bash.
  const sed = (() => {
    try {
      return /GNU sed/.test(execFileSync("sed", ["--version"], { encoding: "utf8" }));
    } catch {
      return false;
    }
  })();
  it.runIf(sed)("accents gardés ; ESC, BEL, C1 (même recollés) neutralisés", () => {
    const passer = (b: Buffer) => execFileSync("bash", ["-c", filtres[0]!], { input: b, env: { ...process.env, LC_ALL: "C" } });
    const accents = Buffer.from("é à ç « » ° ŒÉ ok\n", "utf8");
    expect(passer(accents).equals(accents)).toBe(true);
    const hostile = Buffer.concat([Buffer.from("A"), Buffer.from([0x1b, 0x5d, 0x35, 0x32, 0x07, 0xc2, 0xc2, 0x9b, 0x9b, 0xc2, 0x1b, 0x9b]), Buffer.from("B\n")]);
    const sortie = passer(hostile);
    for (let i = 0; i < sortie.length; i++) {
      expect(sortie[i] === 0x1b || sortie[i] === 0x07).toBe(false);
      if (sortie[i] === 0xc2) expect(sortie[i + 1]! >= 0x80 && sortie[i + 1]! <= 0x9f).toBe(false);
    }
  });
});

describe("S-20 : état « attente de confirmation » côté application", () => {
  async function preparer(etatSupp: Record<string, unknown>) {
    const dir = mkdtempSync(join(tmpdir(), "vaeom-certs-conf-"));
    mkdirSync(join(dir, "attente"));
    const etat = {
      version: 1, composantVersion: 4, type: "installer", etat: "aucune", id: null, maj: new Date().toISOString(), raison: null, avertissements: [], certificat: null,
      actuel: { mode: "fichiers", domaine: "vaeom.test", aliases: [], certificat: resume("CN=AD Entreprise"), empreinteSpki: null, autoriteLocale: null, releve: new Date().toISOString() },
      demandeAd: null, demandeAdExpiree: null, autorites: [], ...etatSupp,
    };
    writeFileSync(join(dir, "etat.json"), JSON.stringify(etat));
    const { app, db } = await makeApp({ CERTS_DIR: dir });
    const admin = await setupAdmin(app);
    return { app, db, dir, admin };
  }

  it("publiée à l'interface (avant / après, échéance), recopiée une fois au journal d'audit, sans bloquer un nouveau dépôt", async () => {
    const op = operationConfirmation({ id: "d".repeat(32), type: "interne" }, { mode: "fichiers", certificat: resume("CN=AD Entreprise") }, { mode: "internal", certificat: null });
    const { app, db, dir, admin } = await preparer({
      etat: "attente_confirmation", type: "interne", id: op.id, raison: "changement d'émetteur : à confirmer sur le serveur par « sudo vaeom certificat-confirmer »",
      confirmation: resumeOperation(op),
    });
    try {
      const r = await app.inject({ url: "/api/admin/certificat", headers: auth(admin) });
      expect(r.statusCode).toBe(200);
      const b = r.json();
      expect(b.etat.etat).toBe("attente_confirmation");
      expect(b.confirmation).toMatchObject({ id: op.id, type: "interne", avant: { mode: "fichiers", emetteur: "CN=AD Entreprise" }, apres: { mode: "internal" } });
      expect(JSON.stringify(b)).not.toContain("reference");
      await app.inject({ url: "/api/admin/certificat", headers: auth(admin) });
      const lignes = db.prepare("SELECT detail FROM audit WHERE action = 'certificat.attente_confirmation'").all() as { detail: string }[];
      expect(lignes).toHaveLength(1);
      expect(lignes[0]!.detail).toContain("certificat-confirmer");
      // Une nouvelle demande reste possible : elle remplace le changement en attente (le composant root l'efface).
      const n = await app.inject({ method: "POST", url: "/api/admin/certificat/interne", headers: auth(admin), payload: { confirmeBascule: true } });
      expect(n.statusCode).toBe(200);
    } finally {
      await app.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("une confirmation mal formée dans etat.json est ignorée en entier (état illisible, jamais affiché à moitié)", async () => {
    const { app, dir, admin } = await preparer({ etat: "attente_confirmation", confirmation: { id: "x", type: "autorite" } });
    try {
      const b = (await app.inject({ url: "/api/admin/certificat", headers: auth(admin) })).json();
      expect(b.etat).toBeNull();
      expect(b.confirmation).toBeNull();
    } finally {
      await app.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("S-48 : plafond global des dépôts sous la limite de démarrage de vaeom-certs.service", () => {
    const burst = Number(/^StartLimitBurst=(\d+)$/m.exec(deploy("systemd/vaeom-certs.service"))?.[1]);
    // Démarrage de la machine, relevé quotidien et confirmation sur le serveur gardent de la marge.
    expect(DEPOTS_MAX).toBeLessThanOrEqual(burst - 2);
  });
});

describe("fichiers de déploiement (relus ; à vérifier sur un vrai serveur)", () => {
  it("S-18 : vaeom.service limité à la boucle locale, n'écoute que sur 8080, sans IPv6", () => {
    const u = deploy("systemd/vaeom.service");
    expect(u).toMatch(/^IPAddressDeny=any$/m);
    expect(u).toMatch(/^IPAddressAllow=localhost$/m);
    expect(u).toMatch(/^SocketBindDeny=any$/m);
    expect(u).toMatch(/^SocketBindAllow=tcp:8080$/m);
    expect(u).toMatch(/^RestrictAddressFamilies=AF_UNIX AF_INET$/m);
    expect(u).toMatch(/^InaccessiblePaths=.*-\/var\/lib\/vaeom-certs\/confirmation .*-\/var\/lib\/vaeom-certs\/sauvegardes/m);
  });

  it("S-17 : composant root sans D-Bus ni socket privé de systemd, écriture réduite à /etc/vaeom/caddy", () => {
    const u = deploy("systemd/vaeom-certs.service");
    expect(u).toMatch(/^InaccessiblePaths=.*-\/run\/dbus\/system_bus_socket.*-\/run\/systemd\/private/m);
    expect(u).toMatch(/^ReadWritePaths=\/etc\/caddy\/certs \/var\/lib\/vaeom-certs -\/etc\/vaeom\/caddy$/m);
    expect(u).toMatch(/^InaccessiblePaths=.*-\/etc\/vaeom\/updater-token/m);
    const prog = deploy("certs/vaeom-certs.mjs");
    expect(prog).not.toContain("/usr/bin/systemctl");
    expect(prog).toContain('["reload", "--config", CADDYFILE, "--adapter", "caddyfile", "--force"]');
    expect(prog).toContain('const CADDY_ENV = "/etc/vaeom/caddy/caddy.env"');
    expect(deploy("systemd/caddy-vaeom.conf")).toMatch(/^EnvironmentFile=\/etc\/vaeom\/caddy\/caddy\.env$/m);
  });

  it("S-49 : Caddy durci, seule capacité CAP_NET_BIND_SERVICE, écriture limitée à son stockage", () => {
    const c = deploy("systemd/caddy-vaeom.conf");
    for (const l of ["ProtectSystem=strict", "ReadWritePaths=/var/lib/caddy", "NoNewPrivileges=yes", "CapabilityBoundingSet=CAP_NET_BIND_SERVICE", "AmbientCapabilities=CAP_NET_BIND_SERVICE", "SystemCallFilter=@system-service", "PrivateDevices=yes", "ProtectHome=yes"]) {
      expect(c.split("\n")).toContain(l);
    }
    // CAP_NET_ADMIN du paquet retiré : liste remise à zéro avant d'être réduite.
    expect(c.indexOf("AmbientCapabilities=\n")).toBeLessThan(c.indexOf("AmbientCapabilities=CAP_NET_BIND_SERVICE"));
  });

  it("S-35 : délais de réception de Caddy, sans délai sur l'envoi ni plafond sur toute la requête (flux SSE)", () => {
    const caddy = deploy("Caddyfile");
    const t = /\n\t\ttimeouts \{([^}]*)\}/.exec(caddy)?.[1] ?? "";
    expect(t).toMatch(/^\t\t\tread_header 10s$/m);
    expect(t).toMatch(/^\t\t\tread_body_idle 30s$/m);
    expect(t).toMatch(/^\t\t\tidle 2m$/m);
    expect(t).not.toMatch(/^\t\t\twrite/m);
    expect(t).not.toMatch(/^\t\t\tread_body /m);
  });

  it("S-45 / S-47 / S-20 / S-48 : commande vaeom", () => {
    const v = deploy("vaeom");
    expect(v).not.toContain("runuser --pty");
    expect(v).toMatch(/systemd-run --quiet --wait --pipe --collect/);
    for (const p of ["NoNewPrivileges=yes", "ProtectSystem=strict", "IPAddressDeny=any", "SystemCallFilter=@system-service", "CapabilityBoundingSet=", "LoadCredential=updater-token"]) expect(v).toContain(p);
    // Le jeton n'est plus lu par root dans l'environnement, ni vaeom.env chargé par le shell de root.
    expect(v).not.toMatch(/^\s*\. "\$ENV_FILE"/m);
    expect(v).not.toContain("UPDATER_TOKEN=$(");
    expect(v).toContain("2>&1 | filtre");
    for (const c of ["certificat-confirmer)", "certificat-annuler)", "certificat-relancer)"]) expect(v).toContain(c);
    expect(v).toContain("systemctl reset-failed vaeom-certs.service vaeom-certs.path");
    // Confirmation liée au texte affiché (lu une fois, haché, affiché depuis la même copie), vérifiée par root.
    expect(v).toContain('ordre_certs confirme "$id $empreinte"');
    expect(v).toMatch(/empreinte=\$\(sha256sum "\$copie"/);
    expect(v).toContain('filtre <"$copie"');
    const prog = deploy("certs/vaeom-certs.mjs");
    expect(prog).toContain("confirme.resume !== empreinteTexte(texteConfirmation(op))");
    expect(prog).toContain('chaine: conf.mode === "fichiers" ? chaineEnService() : []');
  });

  it("S-19 / T-01 / T-02 / S-45 / S-66 : install.sh", () => {
    const s = deploy("install.sh");
    expect(s).toMatch(/^NODESOURCE_KEY_FPR=6F71F525282841EEDAF851B42F59B5F99B1BE0B4$/m);
    expect(s).toMatch(/^CADDY_KEY_FPR=65760C51EDEA2017CEA2CA15155B6D79CA56EA34$/m);
    expect(s).toContain("--show-keys --with-colons");
    expect(s).toContain('"$NODESOURCE_KEY_FPR"');
    expect(s).toContain('"$CADDY_KEY_FPR"');
    // Rien d'autre que nodejs et caddy depuis les dépôts tiers.
    expect(s).toMatch(/Package: \*\nPin: origin deb\.nodesource\.com\nPin-Priority: -1/);
    expect(s).toMatch(/Package: \*\nPin: origin dl\.cloudsmith\.io\nPin-Priority: -1/);
    expect(s).toContain('"site=deb.nodesource.com";');
    expect(s).toContain('"origin=cloudsmith/caddy/stable,site=dl.cloudsmith.io";');
    expect(s).toContain("relance vaeom.service /usr/bin/node");
    expect(s).toMatch(/24\.04\|26\.04\) ;;/);
    expect(s).not.toMatch(/> >\(cat\)/);
    expect(s).toContain("> >(filtre)");
    expect(s).toMatch(/rm -f \/etc\/apt\/sources\.list\.d\/nodesource\.sources/);
    const desinstaller = s.slice(s.indexOf("\nuninstall() {"), s.indexOf("\n# --- Programme principal"));
    for (const f of ["/etc/apt/keyrings/nodesource.gpg", "/etc/apt/keyrings/caddy-stable-archive-keyring.gpg", "/etc/apt/sources.list.d/caddy-stable.sources", "/etc/apt/preferences.d/vaeom-depots-tiers", '"$APT_AUTO_CONF" "$APT_HOOK"']) {
      expect(desinstaller).toContain(f);
    }
  });
});
