# ADR-001 : stack technique

## Statut
Acceptée (2026-11-18), validée par l'humain le 2026-11-18.

## Contexte
Outil installé par Docker sur des centaines de machines hétérogènes, administrées par des non-spécialistes. Priorités : simplicité d'installation, sécurité prouvable, surface d'attaque minimale, mises à jour sans intervention.

## Décision
- **Node 26 LTS + TypeScript strict** pour tout le code (un seul langage, typage partagé front/back via `packages/shared`).
- **Fastify 5** (performant, hooks pour le refus par défaut, écosystème `@fastify/*` maintenu).
- **`node:sqlite` intégré** : une base fichier par installation, aucune dépendance native, sauvegarde par `VACUUM INTO`. Pas de conteneur de base à administrer.
- **argon2id de `node:crypto`** : pas de module natif.
- **React 19 + Vite + Tailwind 4**, SPA servie par le serveur (même origine : pas de CORS, CSP `'self'`).
- **esbuild** : serveur et updater regroupés en un fichier ; image finale **distroless non-root** sans `node_modules` ni shell.
- **Caddy** : HTTPS automatique (Let's Encrypt ou CA interne).

## Alternatives considérées
1. **Next.js** (défaut du kit) : rejeté. Le SSR n'apporte rien à un outil interne, et la surface d'exécution serveur est plus large.
2. **PostgreSQL** : rejeté pour le socle (un conteneur de plus à exploiter sur chaque serveur). Option possible si un besoin multi-instance apparaît.
3. **better-sqlite3 / argon2 natifs** : rejetés, les modules natifs compliquent le multi-architecture et la chaîne d'approvisionnement.

## Conséquences
- **[+]** Image minimale (distroless, sans shell ni node_modules), zéro dépendance native, démarrage instantané, sauvegarde = un fichier.
- **[-]** `node:sqlite` est récent : on surveille ses évolutions à chaque montée de Node.
- **[!]** Une seule instance par base (pas de mise à l'échelle horizontale), ce qui est assumé pour un outil auto-hébergé.
