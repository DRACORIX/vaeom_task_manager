import { X509Certificate, createPrivateKey } from "node:crypto";
import type { CertGenre } from "@vaeom/shared";
import { ErreurCert, LIMITES, blocsPem, derEnfants, derLire, pemCertificats } from "../../../deploy/certs/verif.mjs";

/**
 * Reconnaissance d'un fichier rendu par l'AD CS (ADR-010 § 4, option V2) : AU CONTENU, jamais au nom ni à l'extension.
 * C'est l'application (sans privilège) qui lit le DER et le PKCS#7 : le composant root ne reçoit ensuite que des blocs
 * PEM CERTIFICATE, qu'il revalide un par un. Lecteur DER borné (verif.mjs : longueurs définies minimales, dans les
 * bornes du parent, aucune récursion) ; ici, profondeur fixe de 5 niveaux au plus, 10 certificats, aucun octet restant.
 */
export type Reconnu = {
  genre: CertGenre;
  format: "pem" | "der" | "pkcs7" | null;
  /** Certificats trouvés, en blocs PEM reconstruits depuis le DER (rien du texte déposé). */
  pem: string | null;
  nb: number;
  /** Raison d'un refus (fichier illisible, trop de certificats…). */
  raison: string | null;
};

const OID_SIGNED_DATA = Buffer.from([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x02]); // 1.2.840.113549.1.7.2
const OID_DATA = Buffer.from([0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x01]); // 1.2.840.113549.1.7.1

const rien = (genre: CertGenre, raison: string | null = null, format: Reconnu["format"] = null): Reconnu => ({ genre, format, pem: null, nb: 0, raison });

/** Position d'une suite d'octets entre `de` et `a` (exclu), ou -1. */
function chercher(o: Buffer, motif: Buffer, de: number, a: number) {
  for (let i = de; i < Math.min(a, o.length - motif.length + 1); i++) if (o.subarray(i, i + motif.length).equals(motif)) return i;
  return -1;
}

/**
 * Clé privée en DER binaire (sans en-tête PEM) : PKCS#8, PKCS#1 (RSA) ou SEC1 (EC) lue par node:crypto, ou PKCS#8
 * chiffré reconnu à sa structure SEQUENCE { SEQUENCE { OID … }, OCTET STRING } (un certificat a trois éléments, une
 * demande commence par une SEQUENCE suivie d'une autre SEQUENCE). Le contenu n'est jamais gardé.
 */
export function estCleDer(o: Buffer): boolean {
  if (o[0] !== 0x30) return false;
  for (const type of ["pkcs8", "pkcs1", "sec1"] as const) {
    try {
      createPrivateKey({ key: o, format: "der", type });
      return true;
    } catch {
      // Pas ce format.
    }
  }
  try {
    const el = derLire(o, 0, o.length);
    if (el.fin !== o.length) return false;
    const enfants = derEnfants(o, el);
    if (enfants.length !== 2 || enfants[0]!.tag !== 0x30 || enfants[1]!.tag !== 0x04) return false;
    return derEnfants(o, enfants[0]!)[0]?.tag === 0x06;
  } catch {
    return false;
  }
}

/**
 * PKCS#12 (PFX) : SEQUENCE { INTEGER 3, SEQUENCE { OID data … } }. Reconnu par motif, sans analyse complète (un PFX
 * peut être encodé en BER, longueurs indéfinies comprises) : il contient une clé privée, il est refusé tel quel.
 */
function estPfx(o: Buffer) {
  if (o[0] !== 0x30) return false;
  const v = chercher(o, Buffer.from([0x02, 0x01, 0x03]), 2, 8);
  return v >= 0 && chercher(o, OID_DATA, v + 3, v + 14) >= 0;
}

/**
 * Certificats d'un PKCS#7 SignedData « dégénéré » (certificats seuls, aucun signataire), comme le .p7b de l'AD CS :
 * ContentInfo { signedData, [0] SignedData { version, digestAlgorithms, encapContentInfo, [0] certificats, [1] crl?,
 * signerInfos (vide) } }. Toute autre forme : ErreurCert.
 */
