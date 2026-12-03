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
// ADR-010 (champ « type » de la demande, champs exacts par type) : création d'une demande à l'AD CS (clé générée ICI,
// gardée dans demande-ad/, root 0700, jamais lisible par l'application), annulation, installation du certificat rendu
// par l'AD CS (appariement avec la clé en attente, aucune clé venue de l'application), passage au mode local (autorité
// interne de Caddy), autorités de l'entreprise (ajout / retrait, revérifiées à chaque lecture). Expiration d'une
// demande en attente après 30 jours, appliquée au démarrage et au relevé quotidien (vaeom-certs.timer).
//
// Confirmation sur le serveur (S-20, décision du 2026-12-03) : un changement d'émetteur (autre autorité ou autre mode)
// et le passage au certificat local (clé de l'entreprise retirée) sont validés puis MIS EN ATTENTE dans confirmation/
// (root 0700) ; rien ne change avant « sudo vaeom certificat-confirmer » (ordre écrit par root, jamais par l'application).
// Alerte au journal (priorité « warning ») à chaque changement d'émetteur ; ancienne clé sauvegardée (sauvegardes/,
// root 0600, rotation). Le renouvellement par le même émetteur ne demande rien de plus.
//
// Ce que ce programme ne fait JAMAIS : suivre un lien ; ouvrir dans la zone d'attente autre chose que trois noms fixes ;
// lire un chemin, une commande ou une option dans la demande (les noms d'une demande à l'AD sont revalidés et seulement
// encodés en DER) ; passer un contenu déposé à un shell ; écrire ailleurs que dans /etc/caddy/certs, /var/lib/vaeom-certs
// et les lignes VAEOM_TLS / VAEOM_TLS_KEY de /etc/vaeom/caddy/caddy.env ; journaliser une clé privée ; analyser du PKCS#7
// ou du DER arbitraire ; contacter un autre hôte que 127.0.0.1 ; ajouter une autorité au magasin de confiance du système ;
// créer lui-même le dossier demande-ad/ ; parler à systemd (ni D-Bus, ni socket privé : InaccessiblePaths) ; faire
// autre chose que recharger Caddy par son API d'administration (socket Unix /run/caddy/admin.sock, « caddy reload »).
import { Buffer } from "node:buffer";
import { execFile } from "node:child_process";
import console from "node:console";
import { X509Certificate, createPrivateKey, createPublicKey } from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import { isIP } from "node:net";
import process from "node:process";
import { setTimeout } from "node:timers";
import tls from "node:tls";
import { pathToFileURL } from "node:url";
import {
  AUTORITES_MAX, CERT_FILE, COMPOSANT_VERSION, DEMANDE_AD_JOURS, ErreurCert, demandeExpiree, KEY_FILE, LIMITES, analyser, analyserAd, blocsPem,
  caddyEnvFichiers, caddyEnvInterne, creerCsr, empreinteSpki, genererCle, lireAutorites, lireCaddyEnv, lireDemande, pemCertificats,
  planReprise, resumer, validerNoms, verifierAutorite,
  empreinteTexte, exigeConfirmation, lireOperation, lireOrdre, nomSauvegarde, operationConfirmation, referenceEnPlace, resumeOperation,
  sansControle, sauvegardesAEffacer, texteConfirmation, variablesCaddy,
} from "./verif.mjs";

const ETAT_DIR = "/var/lib/vaeom-certs";
const ATTENTE = `${ETAT_DIR}/attente`;
const TRAVAIL = `${ETAT_DIR}/travail`;
const ETAT = `${ETAT_DIR}/etat.json`;
// Demande à l'AD en attente (ADR-010) : dossier root 0700 créé par install.sh AVANT le démarrage de vaeom.service
// (InaccessiblePaths pour l'application) ; jamais créé ici. Clé (0600) et résumé (0600) ; demande publiée à part.
const DEMANDE_AD = `${ETAT_DIR}/demande-ad`;
const DEMANDE_AD_CLE = `${DEMANDE_AD}/key.pem`;
const DEMANDE_AD_INFO = `${DEMANDE_AD}/demande.json`;
const DEMANDE_AD_CSR = `${ETAT_DIR}/demande-ad.csr`;
const AUTORITES = `${ETAT_DIR}/autorites.pem`;
// Autorité racine de l'autorité interne de Caddy (mode local) : lue pour afficher sa validité, jamais modifiée. Chemin
// du compte caddy : parcouru dossier par dossier sans jamais suivre un lien (lireCheminCaddy).
const CADDY_HOME = "/var/lib/caddy";
const CADDY_RACINE_SEGMENTS = [".local", "share", "caddy", "pki", "authorities", "local", "root.crt"];
// Opération en attente de confirmation sur le serveur (S-20) : dossier de root 0700 (vaeom.service : InaccessiblePaths).
// operation.json (résumé et référence), resume.txt (texte affiché par « vaeom certificat-confirmer »), id, et les
// fichiers validés à installer (fullchain.pem, key.pem). Ordres de root : confirme / annule (identifiant de l'opération).
const CONFIRMATION = `${ETAT_DIR}/confirmation`;
const OPERATION = `${CONFIRMATION}/operation.json`;
const F_ORDRE_CONFIRME = "confirme";
const F_ORDRE_ANNULE = "annule";
// Anciennes clés remplacées ou retirées (S-20) : sauvegardes/<instant>/ (root 0700, fichiers 0600), rotation.
const SAUVEGARDES = `${ETAT_DIR}/sauvegardes`;
const JOUR = 86_400_000;
// Ancien verrou fichier (v0.18.0), persistant : supprimé. systemd sérialise déjà les lancements d'un service oneshot.
const ANCIEN_VERROU = `${ETAT_DIR}/verrou`;
const CERT_DIR = "/etc/caddy/certs";
const PRECEDENT = `${CERT_DIR}/precedent`;
const F_MANIFESTE = "manifeste.json";
// Dossier dédié (S-17) : le composant n'écrit plus dans /etc/vaeom (jeton, configuration de l'updater).
const CADDY_ENV = "/etc/vaeom/caddy/caddy.env";
const CADDYFILE = "/etc/caddy/Caddyfile";
const CADDY = "/usr/bin/caddy";
const PATH_SYS = "/usr/sbin:/usr/bin:/sbin:/bin";
// Noms FIXES de la zone d'attente (aucun autre n'est jamais ouvert ni effacé).
const F_CERT = "fullchain.pem";
const F_CLE = "key.pem";
const F_DEMANDE = "demande.json";
const DELAI_CONTROLE_MS = 30_000;
const C = fs.constants;
// Compte caddy (fichier de root /etc/passwd), lu au lancement par main() ; null tant qu'il n'est pas connu.
let UID_CADDY = null;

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
 * Effacement prudent d'une entrée de la zone d'attente (dossier du compte vaeom) : lstat (jamais suivi), puis un lien,
 * un fichier ou un tube est effacé lui-même (jamais sa cible). JAMAIS de récursion : vaeom pourrait remplacer un
 * sous-dossier par un lien pendant le parcours et faire effacer par root des fichiers hors de sa zone. Un dossier n'est
 * retiré que s'il est vide (rmdir) ; sinon erreur ENOTEMPTY. Renvoie vrai si quelque chose a été effacé. Exporté pour
 * les tests (vitest, sous Windows compris).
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
  if (st.isDirectory()) fs.rmdirSync(chemin);
  else fs.unlinkSync(chemin);
  return true;
}

