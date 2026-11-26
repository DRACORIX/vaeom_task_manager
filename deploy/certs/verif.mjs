// Vaeom Task Manager : validation d'un certificat TLS déposé depuis l'administration (ADR-008, validations 2 à 9).
// Module SANS dépendance (node:crypto seulement), partagé par :
//   - le composant root vaeom-certs.mjs (installé par deploy/install.sh dans /usr/local/libexec/vaeom-certs/), qui fait foi ;
//   - l'application (compte vaeom), pour un aperçu immédiat dans l'interface, sans aucune autorité.
// Aucune entrée/sortie ici : uniquement des calculs sur des chaînes reçues, testables partout (vitest sous Windows compris).
// Aucun appel à un programme externe, aucune évaluation de contenu, aucun chemin venu de l'extérieur.
import { Buffer } from "node:buffer";
import { X509Certificate, createPrivateKey, createPublicKey } from "node:crypto";
import { isIP } from "node:net";

/** Plafonds (ADR-008, validation 2). */
export const LIMITES = Object.freeze({ certificats: 64 * 1024, nbCertificats: 10, cle: 16 * 1024, demande: 1024 });
/** Validité restante minimale (refus en deçà), seuil d'avertissement, avance d'horloge tolérée sur notBefore. */
export const VALIDITE_MIN_JOURS = 7;
export const AVERTIR_JOURS = 30;
export const AVANCE_MAX_MS = 5 * 60 * 1000;
export const OID_SERVER_AUTH = "1.3.6.1.5.5.7.3.1";
/** Chemins FIXES du mode « fichiers » (jamais une valeur venue d'une demande). */
export const CERT_FILE = "/etc/caddy/certs/fullchain.pem";
export const KEY_FILE = "/etc/caddy/certs/key.pem";

const JOUR = 86_400_000;
// Signatures refusées : SHA-1, MD5, MD4, MD2 (noms OpenSSL et OID, pour ne dépendre d'aucun libellé).
const SIG_FAIBLES_OID = new Set([
  "1.2.840.113549.1.1.2", // md2WithRSAEncryption
  "1.2.840.113549.1.1.3", // md4WithRSAEncryption
  "1.2.840.113549.1.1.4", // md5WithRSAEncryption
  "1.2.840.113549.1.1.5", // sha1WithRSAEncryption
  "1.3.14.3.2.29", // sha1WithRSA (ancien)
  "1.2.840.10045.4.1", // ecdsa-with-SHA1
  "1.2.840.10040.4.3", // dsa-with-sha1
]);
const SIG_FAIBLE_NOM = /(sha1|sha-1|md2|md4|md5)/i;
const COURBES_FEUILLE = new Set(["prime256v1", "secp384r1"]);
const COURBES_CHAINE = new Set(["prime256v1", "secp384r1", "secp521r1"]);
const TYPES_CLE = new Map([["PRIVATE KEY", "pkcs8"], ["RSA PRIVATE KEY", "pkcs1"], ["EC PRIVATE KEY", "sec1"]]);

export class ErreurCert extends Error {}

/**
 * Découpe un texte PEM en blocs (type, DER). Strict : marqueurs BEGIN/END appariés, base64 valide, en-têtes repérés
 * (« Proc-Type: 4,ENCRYPTED » d'une clé chiffrée à l'ancienne). Le texte hors des blocs (ex. « Bag Attributes ») est
 * ignoré et signalé : rien de ce texte n'est jamais réécrit, les fichiers installés sont reconstruits depuis le DER.
 * @param {string} texte
 * @param {string} nom  nom affiché dans les messages
 * @returns {{ blocs: { type: string, der: Buffer, entetes: boolean }[], horsBlocs: boolean }}
 */
