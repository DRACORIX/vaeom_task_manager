#!/usr/bin/node
// Vaeom Task Manager : composant root d'installation d'un certificat TLS déposé depuis l'administration (ADR-008).
// Installé par deploy/install.sh dans /usr/local/libexec/vaeom-certs/ (root:root, 0755 ; avec verif.mjs) et lancé
// UNIQUEMENT par vaeom-certs.service (oneshot, durci), lui-même déclenché par vaeom-certs.path quand l'application
// dépose /var/lib/vaeom-certs/attente/demande.json, et au démarrage de la machine. Jamais exécuté depuis /opt/vaeom.
//
// Au lancement : un état « en_cours » vient d'un traitement interrompu ; la configuration d'avant est restaurée
// (precedent/, si son manifeste est celui de cette demande), Caddy rechargé, état « retour_arriere ».
// Sans demande en attente : relevé du certificat en place (résumé public dans etat.json), rien d'autre.
// Toute demande prise en charge est effacée de la zone d'attente, même refusée ou en erreur (jamais de boucle).
// Avec une demande : lecture sûre (O_NOFOLLOW, fstat), copie en zone privée, effacement de la zone d'attente,
// validations 2 à 9 (verif.mjs), installation atomique, caddy validate, rechargement de Caddy, contrôles
// (empreinte présentée sur 127.0.0.1:443 avec SNI, /healthz), retour arrière automatique, etat.json atomique.
//
// Ce que ce programme ne fait JAMAIS : suivre un lien ; ouvrir dans la zone d'attente autre chose que trois noms fixes ;
// lire un chemin, un nom de domaine, une commande ou une option dans la demande ; passer un contenu déposé à un shell ;
// écrire ailleurs que dans /etc/caddy/certs, /var/lib/vaeom-certs et les lignes VAEOM_TLS / VAEOM_TLS_KEY de
// /etc/vaeom/caddy.env ; journaliser la clé privée ; faire autre chose que recharger caddy.service.
import { Buffer } from "node:buffer";
import { execFile } from "node:child_process";
import console from "node:console";
import { X509Certificate } from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import { isIP } from "node:net";
import process from "node:process";
import { setTimeout } from "node:timers";
import tls from "node:tls";
import { pathToFileURL } from "node:url";
import { CERT_FILE, ErreurCert, KEY_FILE, LIMITES, analyser, caddyEnvFichiers, lireCaddyEnv, lireDemande, planReprise, resumer } from "./verif.mjs";

const ETAT_DIR = "/var/lib/vaeom-certs";
const ATTENTE = `${ETAT_DIR}/attente`;
const TRAVAIL = `${ETAT_DIR}/travail`;
const ETAT = `${ETAT_DIR}/etat.json`;
// Ancien verrou fichier (v0.18.0), persistant : supprimé. systemd sérialise déjà les lancements d'un service oneshot.
const ANCIEN_VERROU = `${ETAT_DIR}/verrou`;
const CERT_DIR = "/etc/caddy/certs";
const PRECEDENT = `${CERT_DIR}/precedent`;
const F_MANIFESTE = "manifeste.json";
const CADDY_ENV = "/etc/vaeom/caddy.env";
const CADDYFILE = "/etc/caddy/Caddyfile";
const SYSTEMCTL = "/usr/bin/systemctl";
const CADDY = "/usr/bin/caddy";
const PATH_SYS = "/usr/sbin:/usr/bin:/sbin:/bin";
// Noms FIXES de la zone d'attente (aucun autre n'est jamais ouvert ni effacé).
const F_CERT = "fullchain.pem";
const F_CLE = "key.pem";
const F_DEMANDE = "demande.json";
const DELAI_CONTROLE_MS = 30_000;
const C = fs.constants;

class Refus extends Error {}

const log = (msg, donnees) => console.log(donnees ? `${msg} ${JSON.stringify(donnees)}` : msg);

// --- Comptes (fichiers de root, jamais un nom venu de l'extérieur) ----------------------------------------------------
function idDe(fichier, nom, champ) {
  for (const l of fs.readFileSync(fichier, "utf8").split("\n")) {
    const p = l.split(":");
    if (p[0] === nom && /^\d+$/.test(p[champ] ?? "")) return Number(p[champ]);
  }
  throw new Error(`${nom} introuvable dans ${fichier}`);
}