/**
 * Effacement des trois noms fixes (`chemin(nom)` : chemin relatif au dossier ouvert) ; jamais une erreur (elle est
 * journalisée). Un demande.json impossible à effacer (dossier non vide) est RENOMMÉ à côté, dans la même zone : il ne
 * redéclenche plus vaeom-certs.path (pas de boucle) ; l'application efface ces restes elle-même. Exporté pour les tests.
 * @param {(nom: string) => string} chemin
 */
export function viderZone(chemin) {
  for (const nom of [F_CERT, F_CLE, F_DEMANDE]) {
    try {
      effacerEntree(chemin(nom));
    } catch (e) {
      log(`effacement de ${nom} impossible : ${e.code ?? e.message}`);
      if (nom !== F_DEMANDE) continue;
      try {
        fs.renameSync(chemin(F_DEMANDE), chemin(`.refuse-${Date.now()}`));
        log("demande.json (dossier non vide) mis de côté dans la zone d'attente : refusé");
      } catch (x) {
        log(`mise de côté de demande.json impossible : ${x.code ?? x.message}`);
      }
    }
  }
}

const viderAttente = (dfd) => viderZone((nom) => dansAttente(dfd, nom));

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

/**
 * État public, écrit à chaque passage : résultat de la dernière demande, certificat en place, demande à l'AD en
 * attente (résumé public, jamais la clé), autorités enregistrées (résumés), fonctions offertes (composantVersion).
 * La dernière demande à l'AD expirée est gardée d'un passage à l'autre : l'application la journalise une fois.
 */
function ecrireEtat(etat, gidVaeom) {
  let demandeAdExpiree = etat.demandeAdExpiree;
  if (demandeAdExpiree === undefined) demandeAdExpiree = lireEtat()?.demandeAdExpiree ?? null;
  const complet = {
    version: 1, composantVersion: COMPOSANT_VERSION, maj: new Date().toISOString(), type: "installer", ...etat,
    demandeAd: resumeDemandeAd(), demandeAdExpiree, autorites: resumeAutorites(), confirmation: resumeOperation(lireOperationEnAttente()),
  };
  ecrireAtomique(ETAT, `${JSON.stringify(complet, null, 2)}\n`, 0o640, 0, gidVaeom);
}

// --- Demande à l'AD en attente (ADR-010) ---------------------------------------------------------------------------------
/** Dossier de la demande : vrai dossier de root en 0700, créé par install.sh. Jamais créé ici (Refus s'il manque). */
function dossierDemandeAd() {
  let st;
  try {
    st = fs.lstatSync(DEMANDE_AD);
  } catch {
    throw new Refus("dossier de la demande à l'AD absent : relancer « sudo bash install.sh »");
  }
  if (!st.isDirectory() || st.uid !== 0 || (st.mode & 0o777) !== 0o700) throw new Refus("dossier de la demande à l'AD mal réglé (root 0700 attendu) : relancer « sudo bash install.sh »");
}

/** Résumé de la demande en attente (fichier de root), ou null. */
function lireInfoDemandeAd() {
  try {
    const b = lireRoot(DEMANDE_AD_INFO);
    if (!b) return null;
    const m = JSON.parse(b.toString("utf8"));
    if (!m || typeof m.empreinteSpki !== "string" || typeof m.expire !== "string" || typeof m.cn !== "string" || !Array.isArray(m.san)) return null;
    return m;
  } catch {
    return null;
  }
}

function resumeDemandeAd() {
  const m = lireInfoDemandeAd();
  if (!m) return null;
  return { etat: "en_attente", creee: m.creee, expire: m.expire, cn: m.cn, san: m.san.map((e) => `${e.type}:${e.valeur}`), algo: m.algo, empreinteSpki: m.empreinteSpki };
}

/** Écrasement (au mieux) puis effacement d'un fichier de root ; jamais un lien suivi. */
function effacerSecret(p) {
  try {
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
    if (e.code !== "ENOENT") log(`effacement de ${p} impossible : ${e.code ?? e.message}`);
  }
}

/** Clé, résumé et demande publiée effacés (annulation, expiration, installation réussie, restes incohérents). */
function effacerDemandeAd(raison) {
  const m = lireInfoDemandeAd();
  effacerSecret(DEMANDE_AD_CLE);
  effacerSecret(DEMANDE_AD_INFO);
  nettoyerNouveaux();
  fs.rmSync(DEMANDE_AD_CSR, { force: true });
  fs.rmSync(`${DEMANDE_AD_CSR}.nouveau`, { force: true });
  log(`demande à l'AD effacée (${raison})`, { empreinteSpki: m?.empreinteSpki ?? null });
}

/** Noms laissés par une écriture atomique interrompue (ecrireAtomique : « <nom>.nouveau »). Exporté pour les tests. */
export const restesAtomiques = (noms) => noms.filter((n) => typeof n === "string" && n.endsWith(".nouveau") && !n.includes("/"));

/**
 * Clé de la demande en attente lue par node:crypto ; null si elle est illisible (fichier abîmé) : la demande est alors
 * refusée avec « annuler la demande », jamais une erreur interne. Exporté pour les tests.
 */
export function lireCleAttente(brut) {
  try {
    return createPrivateKey(brut);
  } catch {
    return null;
  }
}

/** Mode local et fichiers d'un certificat fourni encore présents (effacement interrompu) : à effacer. Exporté pour les tests. */
export const fichiersFournisAEffacer = (mode, certPresent, clePresente) => mode === "internal" && (certPresent || clePresente);

/** Restes d'une écriture atomique interrompue (*.nouveau) dans demande-ad/ : écrasés puis effacés. */
function nettoyerNouveaux() {
  let noms;
  try {
    noms = fs.readdirSync(DEMANDE_AD);
  } catch {
    return;
  }
  for (const n of restesAtomiques(noms)) effacerSecret(`${DEMANDE_AD}/${n}`);
}

/**
 * Au début de chaque passage (démarrage, relevé quotidien, demande) : restes incohérents effacés (clé sans résumé, ou
 * l'inverse : création interrompue), demande expirée effacée (30 jours), demande déjà installée effacée (la clé en
 * service est la sienne : installation réussie, effacement interrompu). Renvoie le résumé d'une demande expirée, ou null.
 */
function entretenirDemandeAd() {
  try {
    if (!fs.lstatSync(DEMANDE_AD).isDirectory()) return null;
  } catch {
    return null;
  }
  nettoyerNouveaux();
  const m = lireInfoDemandeAd();
  let cle = null;
  try {
    cle = lireRoot(DEMANDE_AD_CLE);
  } catch (e) {
    log(`clé de la demande illisible : ${e.message}`);
  }
  if (!m || !cle) {
    if (m || cle) effacerDemandeAd("restes d'une création interrompue");
    return null;
  }
  if (demandeExpiree(m.expire)) {
    effacerDemandeAd("expirée");
    return { empreinteSpki: m.empreinteSpki, cn: m.cn, expiree: new Date().toISOString() };
  }
  try {
    const enService = lireRoot(KEY_FILE);
    if (enService && empreinteSpki(createPublicKey(createPrivateKey(enService))) === m.empreinteSpki) effacerDemandeAd("installée");
  } catch {
    // Clé en service illisible : rien à conclure.
  }
  return null;
}

