# Dépôt GitHub : droits et chaîne de publication

Ce document décrit qui peut faire quoi sur le dépôt `DRACORIX/task_manager`, et comment une version passe du poste du développeur aux serveurs.

## 1. Chaîne de publication

```
developpement ──CI──▶ production (avance rapide) ──▶ tag vX.Y.Z ──Release──▶ serveurs
   travail          version finale auditée        validation humaine   updater (git, clé de déploiement)
```

1. **`developpement`** : branche de travail. Chaque envoi lance `ci.yml` (tests, lint, types, audit npm, gitleaks, CodeQL, Semgrep, shellcheck, application native démarrée sur 127.0.0.1, ZAP).
2. **`production`** (branche par défaut) : avance **uniquement en avance rapide** depuis `developpement`, à une version finale **auditée** et dont la CI est verte. C'est elle qu'affiche GitHub, et elle sert à télécharger `install.sh` (`raw.githubusercontent.com/…/production/deploy/install.sh`).
3. **Tag `vX.Y.Z`** sur le commit de `production` (validation humaine, poussé par le développeur). `release.yml` relance la CI complète, vérifie tag = `package.json`, génère la SBOM dans un job en lecture seule, puis publie la release GitHub (notes, `install.sh`, SBOM) depuis un job distinct.
4. **Serveurs** : l'updater récupère les tags par la clé de déploiement, compile, bascule, contrôle la santé, revient en arrière si besoin. Mise à jour automatique si `AUTO_UPDATE=true`, sinon bouton **Mises à jour** de l'application ou `sudo vaeom maj-verifier`. Détails : [MISE-A-JOUR.md](MISE-A-JOUR.md).

Commandes du développeur (après `npm run verify` vert et CHANGELOG à jour) :
```bash
git push origin developpement          # attendre la CI verte
git push origin developpement:production   # avance rapide uniquement (refusée sinon)
git tag -a vX.Y.Z -m "vX.Y.Z" production
git push origin vX.Y.Z                 # déclenche la release
```

## 2. Droits

| Qui / quoi | Droit | Où |
|---|---|---|
| Développeur (`DRACORIX`) | Seul compte en écriture (propriétaire, aucun collaborateur) | Dépôt privé |
| Serveur Vaeom | **Clé de déploiement en lecture seule**, une par serveur, révocable seule | Settings → Deploy keys (*Allow write access* jamais coché) |
| Téléchargement de `install.sh` | Jeton *fine-grained* : ce dépôt seul, **Contents : Read-only**, 7 jours, révoqué après installation | Settings (compte) → Developer settings → Fine-grained tokens |
| Workflows GitHub Actions | `GITHUB_TOKEN` en **lecture seule** par défaut ; seul le job de publication de la release a `contents: write` ; ne peuvent pas approuver de demande de fusion | Settings → Actions → General |
| Actions tierces | Épinglées par **SHA complet** (exigé par le réglage du dépôt) | Settings → Actions → General |
| Autres dépôts | Aucun accès aux workflows de ce dépôt | Settings → Actions → General → Access : *Not accessible* |

Aucun jeton GitHub n'est stocké sur les serveurs. Aucune alerte GitHub (Dependabot, Code scanning) n'est activée : les contrôles tournent dans la CI.

## 3. Protection des branches et des tags

Les **règles de branches et de tags (rulesets, protection de branche) ne sont pas disponibles pour un dépôt privé en offre GitHub Free** (l'API répond 403). Mesures compensatoires :
- un seul compte en écriture, avec double authentification ;
- `production` n'avance qu'en avance rapide (un `git push` non rapide est refusé sans `--force`, jamais utilisé) ;
- l'updater et `install.sh` ne récupèrent **jamais un tag de force** : un tag déplacé arrête la vérification ; tag = `package.json` contrôlé ; versions avec suffixe refusées ;
- contrôle de santé et retour arrière automatique ; mise à jour automatique désactivée par défaut.

**Tags signés vérifiés par l'updater et `install.sh` prévus en v0.15.1** (risque suivi dans [securite/EXCEPTIONS.md](securite/EXCEPTIONS.md)). Si le dépôt passe en offre payante, en organisation ou en public : poser un ruleset de tags (cible `v*`, création, modification et suppression réservées au rôle *Repository admin*) et un ruleset de branche sur `production` (suppression et poussée forcée interdites).

## 4. Réglages appliqués au dépôt

- Branche par défaut : `production`.
- Actions : permissions du `GITHUB_TOKEN` en lecture seule, approbation de demandes de fusion interdite, épinglage SHA exigé.
- Projets GitHub et wiki désactivés (aide intégrée à l'application), branches de fusion supprimées automatiquement.
- Tag `archive-docker-v0.14.4` : dernière version Docker, archivée (ne correspond pas au motif `vX.Y.Z`, ignorée par l'updater).
