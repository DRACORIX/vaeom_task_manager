#!/usr/bin/node
// Vaeom Task Manager : composant root d'installation d'un certificat TLS déposé depuis l'administration (ADR-008).
// Installé par deploy/install.sh dans /usr/local/libexec/vaeom-certs/ (root:root, 0755 ; avec verif.mjs) et lancé
// UNIQUEMENT par vaeom-certs.service (oneshot, durci), lui-même déclenché par vaeom-certs.path quand l'application
// dépose /var/lib/vaeom-certs/attente/demande.json. Jamais exécuté depuis /opt/vaeom (écrit par l'updater).
//
// Sans demande en attente : relevé du certificat en place (résumé public dans etat.json), rien d'autre.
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
import { CERT_FILE, ErreurCert, KEY_FILE, LIMITES, analyser, caddyEnvFichiers, lireCaddyEnv, lireDemande, resumer } from "./verif.mjs";

const ETAT_DIR = "/var/lib/vaeom-certs";
const ATTENTE = `${ETAT_DIR}/attente`;
const TRAVAIL = `${ETAT_DIR}/travail`;
const ETAT = `${ETAT_DIR}/etat.json`;
const VERROU = `${ETAT_DIR}/verrou`;
const CERT_DIR = "/etc/caddy/certs";
const PRECEDENT = `${CERT_DIR}/precedent`;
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
  const fd = fs.openSync(ATTENTE, C.O_RDONLY | C.O_DIRECTORY | C.O_NOFOLLOW);
  const st = fs.fstatSync(fd);
  if (!st.isDirectory() || st.uid !== uidVaeom || (st.mode & 0o077) !== 0) {
    fs.closeSync(fd);
    throw new Refus("zone d'attente : dossier du compte vaeom en 0700 attendu");
  }
  return fd;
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