// --- Autorités de l'entreprise (ADR-010 § 6) -----------------------------------------------------------------------------
function autoritesEnregistrees() {
  try {
    const b = lireRoot(AUTORITES);
    const r = lireAutorites(b ? b.toString("utf8") : "");
    for (const x of r.refusees) log("autorité enregistrée ignorée", x);
    return r.valides;
  } catch (e) {
    log(`autorités enregistrées illisibles : ${String(e?.message ?? e).slice(0, 200)}`);
    return [];
  }
}

const resumeAutorites = () => autoritesEnregistrees().map(resumer);

// --- Commandes : chemins absolus, arguments fixes, aucun shell ----------------------------------------------------------
function lancer(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: opts.timeout ?? 60_000, env: opts.env ?? { PATH: PATH_SYS }, cwd: "/", maxBuffer: 256 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      resolve({ ok: !err, code: err ? (err.code ?? 1) : 0, expire: Boolean(err?.killed) && err?.code !== "ERR_CHILD_PROCESS_STDIO_MAXBUFFER", sortie: `${stdout}${stderr}`.slice(-2000) });
    });
  });
}

/** caddy validate avec les valeurs TLS FIXES du mode visé (fichiers : chemins fixes ; local : internal). */
async function caddyValide(conf, tlsVise = { tls: CERT_FILE, cle: KEY_FILE }) {
  const maison = `${TRAVAIL}/caddy`;
  dossierRoot(maison, 0o700);
  const r = await lancer(CADDY, ["validate", "--config", CADDYFILE, "--adapter", "caddyfile"], {
    timeout: 30_000,
    env: {
      PATH: PATH_SYS, HOME: maison, XDG_DATA_HOME: `${maison}/data`, XDG_CONFIG_HOME: `${maison}/config`,
      VAEOM_DOMAIN: conf.domaine, VAEOM_ALIASES: conf.aliases.join(" "), VAEOM_TLS: tlsVise.tls, VAEOM_TLS_KEY: tlsVise.cle,
    },
  });
  fs.rmSync(maison, { recursive: true, force: true });
  if (r.ok) return { ok: true, raison: null };
  log("caddy validate a échoué", { expire: r.expire, sortie: r.sortie.split("\n").slice(-5).join(" | ") });
  // Raison montrée dans « Dernière demande » : délai dépassé, ou dernier message d'erreur de Caddy (texte borné, sans contrôle).
  if (r.expire) return { ok: false, raison: "Caddy n'a pas répondu en 30 s pendant la vérification de sa configuration (accès réseau bloqué ? voir vaeom journaux certs)" };
  const ligne = r.sortie.split("\n").reverse().find((l) => /error/i.test(l)) ?? "";
  const brut = /"(?:msg|error)":"((?:[^"\\]|\\.){1,300})"/.exec(ligne)?.[1];
  let texte = ligne;
  if (brut !== undefined) {
    try { texte = JSON.parse(`"${brut}"`); } catch { texte = brut; }
  }
  const msg = String(texte).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").slice(0, 300).trim();
  return { ok: false, raison: `configuration Caddy refusée par « caddy validate »${msg ? ` : ${msg}` : ""}` };
}

/**
 * Rechargement de Caddy par son API d'administration (socket Unix du Caddyfile, comme l'ExecReload du paquet), avec
 * les variables de caddy.env EN PLACE (relues ici) : même effet que « systemctl reload caddy », sans D-Bus ni socket
 * privé de systemd (InaccessiblePaths de vaeom-certs.service : un code exécuté ici ne peut plus commander systemd).
 */
async function recharger() {
  let vars;
  try {
    const b = lireRoot(CADDY_ENV);
    if (!b) return { ok: false, code: 1, expire: false, sortie: "caddy.env absent" };
    vars = variablesCaddy(b.toString("utf8"));
  } catch (e) {
    return { ok: false, code: 1, expire: false, sortie: String(e?.message ?? e) };
  }
  dossierRoot(TRAVAIL, 0o700);
  const maison = `${TRAVAIL}/caddy-reload`;
  dossierRoot(maison, 0o700);
  const r = await lancer(CADDY, ["reload", "--config", CADDYFILE, "--adapter", "caddyfile", "--force"], {
    timeout: 30_000,
    env: { PATH: PATH_SYS, HOME: maison, XDG_DATA_HOME: `${maison}/data`, XDG_CONFIG_HOME: `${maison}/config`, ...vars },
  });
  fs.rmSync(maison, { recursive: true, force: true });
  if (!r.ok) log("rechargement de Caddy en échec", { expire: r.expire, sortie: sansControle(r.sortie.split("\n").slice(-3).join(" | "), 400) });
  return r;
}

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

/** Le certificat présenté vient de l'autorité interne de Caddy (mode local). */
const deCaddyInterne = (c) => /Caddy Local Authority/.test(c.issuer);

/**
 * Contrôles après rechargement (30 s au plus) : Caddy actif, certificat attendu présenté (empreinte, ou condition pour
 * le mode local ; rien si null), /healthz en 200.
 * @param {string} domaine
 * @param {string | ((c: X509Certificate) => boolean) | null} attendu
 */
