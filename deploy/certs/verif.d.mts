// Types de deploy/certs/verif.mjs pour l'application (TypeScript). Non installé sur le serveur.
import type { KeyObject, X509Certificate } from "node:crypto";

export declare const LIMITES: Readonly<{ certificats: number; nbCertificats: number; cle: number; demande: number }>;
export declare const COMPOSANT_VERSION: number;
export declare const AUTORITES_MAX: number;
export declare const DEMANDE_AD_JOURS: number;
export declare const VALIDITE_MIN_JOURS: number;
export declare const AVERTIR_JOURS: number;
export declare const CERT_FILE: string;
export declare const KEY_FILE: string;
export declare const NOMS_MAX: number;
export declare const CN_MAX: number;
export declare const ALGOS_CLE: Readonly<Record<"rsa3072" | "rsa2048" | "p256", string>>;
export declare class ErreurCert extends Error {}

export type ModeTls = "fichiers" | "internal" | "letsencrypt" | "inconnu";
export type ResumeCert = { sujet: string; san: string[]; emetteur: string; debut: string; fin: string; empreinte: string; serie: string };
export type Analyse = {
  ok: boolean;
  erreurs: string[];
  avertissements: string[];
  resume: ResumeCert | null;
  chaine: ResumeCert[];
  /** Chaîne reconstruite et ordonnée (PEM), seulement si ok. */
  fullchain: string | null;
  /** Clé privée normalisée (PKCS#8, PEM), seulement si ok. */
  cle: string | null;
  changementEmetteur: boolean;
  bascule: boolean;
};
export type AnalyseAd = Analyse & {
  correspond: boolean;
  chaineComplete: boolean;
  autoriteUtilisee: boolean;
  algoCle: string | null;
  autoritesDuFichier: (ResumeCert & { enregistree: boolean; erreurs: string[] })[];
};
export type Nom = { type: "DNS" | "IP"; valeur: string };
export type Demande =
  | { type: "installer" | "installer_ad"; id: string; at: string; empreinte: string; confirmeEmetteur: boolean; confirmeBascule: boolean }
  | { type: "creer_demande_ad"; id: string; at: string; algo: "rsa3072" | "rsa2048" | "p256"; cn: string; san: Nom[] }
  | { type: "annuler_demande_ad"; id: string; at: string; empreinteSpki: string }
  | { type: "interne"; id: string; at: string; confirmeBascule: true }
  | { type: "autorite"; id: string; at: string; action: "ajouter" | "retirer"; empreinte: string; confirmeAutorite: true };
export type Tlv = { tag: number; debut: number; contenu: number; fin: number };

export declare function blocsPem(texte: string, nom: string): { blocs: { type: string; der: Buffer; entetes: boolean }[]; horsBlocs: boolean };
export declare function resumer(x: X509Certificate): ResumeCert;
export declare function modeTls(tls: string): ModeTls;
export declare function analyser(p: {
  certificat: string;
  chaine?: string;
  cle: string;
  domaine: string;
  aliases?: string[];
  maintenant?: Date;
  actuel?: { mode: string; emetteur: string | null } | null;
  confirmations?: { emetteur?: boolean; bascule?: boolean };
  racines?: string[];
}): Analyse;
export declare function analyserAd(p: {
  certificat: string;
  spkiAttente: string | null;
  spkiEnService?: string | null;
  autorites?: string[];
  domaine: string;
  aliases?: string[];
  maintenant?: Date;
  actuel?: { mode: string; emetteur: string | null } | null;
  confirmations?: { emetteur?: boolean; bascule?: boolean };
}): AnalyseAd;
export declare function decrireCle(k: KeyObject): string;
export declare function empreinteSpki(k: KeyObject): string;
export declare function signeCertificats(raw: Buffer): boolean | null;
export declare function verifierAutorite(x: X509Certificate, maintenant?: Date): string[];
export declare function lireAutorites(texte: string): { valides: X509Certificate[]; refusees: { empreinte?: string; raison: string }[] };
export declare function pemCertificats(xs: X509Certificate[]): string;
export declare function nomDns(n: unknown): boolean;
export declare function normaliserIp(n: unknown): string | null;
export declare function octetsIp(ip: string): Buffer;
export declare function ipInterdite(ip: string): boolean;
export declare function demandeExpiree(expire: unknown, maintenant?: number): boolean;
export declare function validerNoms(p: { cn: unknown; san: unknown }, domaine?: string): { cn: string; san: Nom[] };
export declare function derTlv(tag: number, contenu: Buffer): Buffer;
export declare function derOid(s: string): Buffer;
export declare function derLire(buf: Buffer, pos: number, fin: number): Tlv;
export declare function derEnfants(buf: Buffer, el: Tlv): Tlv[];
export declare function genererCle(algo: string): { privateKey: KeyObject; publicKey: KeyObject };
export declare function creerCsr(p: { privee: KeyObject; publique: KeyObject; cn: string; san: Nom[] }): { der: Buffer; pem: string; empreinteSpki: string };
export declare function lireDemande(brut: Buffer | string): Demande;
export declare function lireCaddyEnv(texte: string): { domaine: string; aliases: string[]; tls: string; tlsKey: string; mode: ModeTls };
export declare function caddyEnvFichiers(texte: string): string;
export declare function caddyEnvInterne(texte: string): string;
export declare const PERIME_MS: number;
export declare function perime(instant: string | null | undefined, maintenant?: number): boolean;
export declare function lireManifeste(brut: Buffer | string | null, id: string | null): { avaitFichiers: boolean; envChange: boolean } | null;
export declare function planReprise(
  etat: { etat?: unknown; id?: unknown } | null,
  manifeste: Buffer | string | null,
): { id: string | null; restaurer: { avaitFichiers: boolean; envChange: boolean } | null; raison: string } | null;
