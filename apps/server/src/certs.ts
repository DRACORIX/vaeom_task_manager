import { X509Certificate, randomBytes } from "node:crypto";
import { accessSync, closeSync, constants, fstatSync, lstatSync, openSync, readSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getCACertificates } from "node:tls";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { CertEtatDemande, CertificatAnalyse, CertificatAnalyseAd, CertificatEtat, CertNoms } from "@vaeom/shared";
import { z } from "zod";
import {
  AUTORITES_MAX, ErreurCert, NOMS_MAX, analyser, analyserAd, blocsPem, lireAutorites, perime, validerNoms, verifierAutorite,
  type Analyse, type AnalyseAd,
} from "../../../deploy/certs/verif.mjs";
import { audit } from "./audit.js";
import { reconnaitre, type Reconnu } from "./certs-fichiers.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { HttpError, parse } from "./http.js";
import { getSetting, setSetting } from "./settings.js";

/**
 * Certificat TLS (ADR-008, ADR-010). L'application n'a AUCUNE autorité : elle pré-valide pour l'affichage, écrit la
 * demande dans la zone d'attente (noms fixes) et lit l'état écrit par le composant root (vaeom-certs.service), qui
 * revalide tout. Dépôt ADR-008 : la clé privée transite par la zone d'attente, jamais renvoyée au navigateur, jamais
 * journalisée ni enregistrée en base. Parcours AD (ADR-010) : AUCUNE clé côté application ; la clé est créée et gardée
 * par root dans demande-ad/, que ce processus ne peut pas lire (InaccessiblePaths) ; un fichier contenant une clé
 * privée (ou un PFX) est refusé, jamais écrit ni journalisé.
 */
const F_CERT = "fullchain.pem";
const F_CLE = "key.pem";
const F_DEMANDE = "demande.json";
const ETAT_MAX = 64 * 1024;
const FINAUX = new Set(["installe", "refuse", "retour_arriere", "echec_critique", "demande_creee", "demande_annulee", "autorite_ajoutee", "autorite_retiree", "attente_confirmation"]);
/**
 * Plafond global des dépôts dans la zone d'attente (S-48) : vaeom-certs.service accepte 5 lancements en 10 minutes
 * (démarrage, relevé quotidien et confirmation sur le serveur compris) ; au-delà, systemd le met en échec et la
 * fonction s'arrête jusqu'à « sudo vaeom certificat-relancer ». L'application n'en déclenche donc jamais plus de 3.
 */
export const DEPOTS_MAX = 3;
export const DEPOTS_FENETRE_MS = 10 * 60 * 1000;
const TYPES = ["installer", "installer_ad", "creer_demande_ad", "annuler_demande_ad", "interne", "autorite"] as const;
/** Composant root de l'ADR-008 (v0.18) : ne publie pas sa version. */
const VERSION_ADR008 = 2;
const VERSION_AD = 3;