export function blocsPem(texte, nom) {
  if (typeof texte !== "string") throw new ErreurCert(`${nom} : texte PEM attendu`);
  if (texte.includes("\0")) throw new ErreurCert(`${nom} : caractère nul refusé`);
  const blocs = [];
  let horsBlocs = false;
  let type = null;
  let b64 = "";
  let entetes = false;
  const lignes = texte.split(/\r?\n/);
  for (const brute of lignes) {
    const l = brute.trim();
    if (type === null) {
      if (l.startsWith("-----BEGIN ")) {
        const m = /^-----BEGIN ([A-Z0-9 ]{1,40})-----$/.exec(l);
        if (!m) throw new ErreurCert(`${nom} : ligne de début de bloc PEM invalide`);
        type = m[1];
        b64 = "";
        entetes = false;
      } else if (l.includes("-----")) {
        throw new ErreurCert(`${nom} : marqueur PEM inattendu hors d'un bloc`);
      } else if (l !== "") {
        horsBlocs = true;
      }
      continue;
    }
    if (l.startsWith("-----")) {
      if (l !== `-----END ${type}-----`) throw new ErreurCert(`${nom} : bloc « ${type} » mal fermé`);
      if (b64.length === 0 || b64.length % 4 !== 0) throw new ErreurCert(`${nom} : contenu base64 invalide dans le bloc « ${type} »`);
      const der = Buffer.from(b64, "base64");
      if (der.toString("base64") !== b64) throw new ErreurCert(`${nom} : contenu base64 invalide dans le bloc « ${type} »`);
      blocs.push({ type, der, entetes });
      type = null;
      continue;
    }
    if (/^[A-Za-z-]{1,40}:/.test(l)) {
      entetes = true;
      continue;
    }
    if (entetes && l === "") continue;
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(l)) throw new ErreurCert(`${nom} : caractère inattendu dans le bloc « ${type} »`);
    b64 += l;
  }
  if (type !== null) throw new ErreurCert(`${nom} : bloc « ${type} » non fermé`);
  return { blocs, horsBlocs };
}

const pem = (type, der) => `-----BEGIN ${type}-----\n${der.toString("base64").replace(/(.{64})/g, "$1\n").replace(/\n$/, "")}\n-----END ${type}-----\n`;

/** Liste des noms du SAN, pour l'affichage (bornée). */
function sanListe(x) {
  if (!x.subjectAltName) return [];
  return x.subjectAltName.split(", ").slice(0, 50).map((s) => s.slice(0, 255));
}

/**
 * Résumé public d'un certificat (aucun secret) : affiché par l'interface, écrit dans etat.json, recopié au journal.
 * @param {X509Certificate} x
 */
export function resumer(x) {
  return {
    sujet: x.subject.split("\n").join(", ").slice(0, 500),
    san: sanListe(x),
    emetteur: x.issuer.split("\n").join(", ").slice(0, 500),
    debut: x.validFromDate.toISOString(),
    fin: x.validToDate.toISOString(),
    empreinte: x.fingerprint256,
    serie: x.serialNumber.slice(0, 80),
  };
}

const spki = (k) => k.export({ type: "spki", format: "der" });

/** Algorithme d'une clé publique accepté ? `feuille` : règles de l'ADR (RSA ≥ 2048, P-256, P-384, Ed25519). */
function cleAcceptee(k, feuille) {
  const t = k.asymmetricKeyType;
  const d = k.asymmetricKeyDetails ?? {};
  if (t === "rsa") {
    const n = d.modulusLength ?? 0;
    if (n < 2048) return `RSA ${n} bits : 2048 bits au minimum`;
    if (n > 16384) return `RSA ${n} bits : taille inhabituelle refusée`;
    return null;
  }
  if (t === "ec") return (feuille ? COURBES_FEUILLE : COURBES_CHAINE).has(d.namedCurve ?? "") ? null : `courbe ${d.namedCurve ?? "inconnue"} refusée (P-256 ou P-384)`;
  if (t === "ed25519") return null;
  return `algorithme de clé ${t ?? "inconnu"} refusé (RSA, ECDSA P-256 / P-384 ou Ed25519)`;
}