// --- Fichiers de root ------------------------------------------------------------------------------------------------
/** Dossier de root : existe, pas un lien, propriétaire root, personne d'autre n'y écrit. Créé s'il manque. */
function dossierRoot(p, mode) {
  let st;
  try {
    st = fs.lstatSync(p);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    fs.mkdirSync(p, { mode });
    st = fs.lstatSync(p);
  }
  if (!st.isDirectory() || st.uid !== 0 || (st.mode & 0o022) !== 0) throw new Error(`${p} : dossier de root attendu (pas un lien, non inscriptible par d'autres)`);
  fs.chmodSync(p, mode);
}

function fsyncDossier(p) {
  const fd = fs.openSync(p, C.O_RDONLY | C.O_DIRECTORY);
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

/** Écriture atomique : fichier temporaire exclusif (jamais à travers un lien), propriétaire, droits, fsync, renommage. */
function ecrireAtomique(dest, contenu, mode, uid, gid) {
  const tmp = `${dest}.nouveau`;
  fs.rmSync(tmp, { force: true });
  const fd = fs.openSync(tmp, C.O_WRONLY | C.O_CREAT | C.O_EXCL | C.O_NOFOLLOW, 0o600);
  try {
    fs.writeSync(fd, contenu);
    fs.fchownSync(fd, uid, gid);
    fs.fchmodSync(fd, mode);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, dest);
  fsyncDossier(dest.slice(0, dest.lastIndexOf("/")));
}

/** Lecture d'un fichier de root (jamais un lien), ou null s'il n'existe pas. */
function lireRoot(p) {
  let fd;
  try {
    fd = fs.openSync(p, C.O_RDONLY | C.O_NOFOLLOW);
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.uid !== 0) throw new Error(`${p} : fichier de root attendu`);
    return fs.readFileSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

// --- Zone d'attente (compte vaeom) : validation 1 ------------------------------------------------------------------------
/**
 * Dossier d'attente ouvert UNE fois (O_DIRECTORY | O_NOFOLLOW) ; propriétaire vaeom, 0700. Son dossier parent
 * (/var/lib/vaeom-certs) appartient à root : vaeom ne peut ni le renommer ni le remplacer.
 */
function ouvrirAttente(uidVaeom) {
  const parent = fs.lstatSync(ETAT_DIR);
  if (!parent.isDirectory() || parent.uid !== 0 || (parent.mode & 0o022) !== 0) throw new Error(`${ETAT_DIR} : dossier de root attendu`);
  let fd;
  try {
    fd = fs.openSync(ATTENTE, C.O_RDONLY | C.O_DIRECTORY | C.O_NOFOLLOW);
  } catch (e) {
    if (e.code === "ENOENT") return null;
    // Lien ou fichier à la place du dossier (seul root peut l'y mettre : le dossier parent est à root).
    if (e.code === "ELOOP" || e.code === "ENOTDIR") throw new Refus("zone d'attente : dossier attendu (lien ou fichier refusé)");
    throw e;
  }
  // Dossier ouvert même s'il est mal réglé : la demande est alors refusée, mais la zone est vidée quand même
  // (sinon vaeom-certs.path relancerait le service en boucle sur une demande restée en place).
  const st = fs.fstatSync(fd);
  const probleme = st.uid !== uidVaeom || (st.mode & 0o077) !== 0 ? "zone d'attente : dossier du compte vaeom en 0700 attendu" : null;
  return { fd, probleme };
}

// Chemin relatif au dossier DÉJÀ OUVERT (équivalent d'openat) : /proc/self/fd/N désigne ce dossier-là, même s'il a été
// déplacé ou remplacé entre-temps.
const dansAttente = (dfd, nom) => `/proc/self/fd/${dfd}/${nom}`;

/**
 * Lecture d'un nom fixe de la zone d'attente : O_NOFOLLOW (un lien est refusé), O_NONBLOCK (un tube ne bloque pas),
 * puis fstat sur le descripteur ouvert : fichier régulier, propriétaire vaeom, un seul lien physique, taille bornée.
 */
function lireAttente(dfd, nom, max, uidVaeom) {
  let fd;
  try {
    fd = fs.openSync(dansAttente(dfd, nom), C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK | C.O_NOCTTY);
  } catch (e) {
    if (e.code === "ENOENT") return null;
    if (e.code === "ELOOP") throw new Refus(`${nom} : lien symbolique refusé`);
    throw e;
  }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) throw new Refus(`${nom} : fichier ordinaire attendu`);
    if (st.uid !== uidVaeom) throw new Refus(`${nom} : propriétaire inattendu`);
    if (st.nlink !== 1) throw new Refus(`${nom} : plusieurs liens physiques refusés`);
    if (st.size > max) throw new Refus(`${nom} : trop volumineux`);
    const buf = Buffer.alloc(max + 1);
    let n = 0;
    for (;;) {
      const r = fs.readSync(fd, buf, n, buf.length - n, null);
      if (r === 0) break;
      n += r;
      if (n > max) throw new Refus(`${nom} : trop volumineux`);
    }
    return buf.subarray(0, n);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Effacement prudent d'une entrée : lstat (jamais suivi), puis un lien, un fichier ou un tube est effacé lui-même
 * (jamais sa cible) ; seul un VRAI dossier est effacé récursivement (rmSync n'entre dans aucun lien qu'il contient).
 * Renvoie vrai si quelque chose a été effacé. Exporté pour les tests (vitest, sous Windows compris).
 * @param {string} chemin
 */
export function effacerEntree(chemin) {
  let st;
  try {
    st = fs.lstatSync(chemin);
  } catch (e) {
    if (e.code === "ENOENT") return false;
    throw e;
  }
  if (st.isDirectory()) fs.rmSync(chemin, { recursive: true, force: true });
  else fs.unlinkSync(chemin);
  return true;
}

/** Effacement des trois noms fixes, relatifs au dossier ouvert ; jamais une erreur (elle est journalisée). */
function viderAttente(dfd) {
  for (const nom of [F_CERT, F_CLE, F_DEMANDE]) {
    try {
      effacerEntree(dansAttente(dfd, nom));
    } catch (e) {
      log(`effacement de ${nom} impossible : ${e.code ?? e.message}`);
    }
  }
}

/** Un des trois noms fixes présent dans la zone d'attente (quel qu'en soit le type) ? */
function attenteOccupee(dfd) {
  return [F_CERT, F_CLE, F_DEMANDE].some((nom) => {
    try {
      fs.lstatSync(dansAttente(dfd, nom));
      return true;
    } catch {
      return false;
    }
  });
}

// --- Zone privée de root -----------------------------------------------------------------------------------------------
function viderTravail() {
  for (const nom of [F_CERT, F_CLE, F_DEMANDE]) {
    const p = `${TRAVAIL}/${nom}`;
    try {
      // Clé : contenu écrasé avant l'effacement (au mieux, selon le système de fichiers).
      const st = fs.lstatSync(p);
      if (st.isFile()) {
        const fd = fs.openSync(p, C.O_WRONLY | C.O_NOFOLLOW);
        try {
          fs.writeSync(fd, Buffer.alloc(st.size));
          fs.fsyncSync(fd);
        } finally {
          fs.closeSync(fd);
        }
      }
      fs.unlinkSync(p);
    } catch (e) {
      if (e.code !== "ENOENT") log(`effacement de travail/${nom} impossible : ${e.code}`);
    }
  }
}

// --- État public (lu par l'application) ----------------------------------------------------------------------------------
function lireEtat() {
  try {
    const b = lireRoot(ETAT);
    return b ? JSON.parse(b.toString("utf8")) : null;
  } catch {
    return null;
  }
}

function ecrireEtat(etat, gidVaeom) {
  const complet = { version: 1, maj: new Date().toISOString(), ...etat };
  ecrireAtomique(ETAT, `${JSON.stringify(complet, null, 2)}\n`, 0o640, 0, gidVaeom);
}

// --- Commandes : chemins absolus, arguments fixes, aucun shell ----------------------------------------------------------
function lancer(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: opts.timeout ?? 60_000, env: opts.env ?? { PATH: PATH_SYS }, cwd: "/", maxBuffer: 256 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      resolve({ ok: !err, code: err ? (err.code ?? 1) : 0, sortie: `${stdout}${stderr}`.slice(-2000) });
    });
  });
}

