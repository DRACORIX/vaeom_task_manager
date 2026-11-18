# Mises à jour : fonctionnement et règles

## Pour l'utilisateur (ex. Jean)
- **Automatique** (`AUTO_UPDATE=true`, défaut) : au démarrage du serveur puis toutes les 6 h, l'outil vérifie la dernière version publiée et s'y met à jour, ou se lance tel quel s'il est à jour.
- **Manuel** : *Mises à jour* → *Vérifier maintenant* → *Mettre à jour vers X.Y.Z* → *Confirmer*. Environ une minute d'indisponibilité.
- **Saut de versions** : 1.2 passe directement en 1.4, sans installer 1.3.
- **Sécurité** : si la nouvelle version ne démarre pas sainement, l'ancienne revient seule, avec la base sauvegardée juste avant la migration. Une version en échec n'est plus retentée automatiquement ; seule une relance manuelle la retente.

## Mécanique
```
updater ─► registre : liste des tags semver ─► cible = plus haute version stable > version courante
        ─► pull X.Y.Z ─► label de version == X.Y.Z ? ─► cosign verify (identité release.yml@refs/tags/vX.Y.Z)
        ─► stop ancien, renommer *-old ─► créer le nouveau par empreinte @sha256 (mêmes volumes, réseaux, env compose)
        ─► healthcheck sain ?  oui : point de validation, supprimer l'ancien, tagger latest
                               non : supprimer le nouveau, restaurer la base (last-migration.json), relancer l'ancien
app au démarrage ─► migrations en attente ? ─► VACUUM INTO backups/pre-<ts>-<version>.db ─► migrations 1..N en transaction
                ─► base plus récente que l'app ? ─► refus de démarrer (code 3), pas de corruption
```

## Règles pour les développeurs
1. **Migrations append-only** (`apps/server/src/migrations.ts`) : une migration publiée ne change plus jamais. Nouvelle évolution = nouvel `id`.
2. **Compatibilité ascendante des données** : une migration doit réussir depuis *n'importe quelle* version antérieure publiée. Tester sur une base de la plus ancienne version supportée.
3. **Pas de migration destructive en une étape** : renommer une colonne = ajouter, copier, puis supprimer dans une version ultérieure.
4. **Configuration** : une nouvelle variable d'environnement a toujours une valeur par défaut sûre (les serveurs existants ne modifient pas leur `.env`).
5. **docker-compose.yml** : l'updater ne change que l'image. Toute évolution du compose (nouveau service, port) passe par une nouvelle exécution de `install.sh`, à documenter dans les notes de version.

## Publier une version
1. `npm run verify` vert, CHANGELOG à jour.
2. `package.json` : `"version": "X.Y.Z"` → commit.
3. Tag `vX.Y.Z` poussé (validation humaine) → `release.yml` : vérifications, images multi-architecture (amd64, arm64), SBOM, provenance, signature cosign, release GitHub.

## Limites connues (backlog)
- L'updater ne se met pas à jour lui-même : `docker compose pull && docker compose up -d` dans `/opt/vaeom` (ou nouvelle exécution d'`install.sh`).
- Le passage du dépôt en public supprimera le besoin de `REGISTRY_TOKEN`.