const sigFaible = (x) => SIG_FAIBLES_OID.has(x.signatureAlgorithmOid ?? "") || SIG_FAIBLE_NOM.test(x.signatureAlgorithm ?? "");
const autoSigne = (x) => x.checkIssued(x) && x.verify(x.publicKey);
const signePar = (enfant, parent) => enfant.checkIssued(parent) && enfant.verify(parent.publicKey);

/**
 * Mode TLS de l'instance, d'après les valeurs de /etc/vaeom/caddy.env.
 * @returns {"fichiers"|"internal"|"letsencrypt"|"inconnu"}
 */
export function modeTls(tls) {
  if (tls === CERT_FILE || tls === `${CERT_FILE} ${KEY_FILE}`) return "fichiers";
  if (tls === "internal") return "internal";
  if (/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(tls ?? "")) return "letsencrypt";
  return "inconnu";
}

/**
 * Analyse complète (validations 2 à 9 de l'ADR-008). Ne lève jamais : toutes les raisons de refus sont dans `erreurs`.
 * @param {object} p
 * @param {string} p.certificat  certificat seul, ou chaîne complète (PEM)
 * @param {string} [p.chaine]    chaîne intermédiaire séparée (PEM), facultative
 * @param {string} p.cle         clé privée non chiffrée (PEM)
 * @param {string} p.domaine     VAEOM_DOMAIN (lu par root dans /etc/vaeom/caddy.env, jamais dans la demande)
 * @param {string[]} [p.aliases] VAEOM_ALIASES : avertissement pour chaque adresse non couverte
 * @param {Date} [p.maintenant]
 * @param {{ mode: string, emetteur: string | null } | null} [p.actuel] configuration en place
 * @param {{ emetteur?: boolean, bascule?: boolean }} [p.confirmations]
 * @param {string[]} [p.racines]  autorités de confiance (PEM) : absence de lien = avertissement seulement
 */