async function caddyValide(conf) {
  const maison = `${TRAVAIL}/caddy`;
  dossierRoot(maison, 0o700);
  const r = await lancer(CADDY, ["validate", "--config", CADDYFILE, "--adapter", "caddyfile"], {
    timeout: 30_000,
    env: {
      PATH: PATH_SYS, HOME: maison, XDG_DATA_HOME: `${maison}/data`, XDG_CONFIG_HOME: `${maison}/config`,
      VAEOM_DOMAIN: conf.domaine, VAEOM_ALIASES: conf.aliases.join(" "), VAEOM_TLS: CERT_FILE, VAEOM_TLS_KEY: KEY_FILE,
    },
  });
  fs.rmSync(maison, { recursive: true, force: true });
  if (!r.ok) log("caddy validate a échoué", { sortie: r.sortie.split("\n").slice(-5).join(" | ") });
  return r.ok;
}

const recharger = () => lancer(SYSTEMCTL, ["reload", "caddy.service"], { timeout: 30_000 });
const caddyActif = async () => (await lancer(SYSTEMCTL, ["is-active", "--quiet", "caddy.service"], { timeout: 10_000 })).ok;

/** Empreinte SHA-256 du certificat présenté sur 127.0.0.1:443 pour ce nom (SNI), ou null. */
function empreintePresentee(domaine) {
  // Contrôle local voulu (EXCEPTIONS.md, 2026-11-26) : on lit le certificat que Caddy présente pour le comparer à
  // l'empreinte attendue ; la confiance vient de cette comparaison, pas de la chaîne (certificat interne ou auto-signé possible).
  return new Promise((resolve) => {
    // nosemgrep: problem-based-packs.insecure-transport.js-node.bypass-tls-verification.bypass-tls-verification
    const s = tls.connect({ host: "127.0.0.1", port: 443, ...(isIP(domaine) ? {} : { servername: domaine }), rejectUnauthorized: false, ALPNProtocols: ["http/1.1"], timeout: 5000 }, () => {
      const c = s.getPeerX509Certificate();
      s.destroy();
      resolve(c ?? null);
    });
    s.on("error", () => resolve(null));
    s.on("timeout", () => {
      s.destroy();
      resolve(null);
    });
  });
}