async function controler(domaine, attendu) {
  const fin = Date.now() + DELAI_CONTROLE_MS;
  let derniere = "contrôle non effectué";
  while (Date.now() < fin) {
    // Plus de « systemctl is-active » (D-Bus inaccessible, S-17) : la poignée de main TLS dit si Caddy répond.
    const c = await empreintePresentee(domaine);
    if (!c) derniere = "aucune poignée de main TLS sur 127.0.0.1:443 (Caddy arrêté ?)";
    else if (typeof attendu === "string" && c.fingerprint256 !== attendu) derniere = "le certificat présenté n'est pas le nouveau";
    else if (typeof attendu === "function" && !attendu(c)) derniere = "le certificat présenté n'est pas celui de l'autorité interne de Caddy";
    else {
      const s = await sante(domaine);
      if (s === 200) return null;
      derniere = `/healthz répond ${s || "rien"}`;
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

/**
 * Certificats du fichier EN SERVICE (posé par root après validation, et confirmation s'il y a lieu) : la nouvelle feuille
 * doit être signée par l'un d'eux pour compter comme « même émetteur » (S-20 : un nom d'autorité se copie, pas sa clé).
 * Fichier illisible ou absent : liste vide (le changement attend alors la confirmation sur le serveur).
 */
function chaineEnService() {
  try {
    const b = lireRoot(CERT_FILE);
    if (!b) return [];
    return blocsPem(b.toString("utf8"), "certificat en service").blocs.filter((x) => x.type === "CERTIFICATE").slice(0, LIMITES.nbCertificats + AUTORITES_MAX).map((x) => new X509Certificate(x.der));
  } catch {
    return [];
  }
}

/**
 * Fichier public du compte caddy (autorité racine locale) : root ne suit JAMAIS un lien posé par ce compte. Chaque
 * dossier est ouvert depuis le précédent (/proc/self/fd/N/nom, équivalent d'openat) avec O_NOFOLLOW ; le fichier final
 * appartient à caddy, un seul lien physique, 16 Kio au plus. Sinon null.
 */
function lireCheminCaddy(uidCaddy) {
  const fds = [];
  try {
    let dfd = fs.openSync(CADDY_HOME, C.O_RDONLY | C.O_DIRECTORY | C.O_NOFOLLOW);
    fds.push(dfd);
    const dossiers = CADDY_RACINE_SEGMENTS.slice(0, -1);
    for (const nom of dossiers) {
      dfd = fs.openSync(`/proc/self/fd/${dfd}/${nom}`, C.O_RDONLY | C.O_DIRECTORY | C.O_NOFOLLOW);
      fds.push(dfd);
    }
    const fd = fs.openSync(`/proc/self/fd/${dfd}/${CADDY_RACINE_SEGMENTS.at(-1)}`, C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK | C.O_NOCTTY);
    fds.push(fd);
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > 16 * 1024 || st.nlink !== 1 || (uidCaddy !== null && st.uid !== uidCaddy)) return null;
    return fs.readFileSync(fd);
  } catch {
    return null;
  } finally {
    for (const fd of fds.reverse()) {
      try {
        fs.closeSync(fd);
      } catch {
        // déjà fermé
      }
    }
  }
}

/** Empreinte de la clé publique d'un certificat (appariement, message « c'est l'ancien certificat »). */
const spkiDe = (x) => {
  try {
    return empreinteSpki(x.publicKey);
  } catch {
    return null;
  }
};

async function actuel(conf) {
  let x = null;
  if (conf.mode === "fichiers") {
    try {
      const b = lireRoot(CERT_FILE);
      x = b ? new X509Certificate(b) : null;
    } catch {
      x = null;
    }
  }
  x ??= await empreintePresentee(conf.domaine);
  // Mode local : validité de l'autorité racine de Caddy (10 ans), plutôt que celle du certificat de 12 heures.
  let autoriteLocale = null;
  if (conf.mode === "internal") {
    try {
      const b = lireCheminCaddy(UID_CADDY);
      autoriteLocale = b ? resumer(new X509Certificate(b)) : null;
    } catch {
      autoriteLocale = null;
    }
  }
  return {
    mode: conf.mode, domaine: conf.domaine, aliases: conf.aliases, certificat: x ? resumer(x) : null, empreinteSpki: x ? spkiDe(x) : null,
    autoriteLocale, releve: new Date().toISOString(),
  };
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
    ecrireEtat({ etat: "en_cours", type: demande.type, id: demande.id, raison: null, avertissements: [], certificat: null, actuel: lireEtat()?.actuel ?? null }, ids.gidVaeom);
    const brutCert = lireAttente(dfd, F_CERT, LIMITES.certificats, ids.uidVaeom);
    const brutCle = lireAttente(dfd, F_CLE, LIMITES.cle, ids.uidVaeom);
    // Fichiers attendus selon le type : jamais de clé venue de l'application en dehors du dépôt ADR-008.
    const besoin = attendus(demande);
    if (besoin.cert && !brutCert) throw new Refus("certificat absent de la zone d'attente");
    if (!besoin.cert && brutCert) throw new Refus("fichier de certificat inattendu pour cette demande");
    if (besoin.cle && !brutCle) throw new Refus("clé absente de la zone d'attente");
    if (!besoin.cle && brutCle) throw new Refus(demande.type === "installer_ad" ? "clé privée refusée : dans le parcours AD, la clé est celle créée par le serveur" : "clé inattendue pour cette demande");
    // Copie en zone privée AVANT toute analyse : plus aucune lecture dans la zone de vaeom ensuite.
    dossierRoot(TRAVAIL, 0o700);
    viderTravail();
    if (brutCert) ecrireAtomique(`${TRAVAIL}/${F_CERT}`, brutCert, 0o600, 0, 0);
    if (brutCle) ecrireAtomique(`${TRAVAIL}/${F_CLE}`, brutCle, 0o600, 0, 0);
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

/** Refus commun aux types qui changent la configuration TLS. */
function refusConfiguration(conf) {
  if (conf.mode === "inconnu") return "configuration TLS inattendue dans /etc/vaeom/caddy.env : relancer deploy/install.sh";
  return null;
}

async function installer(ids, conf, demande, certTexte, cleTexte, confirme = false) {
  const enPlace = await actuel(conf);
  const base0 = { id: demande.id, type: demande.type, actuel: enPlace, avertissements: [], certificat: null };
  const ko = refusConfiguration(conf);
  if (ko) return { ...base0, etat: "refuse", raison: ko };
  if (isIP(conf.domaine)) return { ...base0, etat: "refuse", raison: "adresse officielle en IP : un certificat fourni s'utilise avec un nom (relancer deploy/install.sh avec un nom de domaine)" };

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
    actuel: { mode: conf.mode, emetteur: conf.mode === "fichiers" ? (resumeFichier()?.emetteur ?? null) : null, chaine: conf.mode === "fichiers" ? chaineEnService() : [] },
    confirmations: { emetteur: demande.confirmeEmetteur, bascule: demande.confirmeBascule },
    racines,
  });
  const base = { ...base0, avertissements: a.avertissements, certificat: a.resume };
  if (!a.ok) return { ...base, etat: "refuse", raison: a.erreurs.join(" ; ") };
  if (a.resume.empreinte !== demande.empreinte) return { ...base, etat: "refuse", raison: "l'empreinte de la demande ne correspond pas au certificat déposé" };
  log("certificat valide", { empreinte: a.resume.empreinte, sujet: a.resume.sujet, emetteur: a.resume.emetteur, debut: a.resume.debut, fin: a.resume.fin, bascule: a.bascule, changementEmetteur: a.changementEmetteur, autoriteInconnue: a.autoriteInconnue });
  if (!confirme && exigeConfirmation(demande.type, a)) return mettreEnAttente(demande, base, enPlace, { mode: "fichiers", certificat: a.resume }, { fullchain: a.fullchain, cle: a.cle });
  return appliquer(ids, conf, demande, base, { fichiers: { fullchain: a.fullchain, cle: a.cle }, env: caddyEnvFichiers(conf.texte), tls: { tls: CERT_FILE, cle: KEY_FILE }, attendu: a.resume.empreinte });
}

/**
 * Installation du certificat rendu par l'AD CS (ADR-010 § 5) : la clé est celle de la demande en attente (demande-ad/),
 * jamais une clé venue de l'application ; la feuille doit porter exactement sa clé publique. Chaîne complétée par les
 * autorités enregistrées, reconstruite depuis le DER.
 */
async function installerAd(ids, conf, demande, certTexte, confirme = false) {
  const enPlace = await actuel(conf);
  const base0 = { id: demande.id, type: demande.type, actuel: enPlace, avertissements: [], certificat: null };
  const ko = refusConfiguration(conf);
  if (ko) return { ...base0, etat: "refuse", raison: ko };
  if (isIP(conf.domaine)) return { ...base0, etat: "refuse", raison: "adresse officielle en IP : la demande à l'AD exige un nom (relancer deploy/install.sh avec un nom de domaine)" };
  try {
    dossierDemandeAd();
  } catch (e) {
    return { ...base0, etat: "refuse", raison: e.message };
  }
  const info = lireInfoDemandeAd();
  const cleBrute = info ? lireRoot(DEMANDE_AD_CLE) : null;
  if (!info || !cleBrute) return { ...base0, etat: "refuse", raison: "aucune demande à l'AD en attente : la créer d'abord" };
  const cle = lireCleAttente(cleBrute);
  if (!cle) return { ...base0, etat: "refuse", raison: "clé de la demande en attente illisible : annuler la demande et en créer une nouvelle" };
  if (empreinteSpki(createPublicKey(cle)) !== info.empreinteSpki) return { ...base0, etat: "refuse", raison: "clé de la demande en attente incohérente : annuler la demande et en créer une nouvelle" };
  const a = analyserAd({
    certificat: certTexte,
    spkiAttente: info.empreinteSpki,
    spkiEnService: enPlace.empreinteSpki ?? null,
    autorites: autoritesEnregistrees().map((x) => x.toString()),
    domaine: conf.domaine,
    aliases: conf.aliases,
    actuel: { mode: conf.mode, emetteur: conf.mode === "fichiers" ? (resumeFichier()?.emetteur ?? null) : null, chaine: conf.mode === "fichiers" ? chaineEnService() : [] },
    confirmations: { emetteur: demande.confirmeEmetteur, bascule: demande.confirmeBascule },
  });
  const base = { ...base0, avertissements: a.avertissements, certificat: a.resume };
  if (!a.ok) return { ...base, etat: "refuse", raison: a.erreurs.join(" ; ") };
  if (a.resume.empreinte !== demande.empreinte) return { ...base, etat: "refuse", raison: "l'empreinte de la demande ne correspond pas au certificat déposé" };
  log("certificat de l'AD valide", { empreinte: a.resume.empreinte, sujet: a.resume.sujet, emetteur: a.resume.emetteur, fin: a.resume.fin, empreinteSpki: info.empreinteSpki, autoriteUtilisee: a.autoriteUtilisee });
  // Clé de la demande : reste dans demande-ad/ pendant l'attente (revérifiée à la confirmation). Chaîne seule mise de côté.
  if (!confirme && exigeConfirmation(demande.type, a)) return mettreEnAttente(demande, base, enPlace, { mode: "fichiers", certificat: a.resume }, { fullchain: a.fullchain, cle: null });
  return appliquer(ids, conf, demande, base, {
    fichiers: { fullchain: a.fullchain, cle: cle.export({ type: "pkcs8", format: "pem" }).toString() },
    env: caddyEnvFichiers(conf.texte), tls: { tls: CERT_FILE, cle: KEY_FILE }, attendu: a.resume.empreinte,
  });
}

/**
 * Passage au mode local (autorité interne de Caddy, ADR-010 / décision du 2026-11-30) : seules les lignes VAEOM_TLS
 * (« internal ») et VAEOM_TLS_KEY (vide) changent ; même sauvegarde, validation, contrôle et retour arrière que l'ADR-008.
 */
async function passerInterne(ids, conf, demande, confirme = false) {
  const enPlace = await actuel(conf);
  const base = { id: demande.id, type: demande.type, actuel: enPlace, avertissements: [], certificat: null };
  const ko = refusConfiguration(conf);
  if (ko) return { ...base, etat: "refuse", raison: ko };
  if (conf.mode === "internal") return { ...base, etat: "refuse", raison: "le certificat local (autorité interne de Caddy) est déjà utilisé" };
  if (demande.confirmeBascule !== true) return { ...base, etat: "refuse", raison: "passage au certificat local non confirmé" };
  if (!confirme) return mettreEnAttente(demande, base, enPlace, { mode: "internal", certificat: null }, null);
  log("passage au certificat local", { depuis: conf.mode });
  return appliquer(ids, conf, demande, base, { fichiers: null, env: caddyEnvInterne(conf.texte), tls: { tls: "internal", cle: "" }, attendu: deCaddyInterne });
}

/**
 * Sauvegarde, changement, validation, rechargement, contrôles et retour arrière automatique (ADR-008), communs à
 * l'installation d'un certificat (avec ou sans AD) et au passage au mode local (fichiers inchangés).
 */
async function appliquer(ids, conf, demande, base, cible) {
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
  const nouvelEnv = cible.env;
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
    // 2. Nouveaux fichiers (root:caddy 0640), fsync puis renommage atomique. Mode local : fichiers inchangés.
    if (cible.fichiers) {
      ecrireAtomique(CERT_FILE, cible.fichiers.fullchain, 0o640, 0, ids.gidCaddy);
      ecrireAtomique(KEY_FILE, cible.fichiers.cle, 0o640, 0, ids.gidCaddy);
    }
    // 3. Lignes VAEOM_TLS / VAEOM_TLS_KEY : valeurs FIXES, anciennes lignes gardées dans precedent/caddy.env.
    if (envChange) ecrireAtomique(CADDY_ENV, nouvelEnv, 0o640, 0, ids.gidCaddy);
    // 4. Validation de la configuration, puis rechargement.
    const v = await caddyValide(conf, cible.tls);
    if (!v.ok) return await retour(v.raison);
    const r = await recharger();
    if (!r.ok) return await retour("rechargement de Caddy en échec");
    // 5. Contrôles.
    const ko = await controler(conf.domaine, cible.attendu);
    if (ko) return await retour(ko);
  } catch (e) {
    return await retour(`erreur pendant l'installation : ${String(e?.message ?? e).slice(0, 200)}`);
  }
  // Ancienne clé gardée (rotation, root 0600) : remplacée ou retirée, elle reste récupérable par root seul (S-20).
  if (avaitFichiers) sauvegarderAncienne(ancienCert, ancienneCle, demande.id);
  // Sauvegarde effacée par main() APRÈS l'écriture de l'état final (une interruption avant reste ainsi réparable).
  const apres = await actuel(lireConf());
  return { ...base, etat: "installe", raison: null, certificat: base.certificat ?? apres.certificat, actuel: apres };
}

