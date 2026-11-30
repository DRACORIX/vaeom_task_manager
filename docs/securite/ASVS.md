# ASVS 5.0 niveau 2 : exigences couvertes (socle v0.1)

> Statut : ✅ couvert et prouvé · 🟡 partiel · ⬜ à faire (lot indiqué). Preuve = test ou job CI.

| Chapitre | Exigence clé | Statut | Preuve / note |
|---|---|---|---|
| V1 Encodage et injection | Requêtes paramétrées, encodage de sortie (React) ; export CSV : formules neutralisées (`=`, `+`, `-`, `@`, tabulation, retour chariot en tête ; `=`, `+`, `-`, `@` après « , » ou « ; »), texte toujours entre guillemets RFC 4180 | ✅ | `csrf-injection.test.ts`, `xss.test.tsx`, `journal-export.test.ts` |
| V2 Validation | Validation positive côté serveur (Zod strict) | ✅ | `packages/shared`, tests 400 |
| V3 Sécurité web frontale | CSP, HSTS, cookies, anti-clickjacking | ✅ | `headers.test.ts` |
| V4 API | Contrôle d'accès par route, méthodes explicites | ✅ | `access.test.ts` |
| V6 Authentification | Longueur ≥ 12, verrouillage, limitation ; règles de composition par décision produit (voir `EXCEPTIONS.md`) | ✅ | `auth.test.ts`, `users.test.ts` |
| V6 Authentification | MFA (TOTP / WebAuthn) | ⬜ | Lot 2 |
| V6 Authentification | Contrôle contre mots de passe compromis | ⬜ | Lot 2 (liste locale, pas d'appel externe) |
| V7 Sessions | Jeton aléatoire, rotation, expiration absolue et d'inactivité, révocation | ✅ | `auth.test.ts` |
| V8 Autorisation | Refus par défaut, IDOR ; listes de contrôle (cocher : « modifier » ou personne attribuée ; contenu : « modifier » ; éléments rattachés à leur tâche) ; tâche d'équipe : annuler, supprimer celle d'un autre = bit 16, archiver, restaurer = bit 128 (ou la personne qui l'a archivée, si elle la voit encore), la sienne = « ajouter » ou le bit visé, archivée = lecture seule ; retour arrière d'un déplacement : copie serveur, propre à qui a déplacé ; séries récurrentes ; temps réel limité à qui voit l'objet ; export du journal et dépôt du certificat (administrateur seul) | ✅ | `access.test.ts`, `checklist-archive-rights.test.ts`, `droits-temps-reel.test.ts`, `archivage-droits.test.ts`, `recurrence.test.ts`, `journal-export.test.ts`, `certs.test.ts` |
| V11 Cryptographie | argon2id, aléa CSPRNG, temps constant | ✅ | `passwords.ts`, `security.ts` |
| V12 Communications | TLS 1.2+ (Caddy par défaut) | ✅ | `deploy/Caddyfile` |
| V13 Configuration | Secrets hors dépôt, `*_FILE` supporté (jeton par `LoadCredential`), services systemd durcis (`ProtectSystem=strict`, `NoNewPrivileges`, aucune capacité ; composant root du certificat : capacités réduites, écriture limitée, déclenché par un dépôt de fichiers, ADR-008), comptes séparés, écoute sur 127.0.0.1 | ✅ | `.gitignore`, `deploy/systemd/`, `certs.test.ts`, `deploy/polkit/`, gitleaks, CI « Le serveur n'écoute que sur 127.0.0.1 » |
| V14 Données | Sauvegarde avant migration (contrôlée par `PRAGMA quick_check`, réutilisée seulement si récente et base inchangée) ; migrations en une seule transaction (v0.19.1) | 🟡 | `migrations-robustesse.test.ts`, `migrations-revue.test.ts` ; sauvegarde planifiée et chiffrée : lot 2 |
| V15 Code sécurisé et architecture | SBOM, dépendances auditées, `npm ci --ignore-scripts` ; sources lues en HTTPS anonyme sur un miroir public écrit par la CI seule (rulesets, ADR-007) ; signature des tags | 🟡 | `release.yml` (job `miroir`), `apps/updater/src/git.ts` ; tags signés : à venir |
| V16 Journalisation | Événements de sécurité journalisés, sans secret ; audit des tâches par identifiants seulement (jamais de contenu) ; export du journal (CSV ou JSON) borné et lui-même journalisé ; certificat : dépôt et résultat journalisés (empreinte, dates), jamais la clé | ✅ | `auth.test.ts`, masquage pino, `checklist-archive-rights.test.ts`, `journal-export.test.ts` |
