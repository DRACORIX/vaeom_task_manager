import { randomBytes } from "node:crypto";
import { accessSync, closeSync, constants, fstatSync, lstatSync, openSync, readSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getCACertificates } from "node:tls";
import type { FastifyInstance } from "fastify";
import type { CertificatEtat, CertificatAnalyse } from "@vaeom/shared";
import { z } from "zod";
import { analyser, perime, type Analyse } from "../../../deploy/certs/verif.mjs";
import { audit } from "./audit.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { HttpError, parse } from "./http.js";
import { getSetting, setSetting } from "./settings.js";

/**
 * Certificat TLS déposé depuis l'administration (ADR-008). L'application n'a AUCUNE autorité : elle pré-valide pour
 * l'affichage, écrit la demande dans la zone d'attente (noms fixes) et lit l'état écrit par le composant root
 * (vaeom-certs.service), qui revalide tout. La clé privée ne quitte jamais le serveur vers le navigateur, n'est jamais
 * journalisée ni enregistrée en base.
 */
const F_CERT = "fullchain.pem";
const F_CLE = "key.pem";
const F_DEMANDE = "demande.json";
const ETAT_MAX = 64 * 1024;
const FINAUX = new Set(["installe", "refuse", "retour_arriere", "echec_critique"]);

const Resume = z.object({
  sujet: z.string().max(600),
  san: z.array(z.string().max(300)).max(60),
  emetteur: z.string().max(600),
  debut: z.string().max(40),
  fin: z.string().max(40),
  empreinte: z.string().max(120),
  serie: z.string().max(100),
});
const EtatFichier = z.object({
  etat: z.enum(["aucune", "en_cours", "installe", "refuse", "retour_arriere", "echec_critique"]),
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
    releve: z.string().max(40),
  }).nullable(),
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

export function lireEtatCertificat(dir: string): EtatFichier | null {
  const b = lireBorne(join(dir, "etat.json"));
  if (!b) return null;
  try {
    const r = EtatFichier.safeParse(JSON.parse(b.toString("utf8")));
    return r.success ? r.data : null;
  } catch {
    return null;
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

export async function certRoutes(app: FastifyInstance, db: Db, cfg: Config) {
  const dir = cfg.CERTS_DIR;
  const attente = join(dir, "attente");
  const domaine = new URL(cfg.PUBLIC_ORIGIN).hostname.toLowerCase();

  /** Résultat du composant root recopié UNE fois dans le journal d'audit (au nom de l'administrateur qui a déposé). */
  const synchroniser = (etat: EtatFichier | null) => {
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
    const detail = [etat.certificat ? detailCert(etat.certificat) : null, etat.raison ? `raison : ${etat.raison}` : null].filter(Boolean).join(" ; ");
    audit(db, null, `certificat.${etat.etat}`, detail, actor);
    setSetting(db, "certificat_audite", cle);
  };

  const etatPublic = (): CertificatEtat => {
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
    return { composant, attente: attenteDepuis !== null && !demandeAbandonnee, attenteDepuis, interrompu, etat, domaine };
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

  app.get("/api/admin/certificat", { config: { role: "admin" } }, async () => etatPublic());

  // Aperçu : rien n'est écrit, rien n'est journalisé (la clé n'est gardée nulle part).
  app.post("/api/admin/certificat/analyse", { bodyLimit: 200 * 1024, config: { role: "admin", rateLimit: { max: 30, timeWindow: "10 minutes" } } }, async (req) => {
    const b = parse(Depot, req.body);
    const etat = attenteDisponible(attente) ? lireEtatCertificat(dir) : null;
    return publier(analyse(b, etat));
  });

  app.post("/api/admin/certificat", { bodyLimit: 200 * 1024, config: { role: "admin", rateLimit: { max: 10, timeWindow: "1 hour" } } }, async (req) => {
    const b = parse(Depot, req.body);
    if (!attenteDisponible(attente)) throw new HttpError(412, "Composant d'installation absent : relancer deploy/install.sh sur le serveur (voir la documentation)");
    const etat = lireEtatCertificat(dir);
    if (!etat?.actuel) throw new HttpError(412, "Composant d'installation pas encore prêt : état du certificat en place inconnu");
    const pub = etatPublic();
    if ((etat.etat === "en_cours" && !perime(etat.maj)) || pub.attente) throw new HttpError(409, "Une demande est déjà en cours de traitement");
    const a = analyse(b, etat);
    if (!a.ok || !a.resume || !a.fullchain || !a.cle) throw new HttpError(400, `Certificat refusé : ${a.erreurs.join(" ; ")}`);
    const id = randomBytes(24).toString("base64url");
    if (pub.attenteDepuis !== null) viderRestes(attente); // demande abandonnée (plus de 10 minutes) : remplacée
    // Certificat et clé d'abord, la demande EN DERNIER (son apparition déclenche vaeom-certs.path).
    deposer(attente, F_CERT, a.fullchain);
    deposer(attente, F_CLE, a.cle);
    const demande = { id, at: new Date().toISOString(), empreinte: a.resume.empreinte, confirmeEmetteur: b.confirmeEmetteur === true, confirmeBascule: b.confirmeBascule === true };
    deposer(attente, F_DEMANDE, JSON.stringify(demande));
    setSetting(db, "certificat_demande", JSON.stringify({ id, actor: req.user!.username }));
    const drapeaux = [a.changementEmetteur ? "autre émetteur confirmé" : null, a.bascule ? `passage du mode ${etat.actuel.mode} au certificat fourni confirmé` : null].filter(Boolean).join(", ");
    audit(db, req, "certificat.depose", `${detailCert(a.resume)}${drapeaux ? ` ; ${drapeaux}` : ""}`);
    return etatPublic();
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