/** GET https://<domaine>/healthz par 127.0.0.1:443 (SNI et Host du domaine) : statut HTTP, ou 0. */
function sante(domaine) {
  return new Promise((resolve) => {
    const req = https.request(
      // nosemgrep: problem-based-packs.insecure-transport.js-node.bypass-tls-verification.bypass-tls-verification
      { host: "127.0.0.1", port: 443, ...(isIP(domaine) ? {} : { servername: domaine }), path: "/healthz", method: "GET", headers: { host: domaine }, rejectUnauthorized: false, timeout: 5000, agent: false },
      (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      },
    );
    req.on("error", () => resolve(0));
    req.on("timeout", () => {
      req.destroy();
      resolve(0);
    });
    req.end();
  });
}

const attendre = (ms) => new Promise((r) => setTimeout(r, ms));

/** Contrôles après rechargement (30 s au plus) : Caddy actif, empreinte attendue présentée (si donnée), /healthz en 200. */
async function controler(domaine, empreinte) {
  const fin = Date.now() + DELAI_CONTROLE_MS;
  let derniere = "contrôle non effectué";
  while (Date.now() < fin) {
    if (!(await caddyActif())) derniere = "caddy.service n'est pas actif";
    else {
      const c = await empreintePresentee(domaine);
      if (!c) derniere = "aucune poignée de main TLS sur 127.0.0.1:443";
      else if (empreinte && c.fingerprint256 !== empreinte) derniere = "le certificat présenté n'est pas le nouveau";
      else {
        const s = await sante(domaine);
        if (s === 200) return null;
        derniere = `/healthz répond ${s || "rien"}`;
      }
    }
    await attendre(2000);
  }
  return derniere;
}

// --- Certificat en place -------------------------------------------------------------------------------------------------
function resumeFichier() {
  try {
    const b = lireRoot(CERT_FILE);
    return b ? resumer(new X509Certificate(b)) : null;
  } catch {
    return null;
  }
}

async function actuel(conf) {
  let certificat = conf.mode === "fichiers" ? resumeFichier() : null;
  if (!certificat) {
    const c = await empreintePresentee(conf.domaine);
    certificat = c ? resumer(c) : null;
  }
  return { mode: conf.mode, domaine: conf.domaine, aliases: conf.aliases, certificat, releve: new Date().toISOString() };
}