export function certificatsPkcs7(o: Buffer): Buffer[] {
  const ci = derLire(o, 0, o.length);
  if (ci.tag !== 0x30 || ci.fin !== o.length) throw new ErreurCert("PKCS#7 : structure inattendue (octets en trop ?)");
  const [oid, enveloppe, ...reste] = derEnfants(o, ci);
  if (!oid || oid.tag !== 0x06 || !o.subarray(oid.contenu, oid.fin).equals(OID_SIGNED_DATA) || !enveloppe || enveloppe.tag !== 0xa0 || reste.length) throw new ErreurCert("PKCS#7 : SignedData attendu");
  const [sd, ...apres] = derEnfants(o, enveloppe);
  if (!sd || sd.tag !== 0x30 || apres.length) throw new ErreurCert("PKCS#7 : SignedData attendu");
  const champs = derEnfants(o, sd);
  const certs = champs.find((c) => c.tag === 0xa0);
  const signataires = champs[champs.length - 1];
  if (champs.length < 4 || champs[0]!.tag !== 0x02 || champs[1]!.tag !== 0x31 || champs[2]!.tag !== 0x30) throw new ErreurCert("PKCS#7 : SignedData illisible");
  // encapContentInfo : type « data » et AUCUN contenu ([0] absent) : une chaîne de certificats, pas un message signé.
  const encap = derEnfants(o, champs[2]!);
  if (encap.length !== 1 || encap[0]!.tag !== 0x06 || !o.subarray(encap[0]!.debut, encap[0]!.fin).equals(OID_DATA)) throw new ErreurCert("PKCS#7 : contenu inattendu (seule une chaîne de certificats est acceptée)");
  if (!signataires || signataires.tag !== 0x31 || signataires.fin !== signataires.contenu) throw new ErreurCert("PKCS#7 : seule une chaîne de certificats (sans signature) est acceptée");
  if (champs.some((c, i) => i > 2 && i < champs.length - 1 && c.tag !== 0xa0 && c.tag !== 0xa1)) throw new ErreurCert("PKCS#7 : champ inattendu");
  if (!certs) throw new ErreurCert("PKCS#7 : aucun certificat");
  const liste = derEnfants(o, certs);
  if (liste.length > LIMITES.nbCertificats) throw new ErreurCert(`chaîne : ${LIMITES.nbCertificats} certificats au plus`);
  return liste.map((c) => {
    if (c.tag !== 0x30) throw new ErreurCert("PKCS#7 : certificat attendu");
    return o.subarray(c.debut, c.fin);
  });
}

/** Certificats lus un par un par node:crypto, réécrits en PEM ; null si l'un est illisible. */
function enPem(ders: Buffer[]): { pem: string; x: X509Certificate[] } | null {
  try {
    const x = ders.map((d) => new X509Certificate(d));
    return { pem: pemCertificats(x), x };
  } catch {
    return null;
  }
}

const estPkcs7 = (der: Buffer) => der.length > 20 && chercher(der, OID_SIGNED_DATA, 2, 24) >= 0;

/** Résultat pour une liste de certificats : chaîne, certificat seul, ou autorité seule. */
function deCertificats(ders: Buffer[], format: Reconnu["format"], pkcs7: boolean): Reconnu {
  if (ders.length === 0) return rien("inconnu", "aucun certificat dans ce fichier", format);
  if (ders.length > LIMITES.nbCertificats) return rien("inconnu", `chaîne : ${LIMITES.nbCertificats} certificats au plus`, format);
  const p = enPem(ders);
  if (!p) return rien("inconnu", "certificat illisible (X.509 attendu)", format);
  const genre: CertGenre = p.x.length === 1 && p.x[0]!.ca ? "autorite" : pkcs7 || p.x.length > 1 ? "chaine" : "certificat";
  return { genre, format, pem: p.pem, nb: p.x.length, raison: null };
}

