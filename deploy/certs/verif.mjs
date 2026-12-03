// Vaeom Task Manager : validation d'un certificat TLS déposé depuis l'administration (ADR-008, validations 2 à 9), et
// demande de certificat à l'autorité de l'AD (ADR-010 : noms, encodeur DER de la demande PKCS#10, appariement).
// Module SANS dépendance (node:crypto seulement), partagé par :
//   - le composant root vaeom-certs.mjs (installé par deploy/install.sh dans /usr/local/libexec/vaeom-certs/), qui fait foi ;
//   - l'application (compte vaeom), pour un aperçu immédiat dans l'interface, sans aucune autorité.
// Aucune entrée/sortie ici : uniquement des calculs sur des chaînes reçues, testables partout (vitest sous Windows compris).
// Aucun appel à un programme externe, aucune évaluation de contenu, aucun chemin venu de l'extérieur.
import { Buffer } from "node:buffer";
import { X509Certificate, createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import { isIP } from "node:net";
import { URL, domainToASCII } from "node:url";

/**
 * Plafonds (ADR-008, validation 2). Demande : 8 Kio depuis l'ADR-010 (une demande à l'AD porte jusqu'à 20 noms).
 */
export const LIMITES = Object.freeze({ certificats: 64 * 1024, nbCertificats: 10, cle: 16 * 1024, demande: 8 * 1024 });
/**
 * Fonctions offertes par le composant root, publiées dans etat.json : 3 = demande à l'AD CS, mode local, autorités
 * (ADR-010) ; 4 = confirmation sur le serveur des changements d'émetteur (« sudo vaeom certificat-confirmer »).
 */
export const COMPOSANT_VERSION = 4;
/** Autorités de l'entreprise enregistrées : 5 au plus (ADR-010 § 6). */
export const AUTORITES_MAX = 5;
/** Durée de vie d'une demande à l'AD en attente (ADR-010 § 3). */
export const DEMANDE_AD_JOURS = 30;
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
 * @param {{ mode: string, emetteur: string | null, chaine?: X509Certificate[] } | null} [p.actuel] configuration en place
 *   (chaine : certificats du fichier EN SERVICE, lus par root ; voir autoriteInconnue)
 * @param {{ emetteur?: boolean, bascule?: boolean }} [p.confirmations]
 * @param {string[]} [p.racines]  autorités de confiance (PEM) : absence de lien = avertissement seulement
 */
export function analyser(p) {
  const erreurs = [];
  const avertissements = [];
  const res = { ok: false, erreurs, avertissements, resume: null, chaine: [], fullchain: null, cle: null, changementEmetteur: false, bascule: false, autoriteInconnue: false };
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

  const x509 = lireX509(certs, erreurs);
  if (!x509) return res;

  // 5. Correspondance : la feuille est le certificat dont la clé publique est celle de la clé privée.
  const pub = spki(createPublicKey(cle));
  const feuilleIdx = x509.findIndex((x) => spki(x.publicKey).equals(pub));
  if (feuilleIdx < 0) {
    erreurs.push("la clé privée ne correspond à aucun certificat déposé");
    return res;
  }
  const { ordre } = verifierFeuille(res, x509, feuilleIdx, p, { cleFeuille: cle });

  if (erreurs.length === 0) {
    res.ok = true;
    // Fichiers reconstruits depuis le DER : rien du texte déposé (hors blocs, en-têtes) n'atteint Caddy.
    res.fullchain = ordre.map((x) => pem("CERTIFICATE", x.raw)).join("");
    res.cle = cle.export({ type: "pkcs8", format: "pem" }).toString();
  }
  return res;
}

/** Certificats X.509 analysés par node:crypto (OpenSSL), un par un ; null (et erreur) si l'un est illisible. */
function lireX509(ders, erreurs) {
  const x509 = [];
  for (const der of ders) {
    try {
      x509.push(new X509Certificate(der));
    } catch {
      erreurs.push("certificat illisible (X.509 attendu)");
      return null;
    }
  }
  return x509;
}

/** Description courte d'une clé publique : « RSA 3072 bits », « ECDSA P-256 »… (affichage seulement). */
export function decrireCle(k) {
  const d = k.asymmetricKeyDetails ?? {};
  if (k.asymmetricKeyType === "rsa") return `RSA ${d.modulusLength ?? "?"} bits`;
  if (k.asymmetricKeyType === "ec") return { prime256v1: "ECDSA P-256", secp384r1: "ECDSA P-384", secp521r1: "ECDSA P-521" }[d.namedCurve ?? ""] ?? `ECDSA ${d.namedCurve ?? "?"}`;
  return String(k.asymmetricKeyType ?? "inconnu").toUpperCase();
}

/**
 * Validations 4 et 6 à 9, communes au dépôt avec clé (ADR-008) et au dépôt d'un certificat de l'AD (ADR-010).
 * `autorites` (parcours AD) : autorités de l'entreprise enregistrées, utilisées seulement pour compléter la chaîne.
 * @returns {{ ordre: X509Certificate[], autoriteUtilisee: boolean }}
 */
function verifierFeuille(res, x509, feuilleIdx, p, opts) {
  const { erreurs, avertissements } = res;
  const ad = !!opts.ad;
  const maintenant = p.maintenant ?? new Date();
  const feuille = x509[feuilleIdx];
  res.resume = resumer(feuille);

  // 6. Chaîne : feuille en premier, chaque certificat signé par le suivant ; remise dans l'ordre si besoin. Parcours AD :
  // une autorité enregistrée complète la chaîne quand le fichier déposé ne la contient pas.
  const restants = x509.filter((_, i) => i !== feuilleIdx);
  const magasin = [...(opts.autorites ?? [])];
  const ordre = [feuille];
  let autoriteUtilisee = false;
  for (;;) {
    const cur = ordre[ordre.length - 1];
    if (autoSigne(cur) || ordre.length > LIMITES.nbCertificats + AUTORITES_MAX) break;
    const i = restants.findIndex((c) => signePar(cur, c));
    if (i >= 0) {
      ordre.push(restants.splice(i, 1)[0]);
      continue;
    }
    const k = magasin.findIndex((c) => signePar(cur, c));
    if (k < 0) break;
    ordre.push(magasin.splice(k, 1)[0]);
    autoriteUtilisee = true;
  }
  if (restants.length) erreurs.push(`chaîne : ${restants.length} certificat(s) sans lien avec le certificat du serveur (doublon ou autre chaîne)`);
  if (ordre.filter((x) => x509.includes(x)).some((x, i) => x !== x509[i])) avertissements.push("chaîne remise dans l'ordre (certificat du serveur d'abord, puis chaque autorité)");
  res.chaine = ordre.map(resumer);
  const complete = autoSigne(ordre[ordre.length - 1]);
  if (ad) {
    res.chaineComplete = complete && ordre.length > 1;
    res.autoriteUtilisee = autoriteUtilisee;
    res.algoCle = decrireCle(feuille.publicKey);
    if (!res.chaineComplete) {
      const dernier = ordre[ordre.length - 1];
      const nom = (/(?:^|\n)CN=([^\n]{1,100})/.exec(dernier.issuer)?.[1] ?? "").replace(/[\p{Cc}\p{Cf}]/gu, "");
      erreurs.push(`chaîne incomplète : il manque l'autorité ${nom ? `« ${nom} » ` : ""}qui a signé ce certificat. Enregistrez-la une fois dans « Autorité de l'entreprise » (sur /certsrv : Download a CA certificate, certificate chain, or CRL, puis Base 64, puis Download CA certificate), ou déposez à la place la chaîne .p7b (sur la page du certificat délivré : Download certificate chain)`);
    }
  }

  // 4. Algorithmes : clé de la feuille, clés et signatures de la chaîne (la signature d'une racine auto-signée ne compte pas).
  const kf = cleAcceptee(opts.cleFeuille ?? feuille.publicKey, true);
  if (kf) erreurs.push(`clé du certificat : ${kf}`);
  ordre.forEach((x, i) => {
    if (i > 0) {
      const k = cleAcceptee(x.publicKey, false);
      if (k) erreurs.push(`autorité « ${resumer(x).sujet} » : ${k}`);
    }
    if (!(i > 0 && autoSigne(x)) && sigFaible(x)) erreurs.push(`${i === 0 ? "certificat" : `autorité « ${resumer(x).sujet} »`} : signature ${x.signatureAlgorithm ?? "faible"} refusée (SHA-1 et MD5 interdits)`);
  });

  // Confiance du magasin système : avertissement seulement (autorités d'entreprise courantes). Sans objet pour l'AD.
  if (!ad && Array.isArray(p.racines)) {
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

  // 9. Usage : pas une autorité ; si l'usage étendu est présent, il contient serverAuth. Parcours AD : message dédié au
  // modèle « Utilisateur » (pas de serverAuth, ou SAN avec une adresse e-mail ou un UPN).
  if (feuille.ca) erreurs.push("certificat d'autorité (CA:TRUE) : un certificat de serveur est attendu");
  const eku = feuille.keyUsage;
  const sansServerAuth = Array.isArray(eku) && !eku.includes(OID_SERVER_AUTH);
  if (ad && (sansServerAuth || /(^|, )(email|othername):/i.test(feuille.subjectAltName ?? ""))) {
    erreurs.push("certificat émis avec le mauvais modèle (« Utilisateur ») : redemandez avec le modèle « Serveur Web », et faites révoquer celui-ci par l'administrateur de l'AD");
  } else if (sansServerAuth) {
    erreurs.push("usage étendu sans « serverAuth » : certificat non prévu pour un serveur web");
  }

  // Changements à confirmer (décisions de l'ADR-008) : autre émetteur, passage au mode « fichiers ».
  const actuel = p.actuel ?? null;
  const conf = p.confirmations ?? {};
  if (actuel) {
    res.bascule = actuel.mode !== "fichiers";
    res.changementEmetteur = actuel.mode === "fichiers" && !!actuel.emetteur && actuel.emetteur !== res.resume.emetteur;
    // Même NOM d'émetteur ne veut pas dire même autorité : une autorité fabriquée peut porter le nom exact de celle de
    // l'entreprise (S-20). Quand root fournit la chaîne EN SERVICE (fichier de root, déjà confirmé), la nouvelle feuille
    // doit être signée par l'un de ses certificats ; sinon (autre clé, ou chaîne en service sans l'autorité), le
    // changement attend la confirmation sur le serveur. Pas d'erreur ici : l'application, qui ne voit que le nom, ne
    // peut pas demander cette confirmation-là ; root met simplement le changement en attente (exigeConfirmation).
    res.autoriteInconnue = actuel.mode === "fichiers" && !res.changementEmetteur && Array.isArray(actuel.chaine)
      && !actuel.chaine.some((c) => c instanceof X509Certificate && c.fingerprint256 !== feuille.fingerprint256 && signePar(feuille, c));
    if (res.autoriteInconnue) avertissements.push("même nom d'émetteur, mais le certificat n'est pas signé par l'autorité du certificat en service : confirmation sur le serveur requise");
    if (res.changementEmetteur) {
      if (conf.emetteur !== true) erreurs.push("émetteur différent du certificat actuel : confirmation requise");
      else avertissements.push(`émetteur différent du certificat actuel (${actuel.emetteur}) : confirmé`);
    }
    if (res.bascule) {
      if (conf.bascule !== true) erreurs.push(`passage du mode « ${actuel.mode} » au certificat fourni : confirmation requise`);
      else avertissements.push(`passage du mode « ${actuel.mode} » au certificat fourni : confirmé`);
    }
  }
  return { ordre, autoriteUtilisee };
}

/** Empreinte SHA-256 de la clé publique (SPKI DER), au format des empreintes de certificat (« AB:CD:… »). */
export function empreinteSpki(k) {
  return createHash("sha256").update(spki(k)).digest("hex").toUpperCase().replace(/(..)(?!$)/g, "$1:");
}

/**
 * Dépôt d'un certificat rendu par l'AD CS (ADR-010 § 5) : AUCUNE clé ; la feuille est le certificat dont la clé publique
 * est celle de la demande en attente (empreinte SPKI). Les fichiers DER et PKCS#7 ont déjà été convertis en blocs PEM
 * CERTIFICATE par l'application (V2) : ce code ne lit que des certificats X.509, un par un. Ne lève jamais.
 * @param {object} p
 * @param {string} p.certificat      blocs PEM CERTIFICATE (feuille, et chaîne éventuelle)
 * @param {string|null} p.spkiAttente empreinte SPKI de la demande en attente (null : aucune)
 * @param {string|null} [p.spkiEnService] empreinte SPKI de la clé du certificat en service (message d'aide)
 * @param {string[]} [p.autorites]   autorités de l'entreprise enregistrées (PEM)
 * @param {string} p.domaine
 * @param {string[]} [p.aliases]
 * @param {Date} [p.maintenant]
 * @param {{ mode: string, emetteur: string | null, chaine?: X509Certificate[] } | null} [p.actuel]
 * @param {{ emetteur?: boolean, bascule?: boolean }} [p.confirmations]
 */
export function analyserAd(p) {
  const erreurs = [];
  const avertissements = [];
  const res = {
    ok: false, erreurs, avertissements, resume: null, chaine: [], fullchain: null, cle: null, changementEmetteur: false, bascule: false, autoriteInconnue: false,
    correspond: false, chaineComplete: false, autoriteUtilisee: false, algoCle: null, autoritesDuFichier: [],
  };
  const texte = typeof p.certificat === "string" ? p.certificat : "";
  if (Buffer.byteLength(texte) > LIMITES.certificats) {
    erreurs.push(`certificat et chaîne : ${LIMITES.certificats / 1024} Kio au plus`);
    return res;
  }
  const certs = [];
  try {
    const { blocs } = blocsPem(texte, "certificat");
    for (const b of blocs) {
      if (TYPES_CLE.has(b.type) || b.type === "ENCRYPTED PRIVATE KEY") throw new ErreurCert("clé privée refusée : dans ce parcours, la clé reste sur le serveur");
      if (b.type !== "CERTIFICATE" || b.entetes) throw new ErreurCert(`bloc « ${b.type} » refusé (seuls les blocs CERTIFICATE sont acceptés)`);
      certs.push(b.der);
    }
    if (certs.length === 0) throw new ErreurCert("aucun certificat");
    if (certs.length > LIMITES.nbCertificats) throw new ErreurCert(`chaîne : ${LIMITES.nbCertificats} certificats au plus`);
  } catch (e) {
    erreurs.push(e instanceof ErreurCert ? e.message : "fichier illisible");
    return res;
  }
  const x509 = lireX509(certs, erreurs);
  if (!x509) return res;
  const autorites = [];
  for (const a of p.autorites ?? []) {
    try {
      const x = new X509Certificate(a);
      if (verifierAutorite(x, p.maintenant).length === 0) autorites.push(x);
    } catch {
      // Autorité enregistrée illisible : ignorée (root la signale à chaque relevé).
    }
  }
  // Autorités du fichier (.p7b) : proposées à l'enregistrement, jamais enregistrées automatiquement.
  const connues = new Set(autorites.map((a) => a.fingerprint256));
  res.autoritesDuFichier = x509.filter((x) => x.ca).map((x) => ({ ...resumer(x), enregistree: connues.has(x.fingerprint256), erreurs: verifierAutorite(x, p.maintenant) }));

  const attente = typeof p.spkiAttente === "string" ? p.spkiAttente : null;
  let feuilleIdx = attente ? x509.findIndex((x) => empreinteSpki(x.publicKey) === attente) : -1;
  if (feuilleIdx < 0) {
    const candidat = x509.find((x) => !x.ca);
    if (!candidat) erreurs.push("ce fichier ne contient que des autorités, pas le certificat du serveur");
    else if (!attente) erreurs.push("aucune demande en attente : créez d'abord la demande (étape 1)");
    else if (p.spkiEnService && empreinteSpki(candidat.publicKey) === p.spkiEnService) erreurs.push("ce certificat ne correspond pas à la demande en attente : c'est celui déjà en service (ancien certificat)");
    else erreurs.push("ce certificat ne correspond pas à la demande en attente : il vient d'une autre demande (ancienne, ou faite sur un poste)");
    if (candidat) res.resume = resumer(candidat);
    // Vérifications quand même, pour tout dire d'un coup (le refus reste acquis).
    if (candidat) verifierFeuille(res, x509, x509.indexOf(candidat), p, { ad: true, autorites });
    return res;
  }
  res.correspond = true;
  const { ordre } = verifierFeuille(res, x509, feuilleIdx, p, { ad: true, autorites });
  if (erreurs.length === 0) {
    res.ok = true;
    res.fullchain = ordre.map((x) => pem("CERTIFICATE", x.raw)).join("");
  }
  return res;
}

const OID_KEY_USAGE = Buffer.from([0x55, 0x1d, 0x0f]); // 2.5.29.15

/**
 * Bit keyCertSign de l'extension keyUsage d'un certificat DÉJÀ accepté par X509Certificate (node:crypto) : null si
 * l'extension est absente. Lecture bornée par derLire (aucune récursion), sur le DER que OpenSSL vient d'analyser.
 * @param {Buffer} raw
 */
export function signeCertificats(raw) {
  const cert = derLire(raw, 0, raw.length);
  if (cert.tag !== 0x30 || cert.fin !== raw.length) throw new ErreurCert("certificat : structure inattendue");
  const tbs = derEnfants(raw, cert)[0];
  if (!tbs || tbs.tag !== 0x30) throw new ErreurCert("certificat : structure inattendue");
  const ext = derEnfants(raw, tbs).find((e) => e.tag === 0xa3);
  if (!ext) return null;
  const liste = derEnfants(raw, ext)[0];
  if (!liste || liste.tag !== 0x30) throw new ErreurCert("certificat : extensions illisibles");
  for (const e of derEnfants(raw, liste)) {
    const champs = derEnfants(raw, e);
    const oid = champs[0];
    if (!oid || oid.tag !== 0x06 || !raw.subarray(oid.contenu, oid.fin).equals(OID_KEY_USAGE)) continue;
    const valeur = champs[champs.length - 1];
    if (valeur.tag !== 0x04) throw new ErreurCert("keyUsage illisible");
    const bits = derLire(raw, valeur.contenu, valeur.fin);
    if (bits.tag !== 0x03 || bits.fin - bits.contenu < 2) return false;
    return (raw[bits.contenu + 1] & 0x04) !== 0; // bit 5 (keyCertSign), numéroté depuis le bit de poids fort
  }
  return null;
}

/**
 * Autorité de l'entreprise acceptable (ADR-010 § 6) : CA:TRUE, keyUsage présent avec keyCertSign, clé et signature
 * acceptées (règles de la chaîne de l'ADR-008), non expirée. Liste des raisons de refus (vide : acceptée).
 * @param {X509Certificate} x
 * @param {Date} [maintenant]
 */
export function verifierAutorite(x, maintenant = new Date()) {
  const r = [];
  if (!x.ca) r.push("ce n'est pas une autorité (CA:TRUE absent)");
  let ku;
  try {
    ku = signeCertificats(x.raw);
  } catch {
    ku = false;
  }
  if (ku !== true) r.push("usage « signature de certificats » (keyCertSign) absent");
  const k = cleAcceptee(x.publicKey, false);
  if (k) r.push(k);
  if (!autoSigne(x) && sigFaible(x)) r.push(`signature ${x.signatureAlgorithm ?? "faible"} refusée`);
  if (x.validToDate.getTime() <= maintenant.getTime()) r.push("autorité expirée");
  return r;
}

/**
 * Magasin des autorités de l'entreprise (autorites.pem, écrit par root) : blocs CERTIFICATE seulement, 5 au plus,
 * chacun revérifié à chaque lecture. Les autorités refusées sont rendues à part (signalées, jamais utilisées).
 * @param {string} texte
 */
export function lireAutorites(texte) {
  const valides = [];
  const refusees = [];
  if (!texte || !texte.trim()) return { valides, refusees };
  const { blocs } = blocsPem(texte, "autorités");
  for (const b of blocs.slice(0, AUTORITES_MAX)) {
    if (b.type !== "CERTIFICATE" || b.entetes) {
      refusees.push({ raison: `bloc « ${b.type} » refusé` });
      continue;
    }
    try {
      const x = new X509Certificate(b.der);
      const raisons = verifierAutorite(x);
      if (raisons.length) refusees.push({ empreinte: x.fingerprint256, raison: raisons.join(" ; ") });
      else valides.push(x);
    } catch {
      refusees.push({ raison: "certificat illisible" });
    }
  }
  if (blocs.length > AUTORITES_MAX) refusees.push({ raison: `${blocs.length - AUTORITES_MAX} autorité(s) au-delà de ${AUTORITES_MAX} ignorée(s)` });
  return { valides, refusees };
}

/** Texte PEM d'une liste de certificats, reconstruit depuis le DER. */
export const pemCertificats = (xs) => xs.map((x) => pem("CERTIFICATE", x.raw)).join("");

// --- Noms de la demande à l'AD (ADR-010, décision du 2026-11-30 : modifiables, contrôlés) ----------------------------------
export const NOMS_MAX = 20;
export const CN_MAX = 64;
const ETIQUETTE = /^[a-z0-9-]{1,63}$/;
/** Texte d'un nom refusé, sûr pour un message et un journal : 60 caractères imprimables au plus. */
const montrer = (n) => [...String(n).slice(0, 60)].map((c) => ((c >= " " && c <= "~") || (c >= "\u00e0" && c <= "\u00ff") ? c : "?")).join("");

/** Nom d'hôte strict (RFC 1123, ASCII ; nom internationalisé en forme xn--), sans joker, pas une IP déguisée. */
export function nomDns(n) {
  if (typeof n !== "string" || n.length === 0 || n.length > 253) return false;
  const e = n.split(".");
  if (e.some((x) => !ETIQUETTE.test(x) || x.startsWith("-") || x.endsWith("-"))) return false;
  // « ab--… » est réservé (RFC 5891) : seul le préfixe xn-- d'un nom internationalisé est admis.
  if (e.some((x) => x.length >= 4 && x[2] === "-" && x[3] === "-" && !x.startsWith("xn--"))) return false;
  return !/^[0-9]+$/.test(e[e.length - 1]);
}

/** Adresse IPv4 ou IPv6 en forme canonique, ou null. Zone (« %eth0 ») et zéros de tête refusés. */
export function normaliserIp(n) {
  if (typeof n !== "string" || n.length > 45 || n.includes("%")) return null;
  const v = isIP(n);
  if (v === 4) return n.split(".").some((x) => x.length > 1 && x[0] === "0") ? null : n;
  if (v === 6) {
    try {
      return new URL(`http://[${n}]/`).hostname.slice(1, -1);
    } catch {
      return null;
    }
  }
  return null;
}

/** Caractères de U+0020 à U+007E seulement. */
const asciiImprimable = (t) => [...t].every((c) => c >= " " && c <= "~");
/** Message pour un nom non ASCII : forme xn-- proposée quand elle existe (nom accentué), sinon refus simple. */
function messageNonAscii(t) {
  const ascii = /^[^\s*]+$/.test(t) ? domainToASCII(t.toLowerCase()) : "";
  return ascii && nomDns(ascii) && ascii.split(".").some((e) => e.startsWith("xn--"))
    ? `« ${montrer(t)} » : nom accentué ; écrivez-le « ${ascii} »`
    : `« ${montrer(t)} » : nom invalide (caractères ASCII seulement)`;
}

/**
 * Adresse IP refusée dans une demande : non spécifiée (0.0.0.0/8, ::), boucle locale (127.0.0.0/8, ::1), IPv4 dans
 * IPv6 (::ffff:0:0/96, à écrire en IPv4). Entrée : forme canonique de normaliserIp.
 */
export function ipInterdite(ip) {
  if (isIP(ip) === 4) return ip.startsWith("0.") || ip.startsWith("127.");
  const o = octetsIp(ip);
  const zero10 = o.subarray(0, 10).every((x) => x === 0);
  return o.every((x) => x === 0) || (o.subarray(0, 15).every((x) => x === 0) && o[15] === 1) || (zero10 && o[10] === 0xff && o[11] === 0xff);
}

/** Demande à l'AD expirée : date de fin dépassée, ou illisible (jamais tenue pour valide). */
export const demandeExpiree = (expire, maintenant = Date.now()) => !(Date.parse(expire) > maintenant);

/** Octets d'une adresse canonique (normaliserIp) : 4 (IPv4) ou 16 (IPv6). */
export function octetsIp(ip) {
  if (isIP(ip) === 4) return Buffer.from(ip.split(".").map(Number));
  const [tete, queue] = ip.includes("::") ? ip.split("::") : [ip, null];
  const a = tete ? tete.split(":") : [];
  const b = queue ? queue.split(":") : [];
  const groupes = queue === null ? a : [...a, ...Array(8 - a.length - b.length).fill("0"), ...b];
  if (groupes.length !== 8) throw new ErreurCert("adresse IPv6 invalide");
  const out = Buffer.alloc(16);
  groupes.forEach((g, i) => out.writeUInt16BE(Number.parseInt(g, 16), i * 2));
  return out;
}

/**
 * Noms d'une demande à l'AD : CN (nom DNS, 64 caractères au plus, présent dans le SAN) et SAN (noms DNS, ou adresses
 * IPv4 / IPv6 seulement en SAN), sans joker, doublons retirés, 20 au plus. Revalidé par root : jamais interpolé dans
 * un shell ni un fichier de configuration (encodé en DER seulement). Lève ErreurCert avec un message clair.
 * @param {{ cn: unknown, san: unknown }} p
 * @param {string} [domaine] adresse officielle : doit figurer dans le SAN (sinon le certificat serait refusé à l'installation)
 * @returns {{ cn: string, san: { type: "DNS"|"IP", valeur: string }[] }}
 */
export function validerNoms(p, domaine) {
  if (!Array.isArray(p?.san)) throw new ErreurCert("noms couverts : liste attendue");
  if (p.san.length > NOMS_MAX * 2) throw new ErreurCert(`noms couverts : ${NOMS_MAX} au plus`);
  const san = [];
  const vus = new Set();
  for (const brut of p.san) {
    if (typeof brut !== "string" || brut.length > 253) throw new ErreurCert("nom invalide (253 caractères au plus)");
    const t = brut.trim();
    // ASCII imprimable AVANT la mise en minuscules : « K » (signe kelvin, U+212A) deviendrait « k » après toLowerCase.
    if (!asciiImprimable(t)) throw new ErreurCert(messageNonAscii(t));
    const n = t.toLowerCase();
    if (!n) continue;
    if (n.includes("*")) throw new ErreurCert(`« ${montrer(n)} » : les noms génériques (*) sont refusés`);
    const ip = normaliserIp(n);
    let e;
    if (ip) {
      if (ipInterdite(ip)) throw new ErreurCert(`« ${montrer(n)} » : adresse IP refusée (non spécifiée, boucle locale ou IPv4 dans IPv6)`);
      e = { type: "IP", valeur: ip };
    } else if (nomDns(n)) e = { type: "DNS", valeur: n };
    else throw new ErreurCert(`« ${montrer(n)} » : nom invalide (lettres, chiffres, tirets et points ; ou une adresse IP)`);
    const k = `${e.type}:${e.valeur}`;
    if (vus.has(k)) continue;
    vus.add(k);
    san.push(e);
  }
  if (san.length === 0) throw new ErreurCert("au moins un nom couvert est nécessaire");
  if (san.length > NOMS_MAX) throw new ErreurCert(`noms couverts : ${NOMS_MAX} au plus`);
  const cnBrut = typeof p.cn === "string" ? p.cn.trim() : "";
  if (!asciiImprimable(cnBrut)) throw new ErreurCert(messageNonAscii(cnBrut));
  const cn = cnBrut.toLowerCase();
  if (normaliserIp(cn)) throw new ErreurCert("le nom principal (CN) doit être un nom, pas une adresse IP (une IP peut être ajoutée aux noms couverts)");
  if (!nomDns(cn)) throw new ErreurCert(`« ${montrer(cn)} » : nom principal (CN) invalide`);
  if (cn.length > CN_MAX) throw new ErreurCert(`nom principal (CN) : ${CN_MAX} caractères au plus`);
  if (!san.some((e) => e.type === "DNS" && e.valeur === cn)) throw new ErreurCert("le nom principal (CN) doit aussi figurer dans les noms couverts");
  if (domaine !== undefined) {
    const d = String(domaine).toLowerCase();
    if (normaliserIp(d)) throw new ErreurCert("l'adresse officielle est une adresse IP : la demande à l'AD exige un nom (relancer install.sh avec un nom)");
    if (!san.some((e) => e.type === "DNS" && e.valeur === d)) throw new ErreurCert(`l'adresse officielle ${montrer(d)} doit figurer dans les noms couverts`);
  }
  return { cn, san };
}

// --- DER (ASN.1) : encodeur minimal pour la demande PKCS#10, lecteur borné --------------------------------------------------
function derLongueur(n) {
  if (n < 0x80) return Buffer.from([n]);
  const o = [];
  for (let v = n; v > 0; v = Math.floor(v / 256)) o.unshift(v & 0xff);
  return Buffer.from([0x80 | o.length, ...o]);
}
/** Élément TLV : étiquette d'un octet, longueur DER minimale (forme définie). */
export const derTlv = (tag, contenu) => Buffer.concat([Buffer.from([tag]), derLongueur(contenu.length), contenu]);
const derSeq = (...e) => derTlv(0x30, Buffer.concat(e));
// Un SET DER est trié ; chaque SET encodé ici n'a qu'un élément.
const derSet1 = (e) => derTlv(0x31, e);
/** OBJECT IDENTIFIER (texte pointé, arcs entiers). */
export function derOid(s) {
  const p = s.split(".").map(Number);
  const o = [40 * p[0] + p[1]];
  for (const n of p.slice(2)) {
    const b = [n & 0x7f];
    for (let v = Math.floor(n / 128); v > 0; v = Math.floor(v / 128)) b.unshift(0x80 | (v & 0x7f));
    o.push(...b);
  }
  return derTlv(0x06, Buffer.from(o));
}
const derBits = (octets, inutilises = 0) => derTlv(0x03, Buffer.concat([Buffer.from([inutilises]), octets]));
const derOctets = (o) => derTlv(0x04, o);
const DER_VRAI = Buffer.from([0x01, 0x01, 0xff]);
const DER_ZERO = Buffer.from([0x02, 0x01, 0x00]);
const DER_NULL = Buffer.from([0x05, 0x00]);

/**
 * Lecture bornée d'UN élément DER à `pos`, sans dépasser `fin` : étiquette d'un octet, longueur définie minimale
 * (0x80 indéfinie refusée, 3 octets de longueur au plus), contenu dans les bornes. Aucune récursion.
 */
export function derLire(buf, pos, fin) {
  if (pos + 2 > fin) throw new ErreurCert("DER : élément tronqué");
  const tag = buf[pos];
  if ((tag & 0x1f) === 0x1f) throw new ErreurCert("DER : étiquette non prise en charge");
  let l = buf[pos + 1];
  let p = pos + 2;
  if (l === 0x80) throw new ErreurCert("DER : longueur indéfinie refusée");
  if (l & 0x80) {
    const n = l & 0x7f;
    if (n > 3) throw new ErreurCert("DER : longueur trop grande");
    if (p + n > fin) throw new ErreurCert("DER : élément tronqué");
    if (buf[p] === 0) throw new ErreurCert("DER : longueur non minimale");
    l = 0;
    for (let i = 0; i < n; i++) l = l * 256 + buf[p + i];
    p += n;
    if (l < 0x80) throw new ErreurCert("DER : longueur non minimale");
  }
  if (p + l > fin) throw new ErreurCert("DER : longueur au-delà de l'élément parent");
  return { tag, debut: pos, contenu: p, fin: p + l };
}

/** Enfants directs d'un élément construit (256 au plus), qui doivent remplir exactement son contenu. */
export function derEnfants(buf, el) {
  if (!(el.tag & 0x20)) throw new ErreurCert("DER : élément construit attendu");
  const out = [];
  for (let p = el.contenu; p < el.fin;) {
    if (out.length >= 256) throw new ErreurCert("DER : trop d'éléments");
    const e = derLire(buf, p, el.fin);
    out.push(e);
    p = e.fin;
  }
  return out;
}

// --- Clé et demande PKCS#10 (créées par root seulement) --------------------------------------------------------------------
/** Types de clé de la liste fermée (ADR-010 § 2) ; l'application ne propose que les RSA (ECDSA caché, décision 2026-11-30). */
export const ALGOS_CLE = Object.freeze({ rsa3072: "RSA 3072 bits", rsa2048: "RSA 2048 bits", p256: "ECDSA P-256" });

/** Nouvelle paire de clés (node:crypto, jamais openssl). */
export function genererCle(algo) {
  if (algo === "rsa3072" || algo === "rsa2048") return generateKeyPairSync("rsa", { modulusLength: algo === "rsa3072" ? 3072 : 2048, publicExponent: 0x10001 });
  if (algo === "p256") return generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  throw new ErreurCert("type de clé inconnu");
}

const OID = {
  cn: "2.5.4.3", extensionRequest: "1.2.840.113549.1.9.14", keyUsage: "2.5.29.15", extKeyUsage: "2.5.29.37", san: "2.5.29.17",
  basicConstraints: "2.5.29.19", serverAuth: OID_SERVER_AUTH, sha256Rsa: "1.2.840.113549.1.1.11", sha256Ecdsa: "1.2.840.10045.4.3.2",
};

/**
 * Demande de certificat PKCS#10 (version 0), signée SHA-256 : sujet CN (UTF8String), attribut extensionRequest avec
 * keyUsage critique (digitalSignature + keyEncipherment pour RSA, digitalSignature pour ECDSA), extendedKeyUsage
 * serverAuth, basicConstraints CA:FALSE, subjectAltName (dNSName IA5String, iPAddress 4 ou 16 octets).
 * Les noms sont revalidés ici (validerNoms) : rien n'est interpolé, tout est encodé en DER.
 * @param {{ privee: import("node:crypto").KeyObject, publique: import("node:crypto").KeyObject, cn: string, san: { type: string, valeur: string }[] }} p
 * @returns {{ der: Buffer, pem: string, empreinteSpki: string }}
 */
export function creerCsr(p) {
  const { cn, san } = validerNoms({ cn: p.cn, san: p.san.map((e) => e.valeur) });
  const rsa = p.publique.asymmetricKeyType === "rsa";
  if (!rsa && p.publique.asymmetricKeyType !== "ec") throw new ErreurCert("type de clé inconnu");
  const nom = derSeq(derSet1(derSeq(derOid(OID.cn), derTlv(0x0c, Buffer.from(cn, "utf8")))));
  const ext = (oid, critique, valeur) => derSeq(derOid(oid), ...(critique ? [DER_VRAI] : []), derOctets(valeur));
  const noms = derSeq(...san.map((e) => (e.type === "DNS" ? derTlv(0x82, Buffer.from(e.valeur, "ascii")) : derTlv(0x87, octetsIp(e.valeur)))));
  const extensions = derSeq(
    // keyUsage : digitalSignature (bit 0) [+ keyEncipherment (bit 2)] ; bits inutilisés de fin retirés (DER).
    ext(OID.keyUsage, true, rsa ? derBits(Buffer.from([0xa0]), 5) : derBits(Buffer.from([0x80]), 7)),
    ext(OID.extKeyUsage, false, derSeq(derOid(OID.serverAuth))),
    ext(OID.basicConstraints, false, derSeq()),
    ext(OID.san, false, noms),
  );
  const attributs = derTlv(0xa0, derSeq(derOid(OID.extensionRequest), derSet1(extensions)));
  const info = derSeq(DER_ZERO, nom, p.publique.export({ type: "spki", format: "der" }), attributs);
  const algo = rsa ? derSeq(derOid(OID.sha256Rsa), DER_NULL) : derSeq(derOid(OID.sha256Ecdsa));
  const signature = sign("sha256", info, p.privee);
  const der = derSeq(info, algo, derBits(signature));
  return { der, pem: pem("CERTIFICATE REQUEST", der), empreinteSpki: empreinteSpki(p.publique) };
}

// --- Demande déposée par l'application (zone d'attente) ---------------------------------------------------------------------
const ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
/** Empreinte SHA-256 « AB:CD:… » (32 octets). */
const empreinteValide = (v) => typeof v === "string" && /^[0-9A-F:]{95}$/.test(v) && v.split(":").every((o) => o.length === 2);
/** Champs EXACTS de chaque type de demande (en plus de « type » ; « installer » : type absent, compatibilité ADR-008). */
const CHAMPS = {
  installer: "at,confirmeBascule,confirmeEmetteur,empreinte,id",
  installer_ad: "at,confirmeBascule,confirmeEmetteur,empreinte,id,type",
  creer_demande_ad: "algo,at,cn,id,san,type",
  annuler_demande_ad: "at,empreinteSpki,id,type",
  interne: "at,confirmeBascule,id,type",
  autorite: "action,at,confirmeAutorite,empreinte,id,type",
};

/**
 * Demande déposée par l'application, avec un discriminant `type` (ADR-010 § 9) ; sans `type` : demande ADR-008
 * {"id","at","empreinte","confirmeEmetteur","confirmeBascule"}. Champs exacts pour chaque type, aucun chemin, aucune
 * commande ; les noms d'une demande à l'AD sont revalidés. Lève ErreurCert si la forme n'est pas exactement celle-là.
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
  const type = "type" in d ? d.type : "installer";
  if (typeof type !== "string" || !Object.hasOwn(CHAMPS, type) || ("type" in d && type === "installer")) throw new ErreurCert("demande : type inconnu");
  if (Object.keys(d).sort().join(",") !== CHAMPS[type]) throw new ErreurCert("demande : champs inattendus");
  if (typeof d.id !== "string" || !ID_RE.test(d.id)) throw new ErreurCert("demande : identifiant invalide");
  if (typeof d.at !== "string" || d.at.length > 40 || Number.isNaN(Date.parse(d.at))) throw new ErreurCert("demande : instant invalide");
  const base = { type, id: d.id, at: d.at };
  const confirmations = () => {
    if (typeof d.confirmeEmetteur !== "boolean" || typeof d.confirmeBascule !== "boolean") throw new ErreurCert("demande : confirmations invalides");
  };
  const empreinte = (v) => {
    if (!empreinteValide(v)) throw new ErreurCert("demande : empreinte invalide");
    return v;
  };
  switch (type) {
    case "installer":
    case "installer_ad":
      empreinte(d.empreinte);
      confirmations();
      return { ...base, empreinte: d.empreinte, confirmeEmetteur: d.confirmeEmetteur, confirmeBascule: d.confirmeBascule };
    case "creer_demande_ad": {
      if (typeof d.algo !== "string" || !Object.hasOwn(ALGOS_CLE, d.algo)) throw new ErreurCert("demande : type de clé hors de la liste");
      if (!Array.isArray(d.san) || d.san.length > NOMS_MAX || d.san.some((n) => typeof n !== "string")) throw new ErreurCert("demande : noms couverts invalides");
      const noms = validerNoms({ cn: d.cn, san: d.san });
      return { ...base, algo: d.algo, ...noms };
    }
    case "annuler_demande_ad":
      return { ...base, empreinteSpki: empreinte(d.empreinteSpki) };
    case "interne":
      if (d.confirmeBascule !== true) throw new ErreurCert("demande : passage au mode local non confirmé");
      return { ...base, confirmeBascule: true };
    case "autorite":
      if (d.action !== "ajouter" && d.action !== "retirer") throw new ErreurCert("demande : action inconnue");
      if (d.confirmeAutorite !== true) throw new ErreurCert("demande : autorité non confirmée");
      return { ...base, action: d.action, empreinte: empreinte(d.empreinte), confirmeAutorite: true };
    default:
      throw new ErreurCert("demande : type inconnu");
  }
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
  return caddyEnvTls(texte, CERT_FILE, KEY_FILE);
}

/**
 * Nouveau contenu de caddy.env en mode « local » (autorité interne de Caddy, ADR-010) : VAEOM_TLS="internal",
 * VAEOM_TLS_KEY="" (valeurs FIXES, comme install.sh avec VAEOM_TLS=internal) ; le reste du fichier est inchangé.
 * @param {string} texte
 */
export function caddyEnvInterne(texte) {
  return caddyEnvTls(texte, "internal", "");
}

function caddyEnvTls(texte, tlsValeur, cleValeur) {
  const lignes = texte.replace(/\n$/, "").split("\n");
  let tls = false;
  let key = false;
  const out = lignes.map((l) => {
    if (l.startsWith("VAEOM_TLS=")) {
      tls = true;
      return `VAEOM_TLS="${tlsValeur}"`;
    }
    if (l.startsWith("VAEOM_TLS_KEY=")) {
      key = true;
      return `VAEOM_TLS_KEY="${cleValeur}"`;
    }
    return l;
  });
  if (!tls) out.push(`VAEOM_TLS="${tlsValeur}"`);
  if (!key) out.push(`VAEOM_TLS_KEY="${cleValeur}"`);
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

/**
 * Variables du Caddyfile lues dans caddy.env (VAEOM_DOMAIN, VAEOM_ALIASES, VAEOM_TLS, VAEOM_TLS_KEY), valeurs brutes
 * comme les lit systemd (guillemets doubles retirés) : environnement de « caddy validate » et « caddy reload » lancés
 * par le composant root, identique à celui que systemd donne à caddy.service. Jamais exécuté.
 * @param {string} texte
 */
export function variablesCaddy(texte) {
  const v = { VAEOM_DOMAIN: "", VAEOM_ALIASES: "", VAEOM_TLS: "", VAEOM_TLS_KEY: "" };
  for (const l of texte.split("\n")) {
    const m = /^(VAEOM_DOMAIN|VAEOM_ALIASES|VAEOM_TLS|VAEOM_TLS_KEY)=(.*)$/.exec(l.replace(/\r$/, ""));
    if (m) v[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
  }
  return v;
}

// --- Confirmation sur le serveur (décision S-20 du 2026-12-03) -----------------------------------------------------------
// Un changement d'émetteur (autre autorité, ou passage d'un mode à un autre) et l'effacement de la clé de l'entreprise
// (passage au certificat local) ne sont JAMAIS appliqués sur la seule demande de l'application : le composant root
// valide, met l'opération de côté (dossier de root 0700) et attend « sudo vaeom certificat-confirmer » sur le serveur.
// Un compte administrateur volé, ou une exécution de code sous le compte vaeom, ne suffit donc plus à installer un
// certificat dont l'attaquant garde la clé. Le renouvellement par le même émetteur ne change pas.

/** Délai de confirmation : passé ce délai, l'opération en attente est effacée et rien ne change. */
export const CONFIRMATION_HEURES = 24;
/** Sauvegardes de l'ancienne clé (rotation, root:root 0600) : les plus récentes gardées. */
export const SAUVEGARDES_MAX = 5;
const TYPES_CONFIRMABLES = new Set(["installer", "installer_ad", "interne"]);

/**
 * Le changement demandé attend-il la confirmation sur le serveur ? Passage au certificat local : toujours (autre
 * émetteur, et clé de l'entreprise effacée si le mode était « fichiers »). Certificat fourni ou de l'AD : si l'émetteur
 * change ou si le mode change (bascule). Renouvellement par le même émetteur en mode « fichiers » : non.
 * @param {string} type
 * @param {{ changementEmetteur?: boolean, bascule?: boolean } | null} [a]
 */
export function exigeConfirmation(type, a) {
  if (type === "interne") return true;
  if (type === "installer" || type === "installer_ad") return !!(a?.changementEmetteur || a?.bascule || a?.autoriteInconnue);
  return false;
}

/**
 * Référence de la configuration en place, comparée au moment de la confirmation : mode, et en mode « fichiers »
 * l'empreinte du certificat. Le certificat présenté en mode local ou Let's Encrypt change seul (12 heures, 90 jours) :
 * seul le mode compte alors.
 * @param {{ mode?: string, certificat?: { empreinte?: string } | null } | null} actuel
 */
export function referenceEnPlace(actuel) {
  if (!actuel?.mode) return "inconnu";
  return actuel.mode === "fichiers" ? `fichiers:${actuel.certificat?.empreinte ?? "aucun"}` : String(actuel.mode);
}

/** Texte sûr pour un terminal ou un journal : caractères de contrôle et de mise en forme remplacés, longueur bornée. */
export const sansControle = (s, max = 600) => String(s ?? "").replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").slice(0, max);

const ID_OP_RE = /^[A-Za-z0-9_-]{16,64}$/;
const COTE_CHAMPS = ["debut", "emetteur", "empreinte", "fin", "mode", "san", "sujet"];

/** Côté « avant » ou « après » d'une opération : résumé public (aucun secret), champs bornés. */
function cote(mode, r) {
  return {
    mode: sansControle(mode, 20),
    sujet: r ? sansControle(r.sujet, 500) : null,
    emetteur: r ? sansControle(r.emetteur, 500) : null,
    empreinte: r ? sansControle(r.empreinte, 120) : null,
    debut: r ? sansControle(r.debut, 40) : null,
    fin: r ? sansControle(r.fin, 40) : null,
    san: r && Array.isArray(r.san) ? r.san.slice(0, 60).map((s) => sansControle(s, 300)) : [],
  };
}

/**
 * Opération mise en attente de confirmation (écrite par root dans confirmation/operation.json, 0600).
 * @param {{ id: string, type: string }} demande
 * @param {{ mode: string, certificat: object | null }} actuel   configuration en place
 * @param {{ mode: string, certificat: object | null }} vise     configuration demandée
 * @param {Date} [maintenant]
 */
export function operationConfirmation(demande, actuel, vise, maintenant = new Date()) {
  return {
    version: 1,
    id: demande.id,
    type: demande.type,
    creee: maintenant.toISOString(),
    expire: new Date(maintenant.getTime() + CONFIRMATION_HEURES * 3_600_000).toISOString(),
    reference: referenceEnPlace(actuel),
    avant: cote(actuel?.mode ?? "inconnu", actuel?.certificat ?? null),
    apres: cote(vise.mode, vise.certificat ?? null),
  };
}

const coteValide = (c) =>
  !!c && typeof c === "object" && Object.keys(c).sort().join(",") === COTE_CHAMPS.join(",") && typeof c.mode === "string" && c.mode.length <= 20
  && ["sujet", "emetteur", "empreinte", "debut", "fin"].every((k) => c[k] === null || (typeof c[k] === "string" && c[k].length <= 600))
  && Array.isArray(c.san) && c.san.length <= 60 && c.san.every((s) => typeof s === "string" && s.length <= 300);

/**
 * Opération en attente relue (fichier de root) : forme exacte, sinon null (elle est alors effacée).
 * @param {Buffer|string|null} brut
 */
export function lireOperation(brut) {
  if (!brut) return null;
  try {
    const o = JSON.parse(Buffer.isBuffer(brut) ? brut.toString("utf8") : String(brut));
    if (!o || typeof o !== "object" || Object.keys(o).sort().join(",") !== "apres,avant,creee,expire,id,reference,type,version") return null;
    if (o.version !== 1 || typeof o.id !== "string" || !ID_OP_RE.test(o.id) || !TYPES_CONFIRMABLES.has(o.type)) return null;
    if (typeof o.creee !== "string" || Number.isNaN(Date.parse(o.creee)) || typeof o.expire !== "string" || Number.isNaN(Date.parse(o.expire))) return null;
    if (typeof o.reference !== "string" || o.reference.length > 200 || !coteValide(o.avant) || !coteValide(o.apres)) return null;
    return o;
  } catch {
    return null;
  }
}

/** Résumé public de l'opération en attente (etat.json, lu par l'application) : jamais un chemin ni une clé. */
export const resumeOperation = (o) => (o ? { id: o.id, type: o.type, creee: o.creee, expire: o.expire, avant: o.avant, apres: o.apres } : null);

/**
 * Ordre écrit par « sudo vaeom certificat-confirmer » ou « certificat-annuler » (fichier de root), sur une ligne :
 * l'identifiant de l'opération affichée, puis (confirmation) l'empreinte SHA-256 du texte affiché (empreinteTexte).
 * null si la forme n'est pas exactement celle-là.
 * @param {Buffer|string|null} brut
 * @returns {{ id: string, resume: string | null } | null}
 */
export function lireOrdre(brut) {
  if (!brut) return null;
  const t = (Buffer.isBuffer(brut) ? brut.toString("utf8") : String(brut)).replace(/\n$/, "");
  const [id, resume, ...reste] = t.split(" ");
  if (reste.length || !ID_OP_RE.test(id ?? "")) return null;
  if (resume === undefined) return { id, resume: null };
  return /^[0-9a-f]{64}$/.test(resume) ? { id, resume } : null;
}

/**
 * Empreinte SHA-256 (hexadécimal) du texte affiché par « vaeom certificat-confirmer » (resume.txt, octets exacts). La
 * confirmation la porte : root n'applique que l'opération dont le texte est exactement celui que l'administrateur a lu.
 * L'identifiant seul ne suffit pas : il vient de la demande, donc du compte vaeom, qui pourrait déposer une autre
 * demande sous le même identifiant pendant la lecture (S-20).
 * @param {string} texte
 */
export const empreinteTexte = (texte) => createHash("sha256").update(String(texte), "utf8").digest("hex");

const LIBELLES_MODE = { fichiers: "certificat fourni (fichiers)", internal: "certificat local (autorité interne de Caddy)", letsencrypt: "Let's Encrypt", inconnu: "inconnu" };
const LIBELLES_TYPE = { installer: "import d'un certificat", installer_ad: "certificat rendu par l'AD", interne: "passage au certificat local" };

/**
 * Texte affiché par « sudo vaeom certificat-confirmer » : ce qui va changer (émetteur, empreinte, dates). Sans
 * caractère de contrôle (le terminal de root n'interprète aucune séquence venue d'un certificat déposé).
 * @param {ReturnType<typeof operationConfirmation>} o
 */
export function texteConfirmation(o) {
  const l = [];
  const bloc = (titre, c) => {
    l.push(`${titre}`);
    l.push(`  Mode        : ${LIBELLES_MODE[c.mode] ?? sansControle(c.mode, 20)}`);
    if (c.emetteur) l.push(`  Émetteur    : ${c.emetteur}`);
    if (c.sujet) l.push(`  Sujet       : ${c.sujet}`);
    if (c.san.length) l.push(`  Noms        : ${c.san.join(", ").slice(0, 600)}`);
    if (c.empreinte) l.push(`  Empreinte   : ${c.empreinte} (SHA-256)`);
    if (c.debut && c.fin) l.push(`  Validité    : du ${c.debut.slice(0, 10)} au ${c.fin.slice(0, 10)}`);
    if (o.type === "interne" && titre.startsWith("APRÈS")) l.push("  (certificat créé par Caddy lui-même, renouvelé seul)");
  };
  l.push("Changement de certificat HTTPS en attente de confirmation");
  l.push(`  Demande     : ${LIBELLES_TYPE[o.type] ?? o.type}, déposée depuis l'administration le ${o.creee.slice(0, 16).replace("T", " ")} (UTC)`);
  l.push(`  Expire le   : ${o.expire.slice(0, 16).replace("T", " ")} (UTC) ; sans confirmation, rien ne change`);
  l.push("");
  bloc("AVANT (en service)", o.avant);
  l.push("");
  bloc("APRÈS (demandé)", o.apres);
  l.push("");
  if (o.avant.emetteur !== o.apres.emetteur || o.avant.mode !== o.apres.mode) {
    l.push("ATTENTION : l'émetteur change. Les postes doivent reconnaître la nouvelle autorité, sinon les navigateurs avertiront.");
  } else if (o.type !== "interne") {
    // Même nom, même mode : la seule raison d'attendre est une autorité non prouvée (autre clé sous le même nom).
    l.push("ATTENTION : même NOM d'émetteur, mais le certificat n'est PAS signé par l'autorité du certificat en service (autre clé, ou chaîne en service incomplète). Refusez, sauf changement d'autorité voulu et vérifié.");
  }
  if (o.avant.mode === "fichiers" && o.apres.mode !== "fichiers") {
    l.push("ATTENTION : le certificat de l'entreprise et sa clé seront retirés de Caddy (copie gardée dans /var/lib/vaeom-certs/sauvegardes, lisible par root seulement).");
  }
  l.push("Vérifiez que ce changement a bien été demandé par un administrateur (empreinte, émetteur).");
  return `${l.map((x) => sansControle(x, 800)).join("\n")}\n`;
}

/** Nom d'une sauvegarde de l'ancienne clé : instant UTC compact (tri chronologique = tri alphabétique). */
export const NOM_SAUVEGARDE_RE = /^\d{8}T\d{6}Z(?:$|-\d{1,3}$)/;
export const nomSauvegarde = (d = new Date()) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");

/**
 * Sauvegardes à effacer (rotation) : seuls les noms de la forme attendue comptent, les plus anciens au-delà de `garder`.
 * @param {unknown[]} noms
 * @param {number} [garder]
 */
export function sauvegardesAEffacer(noms, garder = SAUVEGARDES_MAX) {
  const valides = noms.filter((n) => typeof n === "string" && NOM_SAUVEGARDE_RE.test(n)).sort();
  return valides.slice(0, Math.max(0, valides.length - garder));
}