function lireConf() {
  const b = lireRoot(CADDY_ENV);
  if (!b) throw new Error(`${CADDY_ENV} absent : relancer deploy/install.sh`);
  return { texte: b.toString("utf8"), ...lireCaddyEnv(b.toString("utf8")) };
}

// --- Traitement d'une demande --------------------------------------------------------------------------------------------
const confOuNull = () => {
  try {
    return lireConf();
  } catch {
    return null;
  }
};

/**
 * Prise en charge de la zone d'attente. Quelle que soit l'erreur (caddy.env illisible, zone mal réglée, entrée qui
 * n'est pas un fichier, demande invalide, erreur imprévue), la zone est VIDÉE et la demande refusée avec sa raison :
 * jamais une demande laissée en place (vaeom-certs.path relancerait le service en boucle).
 */
async function traiter(ids) {
  let ouverte;
  try {
    ouverte = ouvrirAttente(ids.uidVaeom);
  } catch (e) {
    if (!(e instanceof Refus)) throw e;
    // Lien ou fichier à la place du dossier : retiré lui-même (jamais sa cible) ; install.sh le recrée.
    try {
      effacerEntree(ATTENTE);
    } catch (x) {
      log(`effacement de la zone d'attente impossible : ${x.code ?? x.message}`);
    }
    return { refus: e.message, conf: confOuNull() };
  }
  if (!ouverte) return { rien: true, conf: lireConf() };
  const dfd = ouverte.fd;
  let demande;
  let conf = null;
  try {
    if (ouverte.probleme && !attenteOccupee(dfd)) {
      log(ouverte.probleme); // rien n'attend : signalé au journal, relevé seulement
      return { rien: true, conf: lireConf() };
    }
    if (ouverte.probleme) throw new Refus(ouverte.probleme);
    conf = lireConf();
    const brutDemande = lireAttente(dfd, F_DEMANDE, LIMITES.demande, ids.uidVaeom);
    if (!brutDemande) return { rien: true, conf };
    try {
      demande = lireDemande(brutDemande);
    } catch (e) {
      throw new Refus(e instanceof ErreurCert ? e.message : "demande illisible");
    }
    ecrireEtat({ etat: "en_cours", id: demande.id, raison: null, avertissements: [], certificat: null, actuel: lireEtat()?.actuel ?? null }, ids.gidVaeom);
    const brutCert = lireAttente(dfd, F_CERT, LIMITES.certificats, ids.uidVaeom);
    const brutCle = lireAttente(dfd, F_CLE, LIMITES.cle, ids.uidVaeom);
    if (!brutCert || !brutCle) throw new Refus("certificat ou clé absent de la zone d'attente");
    // Copie en zone privée AVANT toute analyse : plus aucune lecture dans la zone de vaeom ensuite.
    dossierRoot(TRAVAIL, 0o700);
    viderTravail();
    ecrireAtomique(`${TRAVAIL}/${F_CERT}`, brutCert, 0o600, 0, 0);
    ecrireAtomique(`${TRAVAIL}/${F_CLE}`, brutCle, 0o600, 0, 0);
    // La clé ne reste pas dans /var/lib/vaeom-certs/attente.
    viderAttente(dfd);
  } catch (e) {
    viderAttente(dfd);
    if (e instanceof Refus) return { refus: e.message, demande, conf: conf ?? confOuNull() };
    log("erreur pendant la prise en charge de la demande", { erreur: String(e?.message ?? e).slice(0, 300) });
    return { refus: `prise en charge impossible : ${String(e?.message ?? e).slice(0, 200)} (journalctl -u vaeom-certs)`, demande, conf: conf ?? confOuNull() };
  } finally {
    fs.closeSync(dfd);
  }
  const certTexte = (lireRoot(`${TRAVAIL}/${F_CERT}`) ?? Buffer.alloc(0)).toString("utf8");
  const cleTexte = (lireRoot(`${TRAVAIL}/${F_CLE}`) ?? Buffer.alloc(0)).toString("utf8");
  return { demande, conf, certTexte, cleTexte };
}