const Resume = z.object({
  sujet: z.string().max(600),
  san: z.array(z.string().max(300)).max(60),
  emetteur: z.string().max(600),
  debut: z.string().max(40),
  fin: z.string().max(40),
  empreinte: z.string().max(120),
  serie: z.string().max(100),
});
const Empreinte = z.string().regex(/^[0-9A-F:]{95}$/).refine((v) => v.split(":").every((o) => o.length === 2));
const Cote = z.object({
  mode: z.enum(["fichiers", "internal", "letsencrypt", "inconnu"]),
  sujet: z.string().max(600).nullable(),
  emetteur: z.string().max(600).nullable(),
  empreinte: z.string().max(120).nullable(),
  debut: z.string().max(40).nullable(),
  fin: z.string().max(40).nullable(),
  san: z.array(z.string().max(300)).max(60),
});
/** Changement d'émetteur validé par root, en attente de « sudo vaeom certificat-confirmer » (S-20). */
const Confirmation = z.object({
  id: z.string().max(64),
  type: z.enum(["installer", "installer_ad", "interne"]),
  creee: z.string().max(40),
  expire: z.string().max(40),
  avant: Cote,
  apres: Cote,
});
export type CertConfirmation = z.infer<typeof Confirmation>;
/** États écrits par le composant root : ceux du type partagé, plus l'attente de confirmation sur le serveur (S-20). */
export type CertEtatServeur = CertEtatDemande | "attente_confirmation";
/** État public : CertificatEtat, avec l'attente de confirmation (composant root 4 et plus). */
export type CertificatEtatPublic = Omit<CertificatEtat, "etat"> & {
  etat: (Omit<NonNullable<CertificatEtat["etat"]>, "etat"> & { etat: CertEtatServeur }) | null;
  confirmation: CertConfirmation | null;
};
const EtatFichier = z.object({
  etat: z.enum(["aucune", "en_cours", "installe", "refuse", "retour_arriere", "echec_critique", "demande_creee", "demande_annulee", "autorite_ajoutee", "autorite_retiree", "attente_confirmation"]),
  type: z.enum(TYPES).default("installer"),
  composantVersion: z.number().int().min(1).max(1000).optional(),
  id: z.string().max(64).nullable(),
  maj: z.string().max(40),
  raison: z.string().max(4000).nullable(),
  avertissements: z.array(z.string().max(600)).max(40),
  certificat: Resume.nullable(),
  actuel: z.object({
    mode: z.enum(["fichiers", "internal", "letsencrypt", "inconnu"]),
    domaine: z.string().max(253),
    aliases: z.array(z.string().max(253)).max(30),
    certificat: Resume.nullable(),
    empreinteSpki: Empreinte.nullable().default(null),
    autoriteLocale: Resume.nullable().default(null),
    releve: z.string().max(40),
  }).nullable(),
  demandeAd: z.object({
    etat: z.literal("en_attente"),
    creee: z.string().max(40),
    expire: z.string().max(40),
    cn: z.string().max(253),
    san: z.array(z.string().max(260)).max(NOMS_MAX),
    algo: z.string().max(20),
    empreinteSpki: Empreinte,
  }).nullable().default(null),
  demandeAdExpiree: z.object({ empreinteSpki: Empreinte, cn: z.string().max(253), expiree: z.string().max(40) }).nullable().default(null),
  autorites: z.array(Resume).max(AUTORITES_MAX).default([]),
  confirmation: Confirmation.nullable().default(null),
});
type EtatFichier = z.infer<typeof EtatFichier>;

// PEM : texte seulement, tailles bornées ici (corps JSON) puis par verif.mjs (64 Kio certificat + chaîne, 16 Kio clé).
const Depot = z.object({
  certificat: z.string().min(1).max(70_000),
  chaine: z.string().max(70_000).optional(),
  cle: z.string().min(1).max(17_000),
  confirmeEmetteur: z.boolean().optional(),
  confirmeBascule: z.boolean().optional(),
}).strict();
// Parcours AD : un seul fichier, en base64 (64 Kio une fois décodé), reconnu au contenu.
const Fichier = z.string().min(4).max(87_400).regex(/^[A-Za-z0-9+/]+={0,2}$/);
const AnalyseAdCorps = z.object({ fichier: Fichier }).strict();
const DepotAd = z.object({
  fichier: Fichier,
  confirmeEmetteur: z.boolean().optional(),
  confirmeBascule: z.boolean().optional(),
  // Toujours un clic explicite « Installer » après la boîte de confirmation (décision du 2026-11-30).
  confirmeInstallation: z.literal(true),
}).strict();
const Noms = z.object({ cn: z.string().max(253), san: z.array(z.string().max(253)).max(NOMS_MAX) }).strict();
// ECDSA P-256 : pris en charge par root, caché ici (décision du 2026-11-30).
const DemandeAd = Noms.extend({ algo: z.enum(["rsa3072", "rsa2048"]) }).strict();
// Annulation : confirmation explicite (l'AD a peut-être déjà signé ; son certificat ne pourra plus être installé).
const Annulation = z.object({ confirmeAnnulation: z.literal(true) }).strict();
const Interne = z.object({ confirmeBascule: z.literal(true) }).strict();
const AjoutAutorite = z.object({ fichier: Fichier, empreinte: Empreinte, confirmeAutorite: z.literal(true) }).strict();
const RetraitAutorite = z.object({ confirmeAutorite: z.literal(true) }).strict();
const ParamEmpreinte = z.object({ empreinte: z.string().regex(/^[0-9a-fA-F]{64}$/) }).strict();

let racinesCache: string[] | null = null;
function racines(): string[] {
  if (!racinesCache) {
    try {
      racinesCache = getCACertificates("system");
    } catch {
      racinesCache = [];
    }
  }
  return racinesCache;
}

