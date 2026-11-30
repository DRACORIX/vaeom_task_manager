import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Certificats de TEST générés par openssl au moment du test (aucune clé n'est enregistrée dans le dépôt) :
 * racine -> intermédiaire -> feuilles, plus des cas refusés (RSA 1024, SHA-1, sans SAN, CA, EKU client, clé chiffrée).
 */
export type Paire = { cert: string; cle: string };
export type Jeu = {
  dir: string;
  racine: Paire;
  inter: Paire;
  ok: Paire;
  okRsa: Paire;
  autreEmetteur: Paire;
  sansSan: Paire;
  rsa1024: Paire;
  sha1: Paire;
  feuilleCa: Paire;
  ekuClient: Paire;
  autreRacine: Paire;
  cleChiffree: string;
};

const CNF = "[req]\ndistinguished_name = dn\nprompt = no\n[dn]\nCN = x\n";
const FEUILLE = "basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n";
const CA = "basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n";

export function genererJeu(): Jeu {
  const dir = mkdtempSync(join(tmpdir(), "vaeom-certs-test-"));
  const f = (n: string) => join(dir, n);
  writeFileSync(f("min.cnf"), CNF);
  let serie = 1;
  const ossl = (args: string[]) => execFileSync("openssl", args, { cwd: dir, stdio: ["ignore", "pipe", "pipe"] });
  const cle = (nom: string, algo: string[]) => ossl(["genpkey", ...algo, "-out", f(`${nom}.key`)]);
  const ec = ["-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:P-256"];
  const lire = (nom: string): Paire => ({ cert: readFileSync(f(`${nom}.pem`), "utf8"), cle: readFileSync(f(`${nom}.key`), "utf8") });

  const racine = (nom: string, cn: string) => {
    cle(nom, ec);
    ossl(["req", "-new", "-x509", "-config", f("min.cnf"), "-key", f(`${nom}.key`), "-subj", `/CN=${cn}`, "-days", "3650", "-out", f(`${nom}.pem`), "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign,cRLSign"]);
  };
  const signer = (nom: string, cn: string, parent: string, ext: string, algo: string[] = ec, opts: { jours?: number; digest?: string } = {}) => {
    cle(nom, algo);
    ossl(["req", "-new", "-config", f("min.cnf"), "-key", f(`${nom}.key`), "-subj", `/CN=${cn}`, "-out", f(`${nom}.csr`)]);
    writeFileSync(f(`${nom}.ext`), `[e]\n${ext}`);
    ossl(["x509", "-req", "-in", f(`${nom}.csr`), "-CA", f(`${parent}.pem`), "-CAkey", f(`${parent}.key`), "-set_serial", String(serie++),
      "-days", String(opts.jours ?? 365), `-${opts.digest ?? "sha256"}`, "-extfile", f(`${nom}.ext`), "-extensions", "e", "-out", f(`${nom}.pem`)]);
  };

  racine("racine", "Racine Test Vaeom");
  signer("inter", "Intermediaire Test Vaeom", "racine", CA);
  const san = "subjectAltName=DNS:vaeom.test,DNS:*.exemple.test,IP:192.0.2.10\n";
  signer("ok", "vaeom.test", "inter", FEUILLE + san);
  signer("okRsa", "vaeom.test", "inter", FEUILLE + san, ["-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048"]);
  signer("autreEmetteur", "vaeom.test", "racine", FEUILLE + san);
  signer("sansSan", "vaeom.test", "inter", FEUILLE);
  signer("rsa1024", "vaeom.test", "inter", FEUILLE + san, ["-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:1024"]);
  signer("sha1", "vaeom.test", "inter", FEUILLE + san, ec, { digest: "sha1" });
  signer("feuilleCa", "vaeom.test", "inter", CA + san);
  signer("ekuClient", "vaeom.test", "inter", "basicConstraints=critical,CA:FALSE\nextendedKeyUsage=clientAuth\n" + san);
  racine("autreRacine", "Autre Racine Test");
  ossl(["pkey", "-in", f("ok.key"), "-aes256", "-passout", "pass:essai", "-out", f("chiffree.key")]);
  ossl(["pkcs12", "-export", "-inkey", f("ok.key"), "-in", f("ok.pem"), "-passout", "pass:essai", "-out", f("ok.pfx")]);

  return {
    dir, racine: lire("racine"), inter: lire("inter"), ok: lire("ok"), okRsa: lire("okRsa"), autreEmetteur: lire("autreEmetteur"),
    sansSan: lire("sansSan"), rsa1024: lire("rsa1024"), sha1: lire("sha1"), feuilleCa: lire("feuilleCa"), ekuClient: lire("ekuClient"),
    autreRacine: lire("autreRacine"), cleChiffree: readFileSync(f("chiffree.key"), "utf8"),
  };
}

let serieAd = 1000;
/** openssl dans le dossier du jeu (fichiers de test seulement). */
export const ossl = (j: Jeu, args: string[]) => execFileSync("openssl", args, { cwd: j.dir, stdio: ["ignore", "pipe", "pipe"] });

/**
 * Signature par l'autorité de TEST d'une demande produite par l'encodeur DER de verif.mjs (comme l'AD CS avec le modèle
 * « Serveur Web » : extensions fixées par le modèle, SAN repris de la demande).
 */
export function signerCsr(j: Jeu, csrPem: string, opts: { parent?: "inter" | "racine"; ext?: string } = {}): string {
  const n = `ad${serieAd}`;
  writeFileSync(join(j.dir, `${n}.csr`), csrPem);
  writeFileSync(join(j.dir, `${n}.ext`), `[e]\n${opts.ext ?? FEUILLE}`);
  const parent = opts.parent ?? "inter";
  ossl(j, ["x509", "-req", "-in", `${n}.csr`, "-CA", `${parent}.pem`, "-CAkey", `${parent}.key`, "-set_serial", String(serieAd++), "-days", "365", "-sha256",
    "-copy_extensions", "copyall", "-extfile", `${n}.ext`, "-extensions", "e", "-out", `${n}.pem`]);
  return readFileSync(join(j.dir, `${n}.pem`), "utf8");
}

/** Chaîne PKCS#7 « certificats seuls » (comme le .p7b de l'AD CS), en DER ou en PEM. */
export function pkcs7(j: Jeu, pems: string[], format: "DER" | "PEM"): Buffer {
  const n = `p7-${serieAd++}`;
  writeFileSync(join(j.dir, `${n}.pem`), pems.join(""));
  return ossl(j, ["crl2pkcs7", "-nocrl", "-certfile", `${n}.pem`, "-outform", format]);
}

/** Fichiers divers pour la reconnaissance : PFX, demande en PEM et en DER, PKCS#7 signé (avec signataire). */
export function fichiersDivers(j: Jeu) {
  writeFileSync(join(j.dir, "msg.txt"), "bonjour");
  return {
    pfx: readFileSync(join(j.dir, "ok.pfx")),
    csrDer: ossl(j, ["req", "-in", "ok.csr", "-outform", "DER"]),
    csrPem: readFileSync(join(j.dir, "ok.csr"), "utf8"),
    signe: ossl(j, ["cms", "-sign", "-in", "msg.txt", "-signer", "ok.pem", "-inkey", "ok.key", "-outform", "DER", "-nodetach"]),
  };
}
