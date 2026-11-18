# Exceptions de sécurité acceptées

> Toute exception a une date de revue. Une exception expirée bloque la release.

| Date | Élément | Constat | Justification | Revue |
|---|---|---|---|---|
| 2026-11-18 | `picomatch` ≤ 4.0.7 (GHSA-fc5q-39xc-vjpf, ReDoS) | Dépendance de **développement** uniquement (vite, vitest) ; aucune version corrigée publiée | Jamais embarquée dans les images (bundle esbuild/Vite) ; les motifs glob viennent du dépôt, pas d'un utilisateur. `npm audit --omit=dev` reste bloquant en CI | 2026-12-18 ou dès qu'un correctif sort |
| 2026-11-18 | `@fastify/static` 10.1.11 installé avant le délai de 14 jours | Corrige `glob` (GHSA, contournement d'annulation) en production | Correctif de sécurité prioritaire sur la règle de délai | — |