/** Effacement des trois noms fixes, relatifs au dossier ouvert (un lien est effacé lui-même, jamais sa cible). */
function viderAttente(dfd) {
  for (const nom of [F_CERT, F_CLE, F_DEMANDE]) {
    try {
      fs.unlinkSync(dansAttente(dfd, nom));
    } catch (e) {
      if (e.code !== "ENOENT") log(`effacement de ${nom} impossible : ${e.code}`);
    }
  }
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
  return new Promise((resolve) => {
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

// --- Verrou (un seul traitement à la fois, en plus de la sérialisation de systemd) -------------------------------------
function prendreVerrou() {
  for (let essai = 0; essai < 2; essai++) {
    try {
      const fd = fs.openSync(VERROU, C.O_WRONLY | C.O_CREAT | C.O_EXCL | C.O_NOFOLLOW, 0o600);
      fs.writeSync(fd, String(process.pid));
      fs.closeSync(fd);
      return true;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      const pid = Number((lireRoot(VERROU) ?? "").toString().trim());
      let vivant = false;
      try {
        if (Number.isSafeInteger(pid) && pid > 1) {
          process.kill(pid, 0);
          vivant = true;
        }
      } catch {
        vivant = false;
      }
      if (vivant) return false;
      fs.rmSync(VERROU, { force: true });
    }
  }
  return false;
}

// --- Traitement d'une demande --------------------------------------------------------------------------------------------
async function traiter(ids) {
  const conf = lireConf();
  let dfd;
  try {
    dfd = ouvrirAttente(ids.uidVaeom);
  } catch (e) {
    if (e.code === "ENOENT") return { rien: true, conf };
    throw e;
  }
  let demande;
  let brutCert;
  let brutCle;
  try {
    const brutDemande = lireAttente(dfd, F_DEMANDE, LIMITES.demande, ids.uidVaeom);
    if (!brutDemande) return { rien: true, conf };
    try {
      demande = lireDemande(brutDemande);
    } catch (e) {
      throw new Refus(e instanceof ErreurCert ? e.message : "demande illisible");
    }
    ecrireEtat({ etat: "en_cours", id: demande.id, raison: null, avertissements: [], certificat: null, actuel: lireEtat()?.actuel ?? null }, ids.gidVaeom);
    brutCert = lireAttente(dfd, F_CERT, LIMITES.certificats, ids.uidVaeom);
    brutCle = lireAttente(dfd, F_CLE, LIMITES.cle, ids.uidVaeom);
    if (!brutCert || !brutCle) throw new Refus("certificat ou clé absent de la zone d'attente");
    // Copie en zone privée AVANT toute analyse : plus aucune lecture dans la zone de vaeom ensuite.
    dossierRoot(TRAVAIL, 0o700);
    viderTravail();
    ecrireAtomique(`${TRAVAIL}/${F_CERT}`, brutCert, 0o600, 0, 0);
    ecrireAtomique(`${TRAVAIL}/${F_CLE}`, brutCle, 0o600, 0, 0);
  } catch (e) {
    viderAttente(dfd);
    fs.closeSync(dfd);
    if (e instanceof Refus) return { refus: e.message, demande, conf };
    throw e;
  }
  // La clé ne reste pas dans /var/lib/vaeom-certs/attente.
  viderAttente(dfd);
  fs.closeSync(dfd);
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
  // Ancienne clé effacée de la sauvegarde : seule la configuration en service reste.
  for (const nom of [F_CERT, F_CLE, "caddy.env"]) fs.rmSync(`${PRECEDENT}/${nom}`, { force: true });
  return { ...base, etat: "installe", raison: null, actuel: await actuel(lireConf()) };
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
  if (!prendreVerrou()) {
    log("traitement déjà en cours : rien à faire");
    return;
  }
  try {
    const t = await traiter(ids);
    if (t.rien) {
      // Aucune demande : relevé du certificat en place seulement (installation, redémarrage).
      const precedent = lireEtat();
      // Un « en_cours » sans demande vient d'un traitement interrompu (arrêt, délai dépassé) : il ne bloque pas l'interface.
      const interrompu = precedent?.etat === "en_cours";
      ecrireEtat({ etat: interrompu ? "refuse" : (precedent?.etat ?? "aucune"), id: precedent?.id ?? null, raison: interrompu ? "traitement interrompu (journalctl -u vaeom-certs) : vérifier le certificat en place, puis recommencer" : (precedent?.raison ?? null), avertissements: precedent?.avertissements ?? [], certificat: precedent?.certificat ?? null, actuel: await actuel(t.conf) }, ids.gidVaeom);
      log("relevé du certificat en place effectué");
      return;
    }
    let etat;
    if (t.refus) {
      etat = { etat: "refuse", id: t.demande?.id ?? null, raison: t.refus, avertissements: [], certificat: null, actuel: await actuel(t.conf) };
    } else {
      etat = await installer(ids, t.conf, t.demande, t.certTexte, t.cleTexte);
      if (!etat.actuel) etat.actuel = await actuel(lireConf());
    }
    ecrireEtat(etat, ids.gidVaeom);
    log(`résultat : ${etat.etat}`, { id: etat.id ?? null, raison: etat.raison ?? null, empreinte: etat.certificat?.empreinte ?? null, fin: etat.certificat?.fin ?? null });
    if (etat.etat === "echec_critique") process.exitCode = 2;
  } catch (e) {
    // Erreur imprévue : jamais d'état « en_cours » laissé derrière soi.
    log("erreur interne", { erreur: String(e?.message ?? e).slice(0, 300) });
    try {
      const precedent = lireEtat();
      if (precedent?.etat === "en_cours") ecrireEtat({ etat: "refuse", id: precedent.id ?? null, raison: "erreur interne du composant d'installation (journalctl -u vaeom-certs)", avertissements: [], certificat: null, actuel: precedent?.actuel ?? null }, ids.gidVaeom);
    } catch {
      // État impossible à écrire : la cause est dans le journal.
    }
    process.exitCode = 1;
  } finally {
    viderTravail();
    fs.rmSync(VERROU, { force: true });
  }
}

main().catch((e) => {
  console.error(`erreur : ${String(e?.message ?? e)}`);
  process.exitCode = 1;
});