/** Création de la demande à l'AD (ADR-010 § 1 à 3) : nouvelle clé (node:crypto), demande PKCS#10 encodée en DER. */
function creerDemandeAd(ids, conf, demande, enPlace) {
  const base = { id: demande.id, type: demande.type, actuel: enPlace, avertissements: [], certificat: null };
  try {
    dossierDemandeAd();
    if (lireInfoDemandeAd() || fs.existsSync(DEMANDE_AD_CLE)) throw new Refus("une demande à l'AD est déjà en attente : l'annuler d'abord");
    // Noms revalidés ICI avec l'adresse officielle lue par root (jamais celle de la demande).
    const noms = validerNoms({ cn: demande.cn, san: demande.san.map((e) => e.valeur) }, conf.domaine);
    const { privateKey, publicKey } = genererCle(demande.algo);
    const csr = creerCsr({ privee: privateKey, publique: publicKey, ...noms });
    // Clé d'abord (0600, root), puis le résumé, puis la demande publiée : une création interrompue est effacée au passage suivant.
    ecrireAtomique(DEMANDE_AD_CLE, privateKey.export({ type: "pkcs8", format: "pem" }).toString(), 0o600, 0, 0);
    const creee = new Date();
    const info = { creee: creee.toISOString(), expire: new Date(creee.getTime() + DEMANDE_AD_JOURS * JOUR).toISOString(), cn: noms.cn, san: noms.san, algo: demande.algo, empreinteSpki: csr.empreinteSpki };
    ecrireAtomique(DEMANDE_AD_INFO, JSON.stringify(info), 0o600, 0, 0);
    ecrireAtomique(DEMANDE_AD_CSR, csr.pem, 0o640, 0, ids.gidVaeom);
    log("demande à l'AD créée", { cn: info.cn, san: info.san.map((e) => `${e.type}:${e.valeur}`), algo: info.algo, empreinteSpki: info.empreinteSpki, expire: info.expire });
    return { ...base, etat: "demande_creee", raison: null };
  } catch (e) {
    if (e instanceof Refus || e instanceof ErreurCert) return { ...base, etat: "refuse", raison: e.message };
    throw e;
  }
}

