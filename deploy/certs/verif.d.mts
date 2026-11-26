// Types de deploy/certs/verif.mjs pour l'application (TypeScript). Non installé sur le serveur.
export declare const LIMITES: Readonly<{ certificats: number; nbCertificats: number; cle: number; demande: number }>;
export declare const VALIDITE_MIN_JOURS: number;
export declare const AVERTIR_JOURS: number;
export declare const CERT_FILE: string;
export declare const KEY_FILE: string;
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

export declare function blocsPem(texte: string, nom: string): { blocs: { type: string; der: Buffer; entetes: boolean }[]; horsBlocs: boolean };
export declare function resumer(x: import("node:crypto").X509Certificate): ResumeCert;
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
export declare function lireDemande(brut: Buffer | string): { id: string; at: string; empreinte: string; confirmeEmetteur: boolean; confirmeBascule: boolean };
export declare function lireCaddyEnv(texte: string): { domaine: string; aliases: string[]; tls: string; tlsKey: string; mode: ModeTls };
export declare function caddyEnvFichiers(texte: string): string;
export declare const PERIME_MS: number;
export declare function perime(instant: string | null | undefined, maintenant?: number): boolean;
export declare function lireManifeste(brut: Buffer | string | null, id: string | null): { avaitFichiers: boolean; envChange: boolean } | null;
export declare function planReprise(
  etat: { etat?: unknown; id?: unknown } | null,
  manifeste: Buffer | string | null,
): { id: string | null; restaurer: { avaitFichiers: boolean; envChange: boolean } | null; raison: string } | null;
