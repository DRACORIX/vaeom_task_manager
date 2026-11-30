// Types de deploy/certs/vaeom-certs.mjs pour les tests (TypeScript). Seul ce qui est exporté pour les tests est décrit.
export declare function effacerEntree(chemin: string): boolean;
export declare function attendus(demande: { type: string; action?: string }): { cert: boolean; cle: boolean };
export declare function viderZone(chemin: (nom: string) => string): void;
export declare function restesAtomiques(noms: unknown[]): string[];
export declare function lireCleAttente(brut: Buffer | string): import("node:crypto").KeyObject | null;
export declare function fichiersFournisAEffacer(mode: string | undefined, certPresent: boolean, clePresente: boolean): boolean;