export function analyser(p) {
  const erreurs = [];
  const avertissements = [];
  const res = { ok: false, erreurs, avertissements, resume: null, chaine: [], fullchain: null, cle: null, changementEmetteur: false, bascule: false };
  const maintenant = p.maintenant ?? new Date();
  const certTexte = typeof p.certificat === "string" ? p.certificat : "";
  const chaineTexte = typeof p.chaine === "string" ? p.chaine : "";
  const cleTexte = typeof p.cle === "string" ? p.cle : "";

  // 2. Tailles (avant toute analyse).
  if (Buffer.byteLength(certTexte) + Buffer.byteLength(chaineTexte) > LIMITES.certificats) erreurs.push(`certificat et chaîne : ${LIMITES.certificats / 1024} Kio au plus`);
  if (Buffer.byteLength(cleTexte) > LIMITES.cle) erreurs.push(`clé privée : ${LIMITES.cle / 1024} Kio au plus`);
  if (!certTexte.trim()) erreurs.push("certificat absent");
  if (!cleTexte.trim()) erreurs.push("clé privée absente");
  if (erreurs.length) return res;

  // 3. Format : PEM strict, blocs CERTIFICATE seulement côté certificat, une seule clé non chiffrée côté clé.
  const certs = [];
  let cle;
  try {
    for (const [texte, nom] of [[certTexte, "certificat"], [chaineTexte, "chaîne"]]) {
      if (!texte.trim()) continue;
      const { blocs, horsBlocs } = blocsPem(texte, nom);
      if (horsBlocs) avertissements.push(`${nom} : texte hors des blocs PEM ignoré`);
      for (const b of blocs) {
        if (TYPES_CLE.has(b.type) || b.type === "ENCRYPTED PRIVATE KEY") throw new ErreurCert(`${nom} : contient une clé privée (à déposer séparément)`);
        if (b.type !== "CERTIFICATE") throw new ErreurCert(`${nom} : bloc « ${b.type} » refusé (seuls les blocs CERTIFICATE sont acceptés)`);
        if (b.entetes) throw new ErreurCert(`${nom} : en-têtes inattendus dans un bloc CERTIFICATE`);
        certs.push(b.der);
      }
    }
    if (certs.length === 0) throw new ErreurCert("certificat : aucun bloc CERTIFICATE");
    if (certs.length > LIMITES.nbCertificats) throw new ErreurCert(`chaîne : ${LIMITES.nbCertificats} certificats au plus`);

    const { blocs: kb, horsBlocs } = blocsPem(cleTexte, "clé privée");
    if (horsBlocs) avertissements.push("clé privée : texte hors des blocs PEM ignoré");
    // « EC PARAMETERS » (produit par « openssl ecparam -genkey ») accompagne une clé EC : toléré et jamais réécrit.
    const utiles = kb.filter((b) => b.type !== "EC PARAMETERS");
    if (utiles.some((b) => b.type === "ENCRYPTED PRIVATE KEY")) throw new ErreurCert("clé privée chiffrée refusée : Caddy ne peut pas la lire (la déchiffrer d'abord : openssl pkey -in cle.pem -out cle-claire.pem)");
    if (utiles.length !== 1) throw new ErreurCert(`clé privée : un seul bloc de clé attendu (${utiles.length} trouvés)`);
    const kblk = utiles[0];
    const format = TYPES_CLE.get(kblk.type);
    if (!format) throw new ErreurCert(`clé privée : bloc « ${kblk.type} » refusé`);
    if (kblk.entetes) throw new ErreurCert("clé privée chiffrée refusée : Caddy ne peut pas la lire (la déchiffrer d'abord : openssl pkey -in cle.pem -out cle-claire.pem)");
    try {
      cle = createPrivateKey({ key: kblk.der, format: "der", type: format });
    } catch {
      throw new ErreurCert("clé privée illisible");
    }
  } catch (e) {
    erreurs.push(e instanceof ErreurCert ? e.message : "fichiers PEM illisibles");
    return res;
  }

  const x509 = [];
  for (const der of certs) {
    try {
      x509.push(new X509Certificate(der));
    } catch {
      erreurs.push("certificat illisible (X.509 attendu)");
      return res;
    }
  }

  // 5. Correspondance : la feuille est le certificat dont la clé publique est celle de la clé privée.
  const pub = spki(createPublicKey(cle));
  const feuilleIdx = x509.findIndex((x) => spki(x.publicKey).equals(pub));
  if (feuilleIdx < 0) {
    erreurs.push("la clé privée ne correspond à aucun certificat déposé");
    return res;
  }
  const feuille = x509[feuilleIdx];
  res.resume = resumer(feuille);

  // 6. Chaîne : feuille en premier, chaque certificat signé par le suivant ; remise dans l'ordre si besoin.
  const restants = x509.filter((_, i) => i !== feuilleIdx);
  const ordre = [feuille];
  for (;;) {
    const cur = ordre[ordre.length - 1];
    if (autoSigne(cur)) break;
    const i = restants.findIndex((c) => signePar(cur, c));
    if (i < 0) break;
    ordre.push(restants.splice(i, 1)[0]);
  }
  if (restants.length) erreurs.push(`chaîne : ${restants.length} certificat(s) sans lien avec le certificat du serveur (doublon ou autre chaîne)`);
  if (ordre.some((x, i) => x !== x509[i])) avertissements.push("chaîne remise dans l'ordre (certificat du serveur d'abord, puis chaque autorité)");
  res.chaine = ordre.map(resumer);

  // 4. Algorithmes : clé de la feuille, clés et signatures de la chaîne (la signature d'une racine auto-signée ne compte pas).
  const kf = cleAcceptee(cle, true);
  if (kf) erreurs.push(`clé du certificat : ${kf}`);
  ordre.forEach((x, i) => {
    if (i > 0) {
      const k = cleAcceptee(x.publicKey, false);
      if (k) erreurs.push(`autorité « ${resumer(x).sujet} » : ${k}`);
    }
    if (!(i > 0 && autoSigne(x)) && sigFaible(x)) erreurs.push(`${i === 0 ? "certificat" : `autorité « ${resumer(x).sujet} »`} : signature ${x.signatureAlgorithm ?? "faible"} refusée (SHA-1 et MD5 interdits)`);
  });

  // Confiance du magasin système : avertissement seulement (autorités d'entreprise courantes).
  if (Array.isArray(p.racines)) {
    const dernier = ordre[ordre.length - 1];
    let connue = false;
    for (const r of p.racines) {
      try {
        const rx = new X509Certificate(r);
        if (rx.fingerprint256 === dernier.fingerprint256 || signePar(dernier, rx)) {
          connue = true;
          break;
        }
      } catch {
        // Autorité du magasin illisible : ignorée.
      }
    }
    if (!connue) avertissements.push("autorité inconnue du magasin système du serveur : normal pour une autorité d'entreprise, à condition que les postes la reconnaissent");
  }

  // 7. Dates.
  const t = maintenant.getTime();
  if (feuille.validFromDate.getTime() > t + AVANCE_MAX_MS) erreurs.push(`certificat pas encore valide (à partir du ${feuille.validFromDate.toISOString()})`);
  const reste = feuille.validToDate.getTime() - t;
  if (reste <= 0) erreurs.push(`certificat expiré (le ${feuille.validToDate.toISOString()})`);
  else if (reste <= VALIDITE_MIN_JOURS * JOUR) erreurs.push(`certificat quasi expiré : moins de ${VALIDITE_MIN_JOURS} jours de validité restante`);
  else if (reste <= AVERTIR_JOURS * JOUR) avertissements.push(`le certificat expire dans ${Math.floor(reste / JOUR)} jours : prévoir son renouvellement`);
  ordre.slice(1).forEach((x) => {
    if (x.validToDate.getTime() <= t) erreurs.push(`autorité « ${resumer(x).sujet} » expirée`);
  });

  // 8. Noms : le SAN doit couvrir l'adresse officielle (le nom commun n'est pas pris en compte, comme les navigateurs).
  const domaine = String(p.domaine ?? "").toLowerCase();
  if (!feuille.subjectAltName) {
    erreurs.push("aucun nom alternatif (SAN) : les navigateurs refusent un certificat sans SAN");
  } else if (!domaine) {
    erreurs.push("adresse officielle inconnue");
  } else {
    const couvre = (n) => (isIP(n) ? feuille.checkIP(n) !== undefined : feuille.checkHost(n, { subject: "never", wildcards: true, partialWildcards: false }) !== undefined);
    if (!couvre(domaine)) erreurs.push(`le certificat ne couvre pas l'adresse officielle ${domaine}`);
    for (const a of p.aliases ?? []) {
      if (a && !couvre(a)) avertissements.push(`le certificat ne couvre pas l'autre adresse « ${a} » : le navigateur avertira avant la redirection`);
    }
  }

  // 9. Usage : pas une autorité ; si l'usage étendu est présent, il contient serverAuth.
  if (feuille.ca) erreurs.push("certificat d'autorité (CA:TRUE) : un certificat de serveur est attendu");
  const eku = feuille.keyUsage;
  if (Array.isArray(eku) && !eku.includes(OID_SERVER_AUTH)) erreurs.push("usage étendu sans « serverAuth » : certificat non prévu pour un serveur web");

  // Changements à confirmer (décisions de l'ADR-008) : autre émetteur, passage au mode « fichiers ».
  const actuel = p.actuel ?? null;
  const conf = p.confirmations ?? {};
  if (actuel) {
    res.bascule = actuel.mode !== "fichiers";
    res.changementEmetteur = actuel.mode === "fichiers" && !!actuel.emetteur && actuel.emetteur !== res.resume.emetteur;
    if (res.changementEmetteur) {
      if (conf.emetteur !== true) erreurs.push("émetteur différent du certificat actuel : confirmation requise");
      else avertissements.push(`émetteur différent du certificat actuel (${actuel.emetteur}) : confirmé`);
    }
    if (res.bascule) {
      if (conf.bascule !== true) erreurs.push(`passage du mode « ${actuel.mode} » au certificat fourni : confirmation requise`);
      else avertissements.push(`passage du mode « ${actuel.mode} » au certificat fourni : confirmé`);
    }
  }

  if (erreurs.length === 0) {
    res.ok = true;
    // Fichiers reconstruits depuis le DER : rien du texte déposé (hors blocs, en-têtes) n'atteint Caddy.
    res.fullchain = ordre.map((x) => pem("CERTIFICATE", x.raw)).join("");
    res.cle = cle.export({ type: "pkcs8", format: "pem" }).toString();
  }
  return res;
}