/**
 * Nature d'un fichier déposé : clé privée (cherchée dans TOUT le fichier, même après des certificats), PFX, demande
 * (CSR), certificat(s) PEM ou DER, chaîne PKCS#7 (PEM ou DER, y compris un PKCS#7 dans un bloc « CERTIFICATE », comme
 * le rend parfois /certsrv). Jamais d'exception : un fichier non reconnu donne « inconnu ».
 */
export function reconnaitre(o: Buffer): Reconnu {
  if (o.length === 0) return rien("inconnu", "fichier vide");
  if (o.length > LIMITES.certificats) return rien("inconnu", `fichier trop volumineux (${LIMITES.certificats / 1024} Kio au plus)`);
  // latin1 : chaque octet garde sa place, un marqueur PEM se retrouve même dans un fichier binaire.
  const brut = o.toString("latin1");
  if (/PRIVATE KEY-----/.test(brut)) return rien("cle");
  if (estPfx(o)) return rien("pfx");
  if (estCleDer(o)) return rien("cle");
  if (brut.includes("-----BEGIN ")) {
    const brutUtf8 = o.toString("utf8");
    const texte = (brutUtf8.charCodeAt(0) === 0xfeff ? brutUtf8.slice(1) : brutUtf8).replace(/-----(BEGIN|END) PKCS #7 SIGNED DATA-----/g, "-----$1 PKCS7-----");
    let blocs;
    try {
      blocs = blocsPem(texte, "fichier").blocs;
    } catch (e) {
      return rien("inconnu", e instanceof ErreurCert ? e.message : "fichier PEM illisible", "pem");
    }
    if (blocs.some((b) => /^(NEW )?CERTIFICATE REQUEST$/.test(b.type))) return rien("demande", null, "pem");
    const ders: Buffer[] = [];
    let pkcs7 = false;
    for (const b of blocs) {
      if (b.entetes) return rien("inconnu", `bloc « ${b.type} » avec en-têtes refusé`, "pem");
      if (b.type === "PKCS7" || (b.type === "CERTIFICATE" && estPkcs7(b.der))) {
        try {
          ders.push(...certificatsPkcs7(b.der));
          pkcs7 = true;
        } catch (e) {
          return rien("inconnu", e instanceof ErreurCert ? e.message : "PKCS#7 illisible", "pkcs7");
        }
      } else if (b.type === "CERTIFICATE") {
        ders.push(b.der);
      } else {
        return rien("inconnu", `bloc « ${b.type} » non reconnu`, "pem");
      }
    }
    return deCertificats(ders, pkcs7 ? "pkcs7" : "pem", pkcs7);
  }
  if (o[0] !== 0x30) return rien("inconnu");
  // DER binaire : chaîne PKCS#7, certificat seul, ou demande.
  if (estPkcs7(o)) {
    try {
      return deCertificats(certificatsPkcs7(o), "pkcs7", true);
    } catch (e) {
      return rien("inconnu", e instanceof ErreurCert ? e.message : "PKCS#7 illisible", "pkcs7");
    }
  }
  try {
    const el = derLire(o, 0, o.length);
    if (el.tag !== 0x30 || el.fin !== o.length) return rien("inconnu", "structure DER inattendue (octets en trop ?)", "der");
    const enfants = derEnfants(o, el);
    if (enfants.length !== 3 || enfants[0]!.tag !== 0x30 || enfants[1]!.tag !== 0x30 || enfants[2]!.tag !== 0x03) return rien("inconnu", null, "der");
    const r = deCertificats([o], "der", false);
    if (r.genre !== "inconnu") return r;
    // Même forme qu'un certificat, mais pas un certificat : demande PKCS#10 (version 0, nom, clé, [0] attributs).
    const info = derEnfants(o, enfants[0]!);
    if (info.length === 4 && info[0]!.tag === 0x02 && info[3]!.tag === 0xa0) return rien("demande", null, "der");
    return r;
  } catch (e) {
    return rien("inconnu", e instanceof ErreurCert ? e.message : null, "der");
  }
}