/** Lecture bornée d'un fichier de l'état (écrit par root) : jamais un lien, 64 Kio au plus. */
function lireBorne(p: string): Buffer | null {
  let fd: number;
  try {
    fd = openSync(p, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch {
    return null;
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > ETAT_MAX) return null;
    const buf = Buffer.alloc(st.size);
    let n = 0;
    while (n < buf.length) {
      const r = readSync(fd, buf, n, buf.length - n, null);
      if (r === 0) break;
      n += r;
    }
    return buf.subarray(0, n);
  } finally {
    closeSync(fd);
  }
}

function lireEtatCertificat(dir: string): EtatFichier | null {
  const b = lireBorne(join(dir, "etat.json"));
  if (!b) return null;
  try {
    const r = EtatFichier.safeParse(JSON.parse(b.toString("utf8")));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

/** Demande à l'AD publiée par root (demande-ad.csr, root:vaeom 0640) : un seul bloc CERTIFICATE REQUEST, sinon null. */
function lireCsr(dir: string): string | null {
  const b = lireBorne(join(dir, "demande-ad.csr"));
  if (!b || b.length > 16 * 1024) return null;
  try {
    const { blocs } = blocsPem(b.toString("utf8"), "demande");
    return blocs.length === 1 && blocs[0]!.type === "CERTIFICATE REQUEST" && !blocs[0]!.entetes ? b.toString("utf8") : null;
  } catch {
    return null;
  }
}

/** Autorités de l'entreprise enregistrées (autorites.pem, écrit par root), revérifiées à la lecture. */
function lireAutoritesPem(dir: string): X509Certificate[] {
  const b = lireBorne(join(dir, "autorites.pem"));
  if (!b) return [];
  try {
    return lireAutorites(b.toString("utf8")).valides;
  } catch {
    return [];
  }
}

/** Zone d'attente utilisable par ce processus : dossier réel (pas un lien), inscriptible. Sinon le composant root est absent. */
function attenteDisponible(attente: string): boolean {
  try {
    const st = lstatSync(attente);
    if (!st.isDirectory()) return false;
    accessSync(attente, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Restes d'une demande abandonnée (jamais prise en charge depuis plus de 10 minutes) : les trois noms fixes sont effacés
 * avant un nouveau dépôt. lstat d'abord (jamais suivi) ; un vrai dossier est effacé récursivement, tout le reste
 * (fichier, lien) est effacé lui-même.
 */
function viderRestes(attente: string) {
  for (const nom of [F_CERT, F_CLE, F_DEMANDE]) {
    const p = join(attente, nom);
    let st;
    try {
      st = lstatSync(p);
    } catch {
      continue;
    }
    if (st.isDirectory()) rmSync(p, { recursive: true, force: true });
    else rmSync(p, { force: true });
  }
}

/** Écriture d'un nom fixe : fichier temporaire exclusif (0600), puis renommage atomique. */
function deposer(attente: string, nom: string, contenu: string) {
  const tmp = join(attente, `.${nom}.${randomBytes(6).toString("hex")}`);
  writeFileSync(tmp, contenu, { mode: 0o600, flag: "wx" });
  try {
    renameSync(tmp, join(attente, nom));
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

const detailCert = (r: { empreinte: string; sujet: string; emetteur: string; debut: string; fin: string }) =>
  `empreinte=${r.empreinte} ; sujet=${r.sujet.slice(0, 120)} ; émetteur=${r.emetteur.slice(0, 120)} ; du ${r.debut.slice(0, 10)} au ${r.fin.slice(0, 10)}`;
const LIBELLE_TYPE: Record<(typeof TYPES)[number], string> = {
  installer: "", installer_ad: "certificat de l'AD", creer_demande_ad: "demande à l'AD", annuler_demande_ad: "annulation de la demande à l'AD",
  interne: "passage au certificat local", autorite: "autorité de l'entreprise",
};
const sansDeuxPoints = (e: string) => e.replaceAll(":", "").toLowerCase();

export async function certRoutes(app: FastifyInstance, db: Db, cfg: Config) {
  const dir = cfg.CERTS_DIR;
  const attente = join(dir, "attente");
  const domaine = new URL(cfg.PUBLIC_ORIGIN).hostname.toLowerCase().replace(/^\[|\]$/g, "");

  /**
   * Résultats du composant root recopiés UNE fois dans le journal d'audit : résultat d'une demande (au nom de
   * l'administrateur qui l'a déposée), et expiration d'une demande à l'AD (au nom du système, ADR-010 § 7).
   */
  const synchroniser = (etat: EtatFichier | null) => {
    if (etat?.demandeAdExpiree && getSetting(db, "certificat_expiree_auditee") !== etat.demandeAdExpiree.empreinteSpki) {
      audit(db, null, "certificat.demande_expiree", `CN=${etat.demandeAdExpiree.cn} ; empreinte de la clé=${etat.demandeAdExpiree.empreinteSpki} ; clé effacée par le serveur après 30 jours`, null);
      setSetting(db, "certificat_expiree_auditee", etat.demandeAdExpiree.empreinteSpki);
    }
    if (!etat?.id || !FINAUX.has(etat.etat)) return;
    const cle = `${etat.id}:${etat.etat}`;
    if (getSetting(db, "certificat_audite") === cle) return;
    let actor: string | null = null;
    try {
      const d = JSON.parse(getSetting(db, "certificat_demande") ?? "null") as { id?: unknown; actor?: unknown } | null;
      if (d && d.id === etat.id && typeof d.actor === "string") actor = d.actor;
    } catch {
      actor = null;
    }
    const demande = etat.etat === "demande_creee" && etat.demandeAd ? `CN=${etat.demandeAd.cn} ; SAN=${etat.demandeAd.san.join(", ")} ; clé=${etat.demandeAd.algo} ; empreinte de la clé=${etat.demandeAd.empreinteSpki}` : null;
    const detail = [LIBELLE_TYPE[etat.type] || null, demande, etat.certificat ? detailCert(etat.certificat) : null, etat.raison ? `raison : ${etat.raison}` : null].filter(Boolean).join(" ; ");
    audit(db, null, `certificat.${etat.etat}`, detail, actor);
    setSetting(db, "certificat_audite", cle);
  };

  const nomsProposes = (etat: EtatFichier | null) => ({ cn: domaine, san: [domaine, ...(etat?.actuel?.aliases ?? []).filter((a) => a !== domaine)].slice(0, NOMS_MAX) });

  const etatPublic = (): CertificatEtatPublic => {
    const composant = attenteDisponible(attente);
    const etat = composant ? lireEtatCertificat(dir) : null;
    synchroniser(etat);
    let attenteDepuis: string | null = null;
    if (composant) {
      try {
        attenteDepuis = lstatSync(join(attente, F_DEMANDE)).mtime.toISOString();
      } catch {
        attenteDepuis = null;
      }
    }
    // Délais bornés : un « en_cours » ou une demande sans nouvelle depuis plus de 10 minutes ne bloque plus rien.
    const demandeAbandonnee = attenteDepuis !== null && perime(attenteDepuis);
    const interrompu = (etat?.etat === "en_cours" && perime(etat.maj)) || demandeAbandonnee;
    const composantVersion = etat?.composantVersion ?? VERSION_ADR008;
    const d = etat?.demandeAd ?? null;
    return {
      composant, composantVersion, adDisponible: composant && composantVersion >= VERSION_AD,
      attente: attenteDepuis !== null && !demandeAbandonnee, attenteDepuis, interrompu, domaine,
      etat: etat ? { etat: etat.etat, type: etat.type, id: etat.id, maj: etat.maj, raison: etat.raison, avertissements: etat.avertissements, certificat: etat.certificat, actuel: etat.actuel } : null,
      demandeAd: d ? { creee: d.creee, expire: d.expire, cn: d.cn, san: d.san, algo: d.algo, empreinteSpki: d.empreinteSpki, pem: lireCsr(dir) } : null,
      autorites: etat?.autorites ?? [],
      nomsProposes: nomsProposes(etat),
      confirmation: etat?.confirmation ?? null,
    };
  };

  const analyse = (b: z.infer<typeof Depot>, etat: EtatFichier | null): Analyse =>
    analyser({
      certificat: b.certificat,
      chaine: b.chaine ?? "",
      cle: b.cle,
      domaine,
      aliases: etat?.actuel?.aliases ?? [],
      actuel: etat?.actuel ? { mode: etat.actuel.mode, emetteur: etat.actuel.mode === "fichiers" ? (etat.actuel.certificat?.emetteur ?? null) : null } : null,
      confirmations: { emetteur: b.confirmeEmetteur === true, bascule: b.confirmeBascule === true },
      racines: racines(),
    });

  // Jamais la chaîne normalisée ni la clé dans une réponse : seulement ce qui s'affiche.
  const publier = (a: Analyse): CertificatAnalyse => ({
    ok: a.ok, erreurs: a.erreurs, avertissements: a.avertissements, resume: a.resume, chaine: a.chaine,
    changementEmetteur: a.changementEmetteur, bascule: a.bascule,
  });

  /** Contrôles communs avant tout dépôt dans la zone d'attente : composant prêt (et assez récent), aucune demande en cours. */
  const avantDepot = (exigeAd: boolean) => {
    if (!attenteDisponible(attente)) throw new HttpError(412, "Composant d'installation absent : relancer deploy/install.sh sur le serveur (voir la documentation)");
    const etat = lireEtatCertificat(dir);
    if (!etat?.actuel) throw new HttpError(412, "Composant d'installation pas encore prêt : état du certificat en place inconnu");
    if (exigeAd && (etat.composantVersion ?? VERSION_ADR008) < VERSION_AD) throw new HttpError(412, "Fonction indisponible : relancez « sudo bash install.sh » sur le serveur pour l'activer");
    const pub = etatPublic();
    if ((etat.etat === "en_cours" && !perime(etat.maj)) || pub.attente) throw new HttpError(409, "Une demande est déjà en cours de traitement");
    return { etat, actuel: etat.actuel, pub };
  };

  // Instants des derniers dépôts (tous administrateurs confondus) : plafond global, vérifié côté serveur (S-48).
  const depots: number[] = [];

  /** Dépôt : fichiers éventuels d'abord, la demande EN DERNIER (son apparition déclenche vaeom-certs.path). */
  const deposerDemande = (req: FastifyRequest, pub: CertificatEtatPublic, corps: Record<string, unknown>, fichiers: { cert?: string; cle?: string } = {}) => {
    const maintenant = Date.now();
    while (depots.length && maintenant - depots[0]! >= DEPOTS_FENETRE_MS) depots.shift();
    if (depots.length >= DEPOTS_MAX) {
      req.log.warn("certificat : plafond de demandes atteint (protection du composant root)");
      audit(db, req, "certificat.plafond", `${DEPOTS_MAX} demandes en 10 minutes au plus : demande refusée (protection du composant d'installation)`);
      throw new HttpError(429, `Trop de demandes de certificat en peu de temps (${DEPOTS_MAX} en 10 minutes au plus) : réessayez dans quelques minutes`);
    }
    depots.push(maintenant);
    const id = randomBytes(24).toString("base64url");
    if (pub.attenteDepuis !== null) viderRestes(attente); // demande abandonnée (plus de 10 minutes) : remplacée
    if (fichiers.cert) deposer(attente, F_CERT, fichiers.cert);
    if (fichiers.cle) deposer(attente, F_CLE, fichiers.cle);
    deposer(attente, F_DEMANDE, JSON.stringify({ ...corps, id, at: new Date().toISOString() }));
    setSetting(db, "certificat_demande", JSON.stringify({ id, actor: req.user!.username }));
  };

  /** Noms d'une demande à l'AD : forme normalisée, erreur bloquante, avertissements (« ce nom ne mène peut-être pas ici »). */
  const verifierNoms = (b: z.infer<typeof Noms>, etat: EtatFichier | null): CertNoms => {
    try {
      const n = validerNoms(b, domaine);
      const connus = new Set(nomsProposes(etat).san);
      const avertissements = n.san.filter((e) => !connus.has(e.valeur)).map((e) => `« ${e.valeur} » : ce nom ne mène peut-être pas à ce serveur (ce n'est ni l'adresse officielle, ni une autre adresse de l'installation)`);
      return { cn: n.cn, san: n.san.map((e) => e.valeur), erreur: null, avertissements };
    } catch (e) {
      if (e instanceof ErreurCert) return { cn: b.cn, san: b.san, erreur: e.message, avertissements: [] };
      throw e;
    }
  };

  /** Fichier rendu par l'AD CS : reconnu (V2), puis analysé comme root le fera (appariement, chaîne, noms, dates). */
  const analyseAd = (req: FastifyRequest, fichier: string, conf: { emetteur?: boolean; bascule?: boolean }): { r: Reconnu; a: AnalyseAd | null; publie: CertificatAnalyseAd } => {
    const etat = attenteDisponible(attente) ? lireEtatCertificat(dir) : null;
    const r = reconnaitre(Buffer.from(fichier, "base64"));
    const base: CertificatAnalyseAd = {
      ok: false, erreurs: r.raison ? [r.raison] : [], avertissements: [], resume: null, chaine: [], changementEmetteur: false, bascule: false,
      genre: r.genre, format: r.format, nbCertificats: r.nb, correspond: false, chaineComplete: false, autoriteUtilisee: false, algoCle: null, autoritesDuFichier: [],
    };
    if (r.genre === "cle" || r.genre === "pfx") {
      // Rien n'est gardé ni journalisé du fichier : seulement le fait.
      req.log.warn({ genre: r.genre }, "certificat : fichier contenant une clé privée refusé (non enregistré)");
      audit(db, req, "certificat.cle_refusee", r.genre === "pfx" ? "fichier PFX (contient une clé privée) refusé, non enregistré" : "clé privée refusée, non enregistrée");
      return { r, a: null, publie: base };
    }
    if (!r.pem || (r.genre !== "certificat" && r.genre !== "chaine" && r.genre !== "autorite")) return { r, a: null, publie: base };
    const a = analyserAd({
      certificat: r.pem,
      spkiAttente: etat?.demandeAd?.empreinteSpki ?? null,
      spkiEnService: etat?.actuel?.empreinteSpki ?? null,
      autorites: lireAutoritesPem(dir).map((x) => x.toString()),
      domaine,
      aliases: etat?.actuel?.aliases ?? [],
      actuel: etat?.actuel ? { mode: etat.actuel.mode, emetteur: etat.actuel.mode === "fichiers" ? (etat.actuel.certificat?.emetteur ?? null) : null } : null,
      confirmations: { emetteur: conf.emetteur === true, bascule: conf.bascule === true },
    });
    const autoriteSeule = r.genre === "autorite";
    return {
      r, a, publie: {
        ...base, ok: a.ok && !autoriteSeule, erreurs: autoriteSeule ? [] : a.erreurs, avertissements: autoriteSeule ? [] : a.avertissements,
        resume: a.resume, chaine: a.chaine, changementEmetteur: a.changementEmetteur, bascule: a.bascule, correspond: a.correspond,
        chaineComplete: a.chaineComplete, autoriteUtilisee: a.autoriteUtilisee, algoCle: a.algoCle, autoritesDuFichier: a.autoritesDuFichier,
      },
    };
  };

  app.get("/api/admin/certificat", { config: { role: "admin" } }, async () => etatPublic());

  // Aperçu : rien n'est écrit, rien n'est journalisé (la clé n'est gardée nulle part).
  app.post("/api/admin/certificat/analyse", { bodyLimit: 200 * 1024, config: { role: "admin", rateLimit: { max: 30, timeWindow: "10 minutes" } } }, async (req) => {
    const b = parse(Depot, req.body);
    const etat = attenteDisponible(attente) ? lireEtatCertificat(dir) : null;
    return publier(analyse(b, etat));
  });

  app.post("/api/admin/certificat", { bodyLimit: 200 * 1024, config: { role: "admin", rateLimit: { max: 10, timeWindow: "1 hour" } } }, async (req) => {
    const b = parse(Depot, req.body);
    const { etat, actuel, pub } = avantDepot(false);
    const a = analyse(b, etat);
    if (!a.ok || !a.resume || !a.fullchain || !a.cle) throw new HttpError(400, `Certificat refusé : ${a.erreurs.join(" ; ")}`);
    // Format ADR-008 (sans type) : compris aussi par un composant root antérieur.
    deposerDemande(req, pub, { empreinte: a.resume.empreinte, confirmeEmetteur: b.confirmeEmetteur === true, confirmeBascule: b.confirmeBascule === true }, { cert: a.fullchain, cle: a.cle });
    const drapeaux = [a.changementEmetteur ? "autre émetteur confirmé" : null, a.bascule ? `passage du mode ${actuel.mode} au certificat fourni confirmé` : null].filter(Boolean).join(", ");
    audit(db, req, "certificat.depose", `${detailCert(a.resume)}${drapeaux ? ` ; ${drapeaux}` : ""}`);
    return etatPublic();
  });

  // ── Mode local (autorité interne de Caddy) ──
  app.post("/api/admin/certificat/interne", { config: { role: "admin", rateLimit: { max: 5, timeWindow: "1 hour" } } }, async (req) => {
    parse(Interne, req.body);
    const { actuel, pub } = avantDepot(true);
    if (actuel.mode === "internal") throw new HttpError(409, "Le certificat local est déjà utilisé");
    deposerDemande(req, pub, { type: "interne", confirmeBascule: true });
    audit(db, req, "certificat.mode_local_demande", `passage du mode ${actuel.mode} au certificat local (autorité interne de Caddy) confirmé`);
    return etatPublic();
  });

  // ── Demande à l'AD CS ──
  app.post("/api/admin/certificat/demande-ad/verifier", { config: { role: "admin", rateLimit: { max: 120, timeWindow: "10 minutes" } } }, async (req) => {
    const b = parse(Noms, req.body);
    return verifierNoms(b, attenteDisponible(attente) ? lireEtatCertificat(dir) : null);
  });

  app.post("/api/admin/certificat/demande-ad", { config: { role: "admin", rateLimit: { max: 5, timeWindow: "1 hour" } } }, async (req) => {
    const b = parse(DemandeAd, req.body);
    const { etat, pub } = avantDepot(true);
    if (etat.demandeAd) throw new HttpError(409, "Une demande à l'AD est déjà en attente : l'annuler d'abord");
    const n = verifierNoms(b, etat);
    if (n.erreur) throw new HttpError(400, n.erreur);
    deposerDemande(req, pub, { type: "creer_demande_ad", algo: b.algo, cn: n.cn, san: n.san });
    audit(db, req, "certificat.demande_ad", `CN=${n.cn} ; SAN=${n.san.join(", ")} ; clé=${b.algo}${n.avertissements.length ? ` ; avertissements : ${n.avertissements.join(" | ")}` : ""}`);
    return etatPublic();
  });

  app.delete("/api/admin/certificat/demande-ad", { config: { role: "admin", rateLimit: { max: 5, timeWindow: "1 hour" } } }, async (req) => {
    parse(Annulation, req.body);
    const { etat, pub } = avantDepot(true);
    if (!etat.demandeAd) throw new HttpError(404, "Aucune demande à l'AD en attente");
    deposerDemande(req, pub, { type: "annuler_demande_ad", empreinteSpki: etat.demandeAd.empreinteSpki });
    audit(db, req, "certificat.demande_annulation", `CN=${etat.demandeAd.cn} ; empreinte de la clé=${etat.demandeAd.empreinteSpki}`);
    return etatPublic();
  });

  app.get("/api/admin/certificat/demande-ad.csr", { config: { role: "admin" } }, async (req, reply) => {
    const etat = attenteDisponible(attente) ? lireEtatCertificat(dir) : null;
    const csr = etat?.demandeAd ? lireCsr(dir) : null;
    if (!etat?.demandeAd || !csr) throw new HttpError(404, "Aucune demande à l'AD en attente");
    audit(db, req, "certificat.demande_telechargee", `CN=${etat.demandeAd.cn} ; empreinte de la clé=${etat.demandeAd.empreinteSpki}`);
    const nom = etat.demandeAd.cn.replace(/[^a-z0-9.-]/g, "_").slice(0, 80);
    return reply.type("text/plain; charset=utf-8").header("Content-Disposition", `attachment; filename="demande-${nom}.csr"`).send(csr);
  });

  app.post("/api/admin/certificat/ad/analyse", { bodyLimit: 120 * 1024, config: { role: "admin", rateLimit: { max: 30, timeWindow: "10 minutes" } } }, async (req) => {
    const b = parse(AnalyseAdCorps, req.body);
    return analyseAd(req, b.fichier, {}).publie;
  });

  app.post("/api/admin/certificat/ad", { bodyLimit: 120 * 1024, config: { role: "admin", rateLimit: { max: 10, timeWindow: "1 hour" } } }, async (req) => {
    const b = parse(DepotAd, req.body);
    const { etat, actuel, pub } = avantDepot(true);
    if (!etat.demandeAd) throw new HttpError(409, "Aucune demande à l'AD en attente : la créer d'abord");
    const { r, a } = analyseAd(req, b.fichier, { emetteur: b.confirmeEmetteur, bascule: b.confirmeBascule });
    if (r.genre === "cle" || r.genre === "pfx") throw new HttpError(400, "Fichier refusé : il contient une clé privée. Ne l'envoyez jamais ; déposez le fichier .p7b ou .cer rendu par l'AD CS");
    if (!a || !r.pem || r.genre === "autorite") throw new HttpError(400, `Fichier refusé : ${r.genre === "demande" ? "ceci est votre demande, pas le certificat" : r.genre === "autorite" ? "ceci est une autorité, pas le certificat du serveur" : (r.raison ?? "fichier non reconnu")}`);
    if (!a.ok || !a.resume) throw new HttpError(400, `Certificat refusé : ${a.erreurs.join(" ; ")}`);
    // Certificats seulement (reconstruits depuis le DER), AUCUNE clé ; root complète la chaîne et revalide tout.
    deposerDemande(req, pub, { type: "installer_ad", empreinte: a.resume.empreinte, confirmeEmetteur: b.confirmeEmetteur === true, confirmeBascule: b.confirmeBascule === true }, { cert: r.pem });
    const drapeaux = [a.changementEmetteur ? "autre émetteur confirmé" : null, a.bascule ? `passage du mode ${actuel.mode} au certificat de l'AD confirmé` : null, a.autoriteUtilisee ? "chaîne complétée par l'autorité enregistrée" : null].filter(Boolean).join(", ");
    audit(db, req, "certificat.ad_depose", `${detailCert(a.resume)} ; empreinte de la clé=${etat.demandeAd.empreinteSpki}${drapeaux ? ` ; ${drapeaux}` : ""}`);
    return etatPublic();
  });

  // ── Autorités de l'entreprise : action explicite, confirmée (empreinte comparée hors bande), journalisée ──
  app.post("/api/admin/certificat/autorites", { bodyLimit: 120 * 1024, config: { role: "admin", rateLimit: { max: 10, timeWindow: "1 hour" } } }, async (req) => {
    const b = parse(AjoutAutorite, req.body);
    const { etat, pub } = avantDepot(true);
    const r = reconnaitre(Buffer.from(b.fichier, "base64"));
    if (r.genre === "cle" || r.genre === "pfx") {
      audit(db, req, "certificat.cle_refusee", "clé privée refusée (ajout d'autorité), non enregistrée");
      throw new HttpError(400, "Fichier refusé : il contient une clé privée");
    }
    let x: X509Certificate | undefined;
    try {
      x = r.pem ? blocsPem(r.pem, "autorité").blocs.map((bl) => new X509Certificate(bl.der)).find((c) => c.fingerprint256 === b.empreinte) : undefined;
    } catch {
      x = undefined;
    }
    if (!x) throw new HttpError(400, "Autorité introuvable dans ce fichier (empreinte différente)");
    const raisons = verifierAutorite(x);
    if (raisons.length) throw new HttpError(400, `Autorité refusée : ${raisons.join(" ; ")}`);
    const empreinte = x.fingerprint256;
    if (etat.autorites.some((a) => a.empreinte === empreinte)) throw new HttpError(409, "Autorité déjà enregistrée");
    if (etat.autorites.length >= AUTORITES_MAX) throw new HttpError(409, `${AUTORITES_MAX} autorités au plus : en retirer une d'abord`);
    deposerDemande(req, pub, { type: "autorite", action: "ajouter", empreinte, confirmeAutorite: true }, { cert: x.toString() });
    audit(db, req, "certificat.autorite_demande", `ajout ; empreinte=${empreinte} ; sujet=${x.subject.split("\n").join(", ").slice(0, 200)} ; empreinte comparée et confirmée`);
    return etatPublic();
  });

  app.delete("/api/admin/certificat/autorites/:empreinte", { config: { role: "admin", rateLimit: { max: 10, timeWindow: "1 hour" } } }, async (req) => {
    const p = parse(ParamEmpreinte, req.params);
    parse(RetraitAutorite, req.body);
    const { etat, pub } = avantDepot(true);
    const a = etat.autorites.find((x) => sansDeuxPoints(x.empreinte) === p.empreinte.toLowerCase());
    if (!a) throw new HttpError(404, "Autorité inconnue");
    deposerDemande(req, pub, { type: "autorite", action: "retirer", empreinte: a.empreinte, confirmeAutorite: true });
    audit(db, req, "certificat.autorite_demande", `retrait ; empreinte=${a.empreinte} ; sujet=${a.sujet.slice(0, 200)}`);
    return etatPublic();
  });

  app.get("/api/admin/certificat/autorites/:empreinte/fichier", { config: { role: "admin" } }, async (req, reply) => {
    const p = parse(ParamEmpreinte, req.params);
    const x = lireAutoritesPem(dir).find((c) => sansDeuxPoints(c.fingerprint256) === p.empreinte.toLowerCase());
    if (!x) throw new HttpError(404, "Autorité inconnue");
    return reply.type("application/x-x509-ca-cert").header("Content-Disposition", "attachment; filename=\"autorite-entreprise.crt\"").send(x.toString());
  });

  // Résultat recopié au journal même si personne n'ouvre la page (une lecture de fichier par minute au plus).
  const minuteur = setInterval(() => {
    try {
      if (attenteDisponible(attente)) synchroniser(lireEtatCertificat(dir));
    } catch (e) {
      app.log.warn({ err: e instanceof Error ? e.message : String(e) }, "état du certificat illisible");
    }
  }, 60_000);
  minuteur.unref();
  app.addHook("onClose", async () => clearInterval(minuteur));
}
