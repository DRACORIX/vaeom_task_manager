// Types de deploy/certs/vaeom-certs.mjs pour les tests (TypeScript). Seul ce qui est exporté pour les tests est décrit.
export declare function effacerEntree(chemin: string): boolean;
export declare function attendus(demande: { type: string; action?: string }): { cert: boolean; cle: boolean };