/**
 * Demande déposée par l'application : {"id","at","empreinte","confirmeEmetteur","confirmeBascule"}, rien d'autre
 * (aucun chemin, aucune commande, aucun nom de domaine). Lève ErreurCert si la forme n'est pas exactement celle-là.
 * @param {Buffer|string} brut
 */
export function lireDemande(brut) {
  const texte = Buffer.isBuffer(brut) ? brut.toString("utf8") : String(brut);
  if (Buffer.byteLength(texte) > LIMITES.demande) throw new ErreurCert("demande trop longue");
  let d;
  try {
    d = JSON.parse(texte);
  } catch {
    throw new ErreurCert("demande illisible (JSON attendu)");
  }
  if (!d || typeof d !== "object" || Array.isArray(d)) throw new ErreurCert("demande : objet JSON attendu");
  const cles = Object.keys(d).sort().join(",");
  if (cles !== "at,confirmeBascule,confirmeEmetteur,empreinte,id") throw new ErreurCert("demande : champs inattendus");
  if (typeof d.id !== "string" || !/^[A-Za-z0-9_-]{16,64}$/.test(d.id)) throw new ErreurCert("demande : identifiant invalide");
  if (typeof d.at !== "string" || d.at.length > 40 || Number.isNaN(Date.parse(d.at))) throw new ErreurCert("demande : instant invalide");
  if (typeof d.empreinte !== "string" || !/^[0-9A-F:]{95}$/.test(d.empreinte) || !d.empreinte.split(":").every((o) => o.length === 2)) throw new ErreurCert("demande : empreinte invalide");
  if (typeof d.confirmeEmetteur !== "boolean" || typeof d.confirmeBascule !== "boolean") throw new ErreurCert("demande : confirmations invalides");
  return { id: d.id, at: d.at, empreinte: d.empreinte, confirmeEmetteur: d.confirmeEmetteur, confirmeBascule: d.confirmeBascule };
}