async function installer(ids, conf, demande, certTexte, cleTexte) {
  const enPlace = await actuel(conf);
  if (conf.mode === "inconnu") return { id: demande.id, actuel: enPlace, avertissements: [], certificat: null, etat: "refuse", raison: "configuration TLS inattendue dans /etc/vaeom/caddy.env : relancer deploy/install.sh" };
  if (isIP(conf.domaine)) return { id: demande.id, actuel: enPlace, avertissements: [], certificat: null, etat: "refuse", raison: "adresse officielle en IP : un certificat fourni s'utilise avec un nom (relancer deploy/install.sh avec un nom de domaine)" };

  let racines;
  try {
    racines = tls.getCACertificates("system");
  } catch {
    racines = [];
  }
  const a = analyser({
    certificat: certTexte,
    cle: cleTexte,
    domaine: conf.domaine,
    aliases: conf.aliases,
    actuel: { mode: conf.mode, emetteur: conf.mode === "fichiers" ? (resumeFichier()?.emetteur ?? null) : null },
    confirmations: { emetteur: demande.confirmeEmetteur, bascule: demande.confirmeBascule },
    racines,
  });
  const base = { id: demande.id, avertissements: a.avertissements, certificat: a.resume, actuel: enPlace };
  if (!a.ok) return { ...base, etat: "refuse", raison: a.erreurs.join(" ; ") };
  if (a.resume.empreinte !== demande.empreinte) return { ...base, etat: "refuse", raison: "l'empreinte de la demande ne correspond pas au certificat déposé" };
  log("certificat valide", { empreinte: a.resume.empreinte, sujet: a.resume.sujet, emetteur: a.resume.emetteur, debut: a.resume.debut, fin: a.resume.fin, bascule: a.bascule, changementEmetteur: a.changementEmetteur });

  // 1. Sauvegarde de la configuration en place (zone de root 0700).
  dossierRoot(CERT_DIR, 0o750);
  fs.chownSync(CERT_DIR, 0, ids.gidCaddy);
  dossierRoot(PRECEDENT, 0o700);
  viderPrecedent(); // aucune sauvegarde d'une autre demande
  const ancienCert = lireRoot(CERT_FILE);
  const ancienneCle = lireRoot(KEY_FILE);
  const avaitFichiers = !!(ancienCert && ancienneCle);
  if (avaitFichiers) {
    ecrireAtomique(`${PRECEDENT}/${F_CERT}`, ancienCert, 0o600, 0, 0);
    ecrireAtomique(`${PRECEDENT}/${F_CLE}`, ancienneCle, 0o600, 0, 0);
  }
  const nouvelEnv = caddyEnvFichiers(conf.texte);
  const envChange = nouvelEnv !== conf.texte;
  if (envChange) ecrireAtomique(`${PRECEDENT}/caddy.env`, conf.texte, 0o600, 0, 0);
  // Manifeste EN DERNIER, avant tout changement : sa présence (même identifiant que l'état « en_cours ») dit qu'une
  // sauvegarde complète existe et que la configuration en place a pu changer (reprise après interruption, main()).
  ecrireAtomique(`${PRECEDENT}/${F_MANIFESTE}`, JSON.stringify({ id: demande.id, avaitFichiers, envChange }), 0o600, 0, 0);
  const ancienneEmpreinte = avaitFichiers && conf.mode === "fichiers" ? (resumeFichier()?.empreinte ?? null) : null;

  const retour = async (raison) => {
    log("retour arrière", { raison });
    try {
      if (avaitFichiers) {
        ecrireAtomique(CERT_FILE, ancienCert, 0o640, 0, ids.gidCaddy);
        ecrireAtomique(KEY_FILE, ancienneCle, 0o640, 0, ids.gidCaddy);
      } else {
        fs.rmSync(CERT_FILE, { force: true });
        fs.rmSync(KEY_FILE, { force: true });
      }
      if (envChange) ecrireAtomique(CADDY_ENV, conf.texte, 0o640, 0, ids.gidCaddy);
      await recharger();
      const ko = await controler(conf.domaine, ancienneEmpreinte);
      if (!ko) return { ...base, etat: "retour_arriere", raison, actuel: await actuel(lireConf()) };
      log("ÉCHEC CRITIQUE : l'ancienne configuration ne repart pas", { raison: ko });
      return { ...base, etat: "echec_critique", raison: `${raison} ; puis l'ancienne configuration ne repart pas (${ko}) : intervention console requise (sudo bash install.sh)` };
    } catch (e) {
      log("ÉCHEC CRITIQUE pendant le retour arrière", { erreur: String(e?.message ?? e) });
      return { ...base, etat: "echec_critique", raison: `${raison} ; retour arrière impossible : intervention console requise (sudo bash install.sh)` };
    }
  };

  try {
    // 2. Nouveaux fichiers (root:caddy 0640), fsync puis renommage atomique.
    ecrireAtomique(CERT_FILE, a.fullchain, 0o640, 0, ids.gidCaddy);
    ecrireAtomique(KEY_FILE, a.cle, 0o640, 0, ids.gidCaddy);
    // 3. Passage au mode « fichiers » : valeurs FIXES, anciennes lignes gardées dans precedent/caddy.env.
    if (envChange) ecrireAtomique(CADDY_ENV, nouvelEnv, 0o640, 0, ids.gidCaddy);
    // 4. Validation de la configuration, puis rechargement.
    if (!(await caddyValide(conf))) return await retour("configuration Caddy refusée par « caddy validate »");
    const r = await recharger();
    if (!r.ok) return await retour("rechargement de Caddy en échec");
    // 5. Contrôles.
    const ko = await controler(conf.domaine, a.resume.empreinte);
    if (ko) return await retour(ko);
  } catch (e) {
    return await retour(`erreur pendant l'installation : ${String(e?.message ?? e).slice(0, 200)}`);
  }
  // Sauvegarde effacée par main() APRÈS l'écriture de l'état final (une interruption avant reste ainsi réparable).
  return { ...base, etat: "installe", raison: null, actuel: await actuel(lireConf()) };
}

