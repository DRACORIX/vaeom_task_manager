# OWASP Top 10 (2025) : contrôles et preuves

> Chaque ligne = un contrôle **et** sa preuve exécutable. Une preuve qui n'est pas un test ou un job CI n'est pas une preuve.
> Référentiel complémentaire : ASVS 5.0 niveau 2 (`ASVS.md`). Modèle de menaces : `MODELE-MENACES.md`.

| Risque | Contrôles | Preuves |
|---|---|---|
| **A01 Contrôle d'accès défaillant** | Refus par défaut (hook `onRequest`, `config.public` explicite) ; rôle par route (`config.role`) ; requêtes bornées à `owner_id` (IDOR) ; SSRF : URL de l'updater fixe, `redirect: "error"` | `access.test.ts` : inventaire des routes publiques figé, 401 sur toute route privée, 403 admin, IDOR lecture/écriture/suppression, assignation de masse |
| **A02 Mauvaise configuration** | CSP stricte sans `unsafe-*`, HSTS, `frame-ancestors 'none'`, COOP/CORP, Permissions-Policy, `no-store` ; pas de `X-Powered-By` ; conteneurs non-root, `read_only`, `cap_drop: ALL`, `no-new-privileges`, limites mémoire/PID ; Caddy `admin off` | `headers.test.ts` ; CI `image` : UID 65532 vérifié, conteneur durci démarré ; Trivy `misconfig` ; ZAP baseline |
| **A03 Chaîne d'approvisionnement** | `package-lock` + `npm ci --ignore-scripts` ; `save-exact` ; délai de 14 jours (`--before`) ; mises à jour de dépendances manuelles et groupées (pas de Dependabot, décision du 2026-11-18) ; actions épinglées par SHA ; images signées cosign (sans clé, identité du workflow) ; provenance SLSA ; SBOM CycloneDX ; l'updater refuse une image non signée | CI `verify` : `npm audit --omit=dev` bloquant ; CI `image` : Trivy bloquant ; `release.yml` : `cosign sign`, provenance SLSA buildx (`provenance: mode=max`, poussée avec l'image), SBOM ; `updater.test.ts` « signature invalide : rien n'est remplacé » |
| **A04 Défaillances cryptographiques** | TLS (Caddy, Let's Encrypt ou CA interne) ; argon2id m=19 MiB t=2 p=1 (`node:crypto`) ; jetons 256 bits (`randomBytes`) ; sessions stockées hachées (SHA-256) ; comparaisons à temps constant | `auth.test.ts` « hash argon2id » ; revue de `passwords.ts`, `security.ts` |
| **A05 Injection** | Requêtes SQL paramétrées uniquement (`node:sqlite` `prepare`) ; validation Zod stricte (`.strict()`) à chaque frontière ; React échappe tout, `dangerouslySetInnerHTML` interdit par ESLint ; pas d'`eval` ; `execFile` sans shell pour cosign | `csrf-injection.test.ts` (SQL, identifiants, taille) ; `xss.test.tsx` ; ESLint `security` + règles maison ; Semgrep `p/owasp-top-ten` ; CodeQL `security-extended` |
| **A06 Conception non sécurisée** | Modèle de menaces ; admin créé au premier démarrage avec identifiant, mot de passe et clé de récupération générés (affichage unique, stockage haché argon2id, aucun écran d'installation exposé) ; mises à jour avec retour arrière automatique et sauvegarde ; refus de rétrograder le schéma | `MODELE-MENACES.md` ; `bootstrap.test.ts` ; CI « Premier accès affiché une seule fois » ; `migrations.test.ts` ; `updater.test.ts` |
| **A07 Authentification** | Mot de passe 12-128 caractères ; message d'échec unique ; verrouillage 10 échecs / 15 min ; limitation 10 req / 5 min / IP ; rotation de session à la connexion ; expiration absolue 12 h et inactivité 60 min ; cookie `__Host-`, `HttpOnly`, `Secure`, `SameSite=Strict` ; révocation des autres sessions au changement de mot de passe ; réinitialisation console `reset-mdp` (mot de passe temporaire généré, sessions révoquées, journalisée, refusée pour l'admin local) ; CSRF : Origin + jeton synchroniseur | `auth.test.ts` (9 tests) ; `bootstrap.test.ts` (reset-mdp) ; `csrf-injection.test.ts` (CSRF) |
| **A08 Intégrité logicielle et des données** | Vérification de signature cosign avant tout remplacement ; migrations append-only en transaction ; sauvegarde `VACUUM INTO` avant migration ; tag de release = version de `package.json` | `updater.test.ts` ; `migrations.test.ts` ; `release.yml` |
| **A09 Journalisation et alertes** | Table `audit` (connexion, échec, verrouillage, installation, mot de passe, mises à jour) consultable par l'admin ; journaux JSON pino avec masquage (cookies, autorisation, CSRF) ; rotation des journaux Docker | `auth.test.ts` « journalise connexions et échecs » |
| **A10 Conditions exceptionnelles** | Gestionnaire d'erreurs unique : 5xx générique sans pile ; erreurs de validation sans valeur ; limites de taille de corps (64 Kio app, 1 Mio Caddy) ; délais sur appels sortants ; base en écriture transactionnelle | `headers.test.ts` « ne divulgue ni pile » ; `csrf-injection.test.ts` « 413 » |

## Rejouer les preuves

```
npm ci --ignore-scripts && npm run verify     # lint (règles sécurité), types, 35+ tests, audit prod
```
En CI : `ci.yml` (verify, secrets gitleaks, SAST CodeQL + Semgrep, image Trivy + ZAP). Les rapports sont dans l'onglet Security et les artefacts du run.