/**
 * Lecture de /etc/vaeom/caddy.env (fichier de root) : valeurs des lignes CLE=valeur, guillemets doubles retirés,
 * comme env_get de install.sh. Jamais exécuté.
 * @param {string} texte
 */
export function lireCaddyEnv(texte) {
  const v = {};
  for (const l of texte.split("\n")) {
    const m = /^(VAEOM_[A-Z_]+)=(.*)$/.exec(l.replace(/\r$/, ""));
    if (m) v[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
  }
  const domaine = (v.VAEOM_DOMAIN ?? "").toLowerCase();
  if (!/^[a-z0-9.-]{1,253}$/.test(domaine) || /^[.-]|[.-]$/.test(domaine)) throw new ErreurCert("VAEOM_DOMAIN absent ou invalide dans caddy.env");
  const aliases = (v.VAEOM_ALIASES ?? "").split(" ").filter(Boolean);
  if (aliases.some((a) => !/^[a-z0-9.-]+$/.test(a))) throw new ErreurCert("VAEOM_ALIASES invalide dans caddy.env");
  return { domaine, aliases, tls: v.VAEOM_TLS ?? "", tlsKey: v.VAEOM_TLS_KEY ?? "", mode: modeTls(v.VAEOM_TLS ?? "") };
}

/**
 * Nouveau contenu de caddy.env en mode « fichiers » : seules les lignes VAEOM_TLS et VAEOM_TLS_KEY changent, avec les
 * valeurs FIXES (jamais une valeur venue de la demande) ; ajoutées en fin de fichier si absentes.
 * @param {string} texte
 */
export function caddyEnvFichiers(texte) {
  const lignes = texte.replace(/\n$/, "").split("\n");
  let tls = false;
  let key = false;
  const out = lignes.map((l) => {
    if (l.startsWith("VAEOM_TLS=")) {
      tls = true;
      return `VAEOM_TLS="${CERT_FILE}"`;
    }
    if (l.startsWith("VAEOM_TLS_KEY=")) {
      key = true;
      return `VAEOM_TLS_KEY="${KEY_FILE}"`;
    }
    return l;
  });
  if (!tls) out.push(`VAEOM_TLS="${CERT_FILE}"`);
  if (!key) out.push(`VAEOM_TLS_KEY="${KEY_FILE}"`);
  return `${out.join("\n")}\n`;
}

/**
 * Délai au-delà duquel un traitement « en_cours » (ou une demande jamais prise en charge) est tenu pour interrompu.
 * Le pire cas d'un traitement est de 5 minutes (TimeoutStartSec=300 de vaeom-certs.service).
 */
export const PERIME_MS = 10 * 60 * 1000;

/**
 * Instant périmé : plus de PERIME_MS dans le passé, ou illisible (jamais tenu pour récent). Un instant dans le futur
 * (horloge recalée) n'est pas périmé.
 * @param {string|null|undefined} instant
 * @param {number} [maintenant]
 */
export function perime(instant, maintenant = Date.now()) {
  const t = typeof instant === "string" ? Date.parse(instant) : Number.NaN;
  return Number.isNaN(t) || maintenant - t > PERIME_MS;
}

/**
 * Manifeste de la sauvegarde (precedent/manifeste.json), écrit par le composant root APRÈS la copie de la configuration
 * en place et AVANT tout changement : {"id","avaitFichiers","envChange"}. null s'il est illisible ou d'une autre demande.
 * @param {Buffer|string|null} brut
 * @param {string|null} id
 */
export function lireManifeste(brut, id) {
  if (!brut || !id) return null;
  try {
    const m = JSON.parse(Buffer.isBuffer(brut) ? brut.toString("utf8") : String(brut));
    if (!m || typeof m !== "object" || Object.keys(m).sort().join(",") !== "avaitFichiers,envChange,id") return null;
    if (m.id !== id || typeof m.avaitFichiers !== "boolean" || typeof m.envChange !== "boolean") return null;
    return { avaitFichiers: m.avaitFichiers, envChange: m.envChange };
  } catch {
    return null;
  }
}

/**
 * Reprise au lancement du composant root (systemd sérialise ses lancements : un « en_cours » trouvé au lancement vient
 * toujours d'un traitement interrompu : arrêt de la machine, délai dépassé, processus tué).
 * - null : rien à reprendre ;
 * - restaurer = null : interrompu avant tout changement (pas de manifeste de cette demande) ; rien à restaurer ;
 * - restaurer = manifeste : interrompu pendant l'installation ; precedent/ est restauré, Caddy rechargé.
 * @param {{ etat?: unknown, id?: unknown } | null} etat
 * @param {Buffer|string|null} manifeste
 */
export function planReprise(etat, manifeste) {
  if (!etat || etat.etat !== "en_cours") return null;
  const id = typeof etat.id === "string" ? etat.id : null;
  const restaurer = lireManifeste(manifeste, id);
  return {
    id,
    restaurer,
    raison: restaurer
      ? "interruption pendant l'installation : configuration précédente restaurée"
      : "interruption avant l'installation : configuration en place inchangée",
  };
}