/** Sauvegarde effacée (ancienne clé comprise) : appelé quand la configuration en service est connue et stable. */
function viderPrecedent() {
  for (const nom of [F_MANIFESTE, F_CERT, F_CLE, "caddy.env"]) {
    try {
      fs.rmSync(`${PRECEDENT}/${nom}`, { force: true });
    } catch (e) {
      log(`effacement de precedent/${nom} impossible : ${e.code ?? e.message}`);
    }
  }
}

/**
 * Reprise d'un traitement interrompu (« en_cours » trouvé au lancement) : la sauvegarde de CETTE demande (manifeste)
 * est restaurée (fichiers, ou leur absence, et anciennes lignes VAEOM_TLS* de caddy.env), Caddy est rechargé et
 * contrôlé ; l'état devient « retour_arriere » (raison : interruption), ou « echec_critique » si l'ancienne
 * configuration ne repart pas. Sans manifeste : rien n'avait changé, rien n'est restauré.
 */
async function reprendre(ids, precedent) {
  let manifeste = null;
  try {
    manifeste = lireRoot(`${PRECEDENT}/${F_MANIFESTE}`);
  } catch (e) {
    log(`manifeste de la sauvegarde illisible : ${e.message}`);
  }
  const plan = planReprise(precedent, manifeste);
  if (!plan) return;
  log("reprise après interruption", { id: plan.id, restaurer: !!plan.restaurer });
  const base = { id: plan.id, avertissements: [], certificat: precedent.certificat ?? null };
  let etat = { ...base, etat: "retour_arriere", raison: plan.raison };
  if (plan.restaurer) {
    try {
      if (plan.restaurer.avaitFichiers) {
        const cert = lireRoot(`${PRECEDENT}/${F_CERT}`);
        const cle = lireRoot(`${PRECEDENT}/${F_CLE}`);
        if (!cert || !cle) throw new Error("sauvegarde incomplète");
        ecrireAtomique(CERT_FILE, cert, 0o640, 0, ids.gidCaddy);
        ecrireAtomique(KEY_FILE, cle, 0o640, 0, ids.gidCaddy);
      } else {
        fs.rmSync(CERT_FILE, { force: true });
        fs.rmSync(KEY_FILE, { force: true });
      }
      if (plan.restaurer.envChange) {
        const env = lireRoot(`${PRECEDENT}/caddy.env`);
        if (!env) throw new Error("caddy.env absent de la sauvegarde");
        ecrireAtomique(CADDY_ENV, env, 0o640, 0, ids.gidCaddy);
      }
      await recharger();
      const ko = await controler(lireConf().domaine, null);
      if (ko) etat = { ...base, etat: "echec_critique", raison: `${plan.raison}, mais elle ne repart pas (${ko}) : intervention console requise (sudo bash install.sh)` };
    } catch (e) {
      log("ÉCHEC CRITIQUE pendant la reprise", { erreur: String(e?.message ?? e) });
      etat = { ...base, etat: "echec_critique", raison: `interruption pendant l'installation ; restauration impossible (${String(e?.message ?? e).slice(0, 200)}) : intervention console requise (sudo bash install.sh)` };
    }
  }
  const conf = confOuNull();
  ecrireEtat({ ...etat, actuel: conf ? await actuel(conf) : (precedent.actuel ?? null) }, ids.gidVaeom);
  log(`résultat de la reprise : ${etat.etat}`, { id: plan.id, raison: etat.raison });
  if (etat.etat === "retour_arriere") viderPrecedent();
  else process.exitCode = 2;
}