/** Annulation : seulement la demande visée (empreinte SPKI) ; clé écrasée puis effacée. */
function annulerDemandeAd(conf, demande, enPlace) {
  const base = { id: demande.id, type: demande.type, actuel: enPlace, avertissements: [], certificat: null };
  const info = lireInfoDemandeAd();
  if (!info) return { ...base, etat: "refuse", raison: "aucune demande à l'AD en attente" };
  if (info.empreinteSpki !== demande.empreinteSpki) return { ...base, etat: "refuse", raison: "la demande visée n'est plus celle en attente" };
  effacerDemandeAd("annulée");
  return { ...base, etat: "demande_annulee", raison: null };
}

/**
 * Autorités de l'entreprise (ADR-010 § 6) : ajout (un seul bloc CERTIFICATE, empreinte confirmée, CA:TRUE, keyCertSign,
 * algorithmes, non expirée, 5 au plus) ou retrait. Stockées dans autorites.pem (root:vaeom 0640), reconstruites depuis
 * le DER ; jamais dans le magasin de confiance du système.
 */
function gererAutorite(ids, demande, certTexte, enPlace) {
  const base = { id: demande.id, type: demande.type, actuel: enPlace, avertissements: [], certificat: null };
  const valides = autoritesEnregistrees();
  if (demande.action === "retirer") {
    const visee = valides.find((x) => x.fingerprint256 === demande.empreinte);
    if (!visee) return { ...base, etat: "refuse", raison: "autorité inconnue (déjà retirée ?)" };
    ecrireAtomique(AUTORITES, pemCertificats(valides.filter((x) => x !== visee)), 0o640, 0, ids.gidVaeom);
    log("autorité de l'entreprise retirée", { empreinte: visee.fingerprint256, sujet: resumer(visee).sujet });
    return { ...base, etat: "autorite_retiree", raison: null, certificat: resumer(visee) };
  }
  let x;
  try {
    const { blocs } = blocsPem(certTexte, "autorité");
    if (blocs.length !== 1 || blocs[0].type !== "CERTIFICATE" || blocs[0].entetes) throw new ErreurCert("un seul certificat d'autorité attendu");
    x = new X509Certificate(blocs[0].der);
  } catch (e) {
    return { ...base, etat: "refuse", raison: e instanceof ErreurCert ? e.message : "certificat d'autorité illisible" };
  }
  const resume = resumer(x);
  if (x.fingerprint256 !== demande.empreinte) return { ...base, certificat: resume, etat: "refuse", raison: "l'empreinte confirmée n'est pas celle du certificat déposé" };
  const raisons = verifierAutorite(x);
  if (raisons.length) return { ...base, certificat: resume, etat: "refuse", raison: `autorité refusée : ${raisons.join(" ; ")}` };
  if (valides.some((v) => v.fingerprint256 === x.fingerprint256)) return { ...base, certificat: resume, etat: "refuse", raison: "autorité déjà enregistrée" };
  if (valides.length >= AUTORITES_MAX) return { ...base, certificat: resume, etat: "refuse", raison: `${AUTORITES_MAX} autorités au plus : en retirer une d'abord` };
  ecrireAtomique(AUTORITES, pemCertificats([...valides, x]), 0o640, 0, ids.gidVaeom);
  log("autorité de l'entreprise ajoutée", { empreinte: x.fingerprint256, sujet: resume.sujet, fin: resume.fin });
  return { ...base, etat: "autorite_ajoutee", raison: null, certificat: resume };
}

/** Fichiers attendus dans la zone d'attente pour chaque type de demande (aucune clé hors du dépôt ADR-008). Exporté pour les tests. */
export function attendus(demande) {
  if (demande.type === "installer") return { cert: true, cle: true };
  if (demande.type === "installer_ad") return { cert: true, cle: false };
  if (demande.type === "autorite") return { cert: demande.action === "ajouter", cle: false };
  return { cert: false, cle: false };
}

/** Après le passage au mode local réussi : le certificat fourni (et sa clé) ne sert plus, il est effacé. */
function effacerFichiersFournis() {
  effacerSecret(KEY_FILE);
  fs.rmSync(CERT_FILE, { force: true });
  log("passage au certificat local : ancien certificat fourni et sa clé effacés de /etc/caddy/certs");
}

// --- Confirmation sur le serveur (S-20) --------------------------------------------------------------------------------
/** Alerte au journal : priorité « warning » (préfixe <4> lu par journald), visible avec journalctl -p warning. */
const alerte = (msg, donnees) => log(`<4>ALERTE : ${msg}`, donnees);

/** Opération en attente (fichier de root), ou null. Une opération illisible est effacée (jamais appliquée). */
function lireOperationEnAttente() {
  let b = null;
  try {
    b = lireRoot(OPERATION);
  } catch (e) {
    log(`opération en attente illisible : ${e.message}`);
  }
  return lireOperation(b);
}

/** Opération en attente effacée : clé mise de côté écrasée, puis tous les fichiers (noms fixes seulement). */
function viderConfirmation() {
  effacerSecret(`${CONFIRMATION}/${F_CLE}`);
  for (const nom of [F_CERT, "operation.json", "resume.txt", "id", F_ORDRE_CONFIRME, F_ORDRE_ANNULE, `${F_CLE}.nouveau`, `${F_CERT}.nouveau`, "operation.json.nouveau", "resume.txt.nouveau", "id.nouveau"]) {
    try {
      fs.rmSync(`${CONFIRMATION}/${nom}`, { force: true });
    } catch (e) {
      log(`effacement de confirmation/${nom} impossible : ${e.code ?? e.message}`);
    }
  }
}

/**
 * Validation réussie d'un changement d'émetteur ou d'un passage au certificat local : rien n'est appliqué. Les fichiers
 * validés et le résumé (avant / après) sont mis de côté chez root ; « sudo vaeom certificat-confirmer » les applique.
 */
