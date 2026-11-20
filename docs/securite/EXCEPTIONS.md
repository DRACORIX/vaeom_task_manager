# Exceptions de sécurité acceptées

> Toute exception a une date de revue. Une exception expirée bloque la release.

| Date | Élément | Constat | Justification | Revue |
|---|---|---|---|---|
| 2026-11-18 | `picomatch` ≤ 4.0.7 (GHSA-fc5q-39xc-vjpf, ReDoS) | Dépendance de **développement** uniquement (vite, vitest) ; aucune version corrigée publiée | Jamais embarquée dans les images (bundle esbuild/Vite) ; les motifs glob viennent du dépôt, pas d'un utilisateur. `npm audit --omit=dev` reste bloquant en CI | 2026-12-18 ou dès qu'un correctif sort |
| 2026-11-18 | `@fastify/static` 10.1.11 installé avant le délai de 14 jours | Corrige `glob` (GHSA, contournement d'annulation) en production | Correctif de sécurité prioritaire sur la règle de délai | — |
| 2026-11-19 | Règles de composition du mot de passe (minuscule, majuscule, chiffre, symbole) | ASVS 5.0 V6.2 déconseille les règles de composition | Décision produit explicite (utilisateurs habitués à cette règle, indicateur en direct pour limiter la gêne). Longueur ≥ 12 conservée ; mêmes règles côté client et serveur (`@vaeom/shared`) | 2027-05-19 (avec l'ajout du contrôle des mots de passe compromis) |
| 2026-11-19 | Inscription libre depuis la page de connexion | Toute personne qui accède au serveur peut créer un compte « utilisateur » | Instance interne à l'entreprise. Atténuations : interrupteur admin (Utilisateurs → Inscription libre), 5 inscriptions / h / IP, contrôle d'Origin, rôle forcé à « utilisateur », journalisation `compte.inscription`. À fermer sur une instance exposée à Internet (tutoriel `comptes-utilisateurs.md`) | 2027-05-19 |
| 2026-11-19 | ZAP 10027 « Suspicious Comments » ignoré | Alerte informative déclenchée par le texte du wiki embarqué (mots « admin », « user »…) | Le bundle est minifié sans commentaires ; vérification : aucune donnée sensible dans les textes du wiki (relus, testés par `wiki.test.tsx`) | 2027-05-19 |
| 2026-11-20 | `golang:1.27.4-alpine` (compilation de cosign, image updater) publiée le 2026-11-16, avant le délai de 14 jours | Corrige CVE-2026-97054 (Go stdlib, HTTP/1 MaxBytesReader, HIGH) signalée par Trivy sur 1.27.3 | Correctif de sécurité prioritaire sur la règle de délai ; image officielle Docker, version épinglée | — |