async function main() {
  if (process.getuid?.() !== 0) throw new Error("à lancer par vaeom-certs.service (root)");
  process.umask(0o077);
  const ids = {
    uidVaeom: idDe("/etc/passwd", "vaeom", 2),
    gidVaeom: idDe("/etc/group", "vaeom", 2),
    gidCaddy: idDe("/etc/group", "caddy", 2),
  };
  dossierRoot(ETAT_DIR, 0o750);
  fs.chownSync(ETAT_DIR, 0, ids.gidVaeom);
  // Pas de verrou fichier : systemd ne lance jamais deux fois à la fois ce service oneshot. Ancien verrou retiré.
  fs.rmSync(ANCIEN_VERROU, { force: true });
  try {
    // 1. Reprise d'un traitement interrompu (arrêt de la machine, délai dépassé) : lancé aussi au démarrage (WantedBy).
    const precedent = lireEtat();
    if (precedent?.etat === "en_cours") await reprendre(ids, precedent);
    else if (precedent?.etat !== "echec_critique") viderPrecedent(); // sauvegarde laissée par une version antérieure
    // 2. Demande en attente, ou relevé du certificat en place.
    const t = await traiter(ids);
    if (t.rien) {
      const avant = lireEtat();
      ecrireEtat({ etat: avant?.etat ?? "aucune", id: avant?.id ?? null, raison: avant?.raison ?? null, avertissements: avant?.avertissements ?? [], certificat: avant?.certificat ?? null, actuel: await actuel(t.conf) }, ids.gidVaeom);
      log("relevé du certificat en place effectué");
      return;
    }
    let etat;
    if (t.refus) {
      etat = { etat: "refuse", id: t.demande?.id ?? null, raison: t.refus, avertissements: [], certificat: null, actuel: t.conf ? await actuel(t.conf) : (lireEtat()?.actuel ?? null) };
    } else {
      etat = await installer(ids, t.conf, t.demande, t.certTexte, t.cleTexte);
      if (!etat.actuel) etat.actuel = await actuel(lireConf());
    }
    ecrireEtat(etat, ids.gidVaeom);
    log(`résultat : ${etat.etat}`, { id: etat.id ?? null, raison: etat.raison ?? null, empreinte: etat.certificat?.empreinte ?? null, fin: etat.certificat?.fin ?? null });
    // État final écrit : la sauvegarde (ancienne clé comprise) n'a plus d'usage, sauf après un échec critique.
    if (etat.etat === "echec_critique") process.exitCode = 2;
    else viderPrecedent();
  } catch (e) {
    // Erreur imprévue : jamais d'état « en_cours » laissé derrière soi ; la configuration d'avant est restaurée si la
    // sauvegarde de cette demande existe (même chemin qu'une reprise après interruption).
    log("erreur interne", { erreur: String(e?.message ?? e).slice(0, 300) });
    try {
      const precedent = lireEtat();
      if (precedent?.etat === "en_cours") await reprendre(ids, precedent);
    } catch {
      try {
        const precedent = lireEtat();
        if (precedent?.etat === "en_cours") ecrireEtat({ etat: "refuse", id: precedent.id ?? null, raison: "erreur interne du composant d'installation (journalctl -u vaeom-certs)", avertissements: [], certificat: null, actuel: precedent?.actuel ?? null }, ids.gidVaeom);
      } catch {
        // État impossible à écrire : la cause est dans le journal.
      }
    }
    process.exitCode = process.exitCode === 2 ? 2 : 1;
  } finally {
    viderTravail();
  }
}

// Lancé directement (vaeom-certs.service) : traitement. Importé (tests) : rien n'est exécuté.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(`erreur : ${String(e?.message ?? e)}`);
    process.exitCode = 1;
  });
}