function mettreEnAttente(demande, base, enPlace, vise, fichiers) {
  dossierRoot(CONFIRMATION, 0o700);
  const avant = lireOperationEnAttente();
  if (avant) log("opération en attente remplacée par une nouvelle demande", { id: avant.id });
  viderConfirmation();
  const op = operationConfirmation(demande, enPlace, vise);
  if (fichiers?.fullchain) ecrireAtomique(`${CONFIRMATION}/${F_CERT}`, fichiers.fullchain, 0o600, 0, 0);
  if (fichiers?.cle) ecrireAtomique(`${CONFIRMATION}/${F_CLE}`, fichiers.cle, 0o600, 0, 0);
  ecrireAtomique(`${CONFIRMATION}/resume.txt`, texteConfirmation(op), 0o600, 0, 0);
  ecrireAtomique(`${CONFIRMATION}/id`, `${op.id}\n`, 0o600, 0, 0);
  // Résumé EN DERNIER : sa présence dit que l'opération est complète.
  ecrireAtomique(OPERATION, JSON.stringify(op), 0o600, 0, 0);
  alerte("changement d'émetteur du certificat demandé depuis l'administration, en attente de « sudo vaeom certificat-confirmer »", {
    id: op.id, type: op.type, avant: { mode: op.avant.mode, emetteur: op.avant.emetteur, empreinte: op.avant.empreinte },
    apres: { mode: op.apres.mode, emetteur: op.apres.emetteur, empreinte: op.apres.empreinte, fin: op.apres.fin }, expire: op.expire,
  });
  return {
    ...base, etat: "attente_confirmation",
    raison: `changement d'émetteur : à confirmer sur le serveur par « sudo vaeom certificat-confirmer » avant le ${op.expire.slice(0, 16).replace("T", " ")} (UTC) ; rien ne change d'ici là`,
  };
}

/**
 * Au début de chaque passage : opération expirée (24 h) ou illisible effacée ; état « attente_confirmation » de cette
 * opération passé à « refuse » (l'application le recopie au journal d'audit).
 */
function entretenirConfirmation(gidVaeom) {
  try {
    if (!fs.lstatSync(CONFIRMATION).isDirectory()) return;
  } catch {
    return;
  }
  const op = lireOperationEnAttente();
  const etat = lireEtat();
  const enAttente = etat?.etat === "attente_confirmation";
  if (op && !demandeExpiree(op.expire)) return;
  if (op) alerte("changement de certificat non confirmé sur le serveur dans le délai : abandonné, rien n'a changé", { id: op.id });
  let present;
  try {
    present = fs.readdirSync(CONFIRMATION).length > 0;
  } catch {
    present = false;
  }
  if (op || present) viderConfirmation();
  if (enAttente && (!op || etat.id === op.id)) {
    ecrireEtat({ ...etat, etat: "refuse", raison: "changement non confirmé sur le serveur (sudo vaeom certificat-confirmer) dans les 24 heures : rien n'a changé" }, gidVaeom);
  }
}

/**
 * Ordre de root déposé par « sudo vaeom certificat-confirmer | certificat-annuler » : { id, resume } (resume : empreinte
 * du texte affiché, voir empreinteTexte), { id: "", resume: null } s'il est mal formé, null s'il n'y en a pas. Effacé à
 * la lecture.
 */
function lireOrdreRoot(nom) {
  const p = `${CONFIRMATION}/${nom}`;
  let b = null;
  try {
    b = lireRoot(p);
  } catch (e) {
    log(`ordre ${nom} illisible : ${e.message}`);
  }
  fs.rmSync(p, { force: true });
  return b === null ? null : (lireOrdre(b) ?? { id: "", resume: null });
}

/**
 * Ordres de root (confirmation, annulation). Renvoie l'état final à écrire, ou null si aucun ordre n'était déposé.
 * La configuration en place doit être celle affichée à la confirmation (référence) ; sinon refus, rien ne change.
 */
async function executerOrdres(ids) {
  try {
    if (!fs.lstatSync(CONFIRMATION).isDirectory()) return null;
  } catch {
    return null;
  }
  const annule = lireOrdreRoot(F_ORDRE_ANNULE);
  const confirme = lireOrdreRoot(F_ORDRE_CONFIRME);
  if (annule === null && confirme === null) return null;
  const op = lireOperationEnAttente();
  const conf = lireConf();
  const enPlace = await actuel(conf);
  const base = { id: op?.id ?? null, type: op?.type ?? "installer", actuel: enPlace, avertissements: [], certificat: null };
  if (!op) {
    log("ordre de confirmation reçu, mais aucune opération en attente");
    return null;
  }
  if (annule !== null) {
    if (annule.id !== op.id) {
      log("ordre d'annulation d'une autre opération : ignoré", { id: op.id });
      return null;
    }
    viderConfirmation();
    alerte("changement de certificat annulé sur le serveur (sudo vaeom certificat-annuler)", { id: op.id });
    return { ...base, etat: "refuse", raison: "changement annulé sur le serveur (sudo vaeom certificat-annuler) : rien n'a changé" };
  }
  if (confirme.id !== op.id) {
    log("ordre de confirmation d'une autre opération : ignoré", { id: op.id });
    return null;
  }
  // Le texte lu par l'administrateur doit être exactement celui de l'opération en attente : une demande déposée sous le
  // même identifiant pendant la lecture (compte vaeom) a remplacé l'opération, et n'est donc pas confirmée (S-20).
  if (confirme.resume === null || confirme.resume !== empreinteTexte(texteConfirmation(op))) {
    viderConfirmation();
    alerte("confirmation refusée : l'opération en attente n'est plus celle affichée à l'administrateur", { id: op.id });
    return { ...base, etat: "refuse", raison: "l'opération en attente a changé pendant la confirmation : rien n'a changé, déposez une nouvelle demande" };
  }
  if (demandeExpiree(op.expire)) {
    viderConfirmation();
    return { ...base, etat: "refuse", raison: "confirmation trop tardive (24 heures) : rien n'a changé" };
  }
  if (referenceEnPlace(enPlace) !== op.reference) {
    viderConfirmation();
    alerte("confirmation refusée : la configuration en place a changé depuis la demande", { id: op.id, attendu: op.reference, enPlace: referenceEnPlace(enPlace) });
    return { ...base, etat: "refuse", raison: "la configuration en place a changé depuis la demande : rien n'a changé, déposez une nouvelle demande" };
  }
  alerte("changement d'émetteur du certificat CONFIRMÉ sur le serveur : installation", {
    id: op.id, type: op.type, avant: { mode: op.avant.mode, emetteur: op.avant.emetteur }, apres: { mode: op.apres.mode, emetteur: op.apres.emetteur, empreinte: op.apres.empreinte },
  });
  const demande = { type: op.type, id: op.id, empreinte: op.apres.empreinte ?? "", confirmeEmetteur: true, confirmeBascule: true };
  const certTexte = (lireRoot(`${CONFIRMATION}/${F_CERT}`) ?? Buffer.alloc(0)).toString("utf8");
  const cleTexte = (lireRoot(`${CONFIRMATION}/${F_CLE}`) ?? Buffer.alloc(0)).toString("utf8");
  // État « en_cours » de CETTE opération avant tout changement (reprise après interruption, comme une demande).
  ecrireEtat({ etat: "en_cours", type: op.type, id: op.id, raison: null, avertissements: [], certificat: null, actuel: enPlace }, ids.gidVaeom);
  let etat;
  try {
    if (op.type === "installer") etat = await installer(ids, conf, demande, certTexte, cleTexte, true);
    else if (op.type === "installer_ad") etat = await installerAd(ids, conf, demande, certTexte, true);
    else etat = await passerInterne(ids, conf, demande, true);
  } finally {
    viderConfirmation();
  }
  return etat;
}

