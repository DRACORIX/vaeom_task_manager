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

  return {
    dir, racine: lire("racine"), inter: lire("inter"), ok: lire("ok"), okRsa: lire("okRsa"), autreEmetteur: lire("autreEmetteur"),
    sansSan: lire("sansSan"), rsa1024: lire("rsa1024"), sha1: lire("sha1"), feuilleCa: lire("feuilleCa"), ekuClient: lire("ekuClient"),
    autreRacine: lire("autreRacine"), cleChiffree: readFileSync(f("chiffree.key"), "utf8"),
  };
}