/** Ancienne clé (et son certificat) sauvegardée dans sauvegardes/<instant>/ (root 0700, fichiers 0600) ; rotation. */
function sauvegarderAncienne(cert, cle, id) {
  try {
    dossierRoot(SAUVEGARDES, 0o700);
    let nom = nomSauvegarde();
    for (let i = 1; fs.existsSync(`${SAUVEGARDES}/${nom}`) && i < 100; i++) nom = `${nomSauvegarde()}-${i}`;
    const d = `${SAUVEGARDES}/${nom}`;
    fs.mkdirSync(d, { mode: 0o700 });
    ecrireAtomique(`${d}/${F_CERT}`, cert, 0o600, 0, 0);
    ecrireAtomique(`${d}/${F_CLE}`, cle, 0o600, 0, 0);
    log("ancienne clé sauvegardée (lisible par root seulement)", { dossier: d, demande: id });
    for (const vieux of sauvegardesAEffacer(fs.readdirSync(SAUVEGARDES))) {
      const v = `${SAUVEGARDES}/${vieux}`;
      if (!fs.lstatSync(v).isDirectory()) continue;
      effacerSecret(`${v}/${F_CLE}`);
      fs.rmSync(`${v}/${F_CERT}`, { force: true });
      for (const reste of restesAtomiques(fs.readdirSync(v))) effacerSecret(`${v}/${reste}`);
      fs.rmdirSync(v);
    }
  } catch (e) {
    // Jamais bloquant : la nouvelle configuration est déjà en service et contrôlée.
    alerte(`sauvegarde de l'ancienne clé impossible : ${String(e?.message ?? e).slice(0, 200)}`);
  }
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
  const base = { id: plan.id, type: typeof precedent.type === "string" ? precedent.type : "installer", avertissements: [], certificat: precedent.certificat ?? null };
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

/** État final écrit, journalisé, puis nettoyage (sauvegarde, demande à l'AD installée, fichiers du mode « fichiers »). */
async function terminer(ids, etat, expiration) {
  if (!etat.actuel) etat.actuel = await actuel(lireConf());
  ecrireEtat({ ...etat, ...expiration }, ids.gidVaeom);
  log(`résultat : ${etat.etat}`, { type: etat.type ?? null, id: etat.id ?? null, raison: etat.raison ?? null, empreinte: etat.certificat?.empreinte ?? null, fin: etat.certificat?.fin ?? null });
  // État final écrit : la sauvegarde (ancienne clé comprise) n'a plus d'usage, sauf après un échec critique.
  if (etat.etat === "echec_critique") process.exitCode = 2;
  else viderPrecedent();
  if (etat.etat === "installe" && etat.type === "installer_ad") {
    // Dernier contrôle passé, sauvegarde effacée : la clé en attente (désormais en service) est effacée de demande-ad/.
    entretenirDemandeAd();
    ecrireEtat({ ...etat, ...expiration }, ids.gidVaeom);
  }
  if (etat.etat === "installe" && etat.type === "interne") effacerFichiersFournis();
}

async function main() {
  if (process.getuid?.() !== 0) throw new Error("à lancer par vaeom-certs.service (root)");
  process.umask(0o077);
  const ids = {
    uidVaeom: idDe("/etc/passwd", "vaeom", 2),
    gidVaeom: idDe("/etc/group", "vaeom", 2),
    gidCaddy: idDe("/etc/group", "caddy", 2),
  };
  try {
    UID_CADDY = idDe("/etc/passwd", "caddy", 2);
  } catch {
    UID_CADDY = null;
  }
  dossierRoot(ETAT_DIR, 0o750);
  fs.chownSync(ETAT_DIR, 0, ids.gidVaeom);
  // Pas de verrou fichier : systemd ne lance jamais deux fois à la fois ce service oneshot. Ancien verrou retiré.
  fs.rmSync(ANCIEN_VERROU, { force: true });
  try {
    // 1. Reprise d'un traitement interrompu (arrêt de la machine, délai dépassé) : lancé aussi au démarrage (WantedBy).
    const precedent = lireEtat();
    if (precedent?.etat === "en_cours") await reprendre(ids, precedent);
    else if (precedent?.etat !== "echec_critique") viderPrecedent(); // sauvegarde laissée par une version antérieure
    // 2. Demande à l'AD : restes, expiration (30 jours), effacement d'une demande déjà installée (APRÈS la reprise,
    // qui a pu remettre l'ancienne clé en service).
    const expiree = entretenirDemandeAd();
    const confDebut = confOuNull();
    if (fichiersFournisAEffacer(confDebut?.mode, fs.existsSync(CERT_FILE), fs.existsSync(KEY_FILE))) effacerFichiersFournis();
    const expiration = expiree ? { demandeAdExpiree: expiree } : {};
    // 3. Opération en attente de confirmation : expiration (24 h), puis ordre de root (confirmation ou annulation).
    entretenirConfirmation(ids.gidVaeom);
    const ordre = await executerOrdres(ids);
    if (ordre) {
      await terminer(ids, ordre, expiration);
      return; // une demande déposée entre-temps relance le service (vaeom-certs.path)
    }
    // 4. Demande en attente, ou relevé du certificat en place.
    const t = await traiter(ids);
    if (t.rien) {
      const avant = lireEtat();
      ecrireEtat({ etat: avant?.etat ?? "aucune", type: avant?.type ?? "installer", id: avant?.id ?? null, raison: avant?.raison ?? null, avertissements: avant?.avertissements ?? [], certificat: avant?.certificat ?? null, actuel: await actuel(t.conf), ...expiration }, ids.gidVaeom);
      log("relevé du certificat en place effectué");
      return;
    }
    // Toute nouvelle demande (sauf autorités) remplace un changement en attente de confirmation.
    if (!t.refus && t.demande?.type !== "autorite" && lireOperationEnAttente()) {
      log("changement en attente de confirmation abandonné : nouvelle demande déposée depuis l'administration");
      viderConfirmation();
    }
    let etat;
    if (t.refus) {
      etat = { etat: "refuse", type: t.demande?.type ?? "installer", id: t.demande?.id ?? null, raison: t.refus, avertissements: [], certificat: null, actuel: t.conf ? await actuel(t.conf) : (lireEtat()?.actuel ?? null) };
    } else {
      const d = t.demande;
      if (d.type === "installer") etat = await installer(ids, t.conf, d, t.certTexte, t.cleTexte);
      else if (d.type === "installer_ad") etat = await installerAd(ids, t.conf, d, t.certTexte);
      else if (d.type === "interne") etat = await passerInterne(ids, t.conf, d);
      else if (d.type === "creer_demande_ad") etat = creerDemandeAd(ids, t.conf, d, await actuel(t.conf));
      else if (d.type === "annuler_demande_ad") etat = annulerDemandeAd(t.conf, d, await actuel(t.conf));
      else etat = gererAutorite(ids, d, t.certTexte, await actuel(t.conf));
      if (!etat.actuel) etat.actuel = await actuel(lireConf());
    }
    await terminer(ids, etat, expiration);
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
        if (precedent?.etat === "en_cours") ecrireEtat({ etat: "refuse", type: precedent.type ?? "installer", id: precedent.id ?? null, raison: "erreur interne du composant d'installation (journalctl -u vaeom-certs)", avertissements: [], certificat: null, actuel: precedent?.actuel ?? null }, ids.gidVaeom);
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
