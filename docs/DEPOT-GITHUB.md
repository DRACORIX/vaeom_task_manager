# Dépôts GitHub : droits et chaîne de publication

Deux dépôts ([ADR-007](adr/007-miroir-public-https.md)) :

| Dépôt | Visibilité | Contenu | Écrit par |
|---|---|---|---|
| `DRACORIX/task_manager` | Privé | Travail : `developpement`, `production`, tags `vX.Y.Z`, CI | Le développeur |
| `DRACORIX/vaeom_task_manager` | **Public**, miroir | `production` et tags `vX.Y.Z` seulement | **La CI seule** (job `miroir`) |

Les serveurs lisent le miroir public en **HTTPS anonyme** : ni jeton, ni clé de déploiement.

## 1. Chaîne de publication

```
developpement ─CI─▶ production ─▶ tag vX.Y.Z ─▶ release.yml : verify ▶ sbom ▶ github-release ▶ miroir ─▶ serveurs
  (privé)         avance rapide   validation     (dépôt privé)                       push SSH vers     git en HTTPS
                  version auditée humaine                                            DRACORIX/vaeom_task_manager    sans identifiant
```

1. **`developpement`** : branche de travail. Chaque envoi lance `ci.yml` (tests, lint, types, audit npm, gitleaks, CodeQL, Semgrep, shellcheck, application native démarrée sur 127.0.0.1, ZAP).
2. **`production`** (branche par défaut) : avance **uniquement en avance rapide** depuis `developpement`, à une version finale **auditée** dont la CI est verte.
3. **Recette locale** : le responsable teste la version sur son poste (`npm run dev`, ou le serveur compilé) comme un utilisateur indépendant. **Aucun tag tant qu'elle n'est pas validée** : `production` peut avancer sans rien publier, seul le tag déclenche la publication sur le dépôt public.
4. **Tag `vX.Y.Z`** sur le commit de `production`, après validation de la recette (validation humaine). `release.yml` relance la CI complète, vérifie tag = `package.json`, génère la SBOM (job en lecture seule), publie la release GitHub (notes, `install.sh`, SBOM).
5. **Job `miroir`** : vérifie que le commit du tag est sur `production` (garde-fou contre l'erreur, voir section 3), puis pousse `production` et le tag vers `DRACORIX/vaeom_task_manager` en une seule opération (`--atomic`, jamais `--force`), avec la clé du secret `MIROIR_CLE` et les clés d'hôte de GitHub épinglées. Sans npm, sans cache ; clé effacée en fin de job.
6. **Serveurs** : `install.sh` et l'updater récupèrent `https://github.com/DRACORIX/vaeom_task_manager.git` (environnement git fermé, aucun identifiant), compilent, basculent, contrôlent la santé, reviennent en arrière si besoin. Détails : [MISE-A-JOUR.md](MISE-A-JOUR.md).

Commandes du développeur, dans Git Bash (après `npm run verify` vert et CHANGELOG à jour) :
```bash
git push origin developpement              # attendre la CI verte
git push origin developpement:production   # avance rapide uniquement (refusée sinon)
git fetch origin                           # puis vérifier : origin/production = le commit voulu
git tag -a vX.Y.Z -m "vX.Y.Z" origin/production
git push origin vX.Y.Z                     # déclenche la release, puis le miroir
```
- **Ordre impératif** : le tag se pose **après** l'avance de `production`. Posé avant, il viserait l'ancien commit : ne pas le pousser, le supprimer en local (`git tag -d vX.Y.Z`) et recommencer. Contrôle : `git rev-parse --short vX.Y.Z^{commit}` = `git rev-parse --short origin/production`.
- Durée de la release : 8 à 10 min (la CI complète est rejouée sur le commit tagué ; le job `miroir` passe en dernier). Le dépôt public reste vide ou à la version précédente jusque-là : c'est normal, rien ne peut y être poussé à la main (rulesets).
- Dépôt public neuf et vide : **ignorer** le bloc « …or create a new repository » proposé par GitHub (`git init`, branche `main`) ; le premier passage du job `miroir` y crée `production` (branche par défaut) et le tag.

Téléchargement de l'installateur, sans jeton :
```bash
curl -fsSLO https://raw.githubusercontent.com/DRACORIX/vaeom_task_manager/production/deploy/install.sh
```

## 2. Droits

| Qui / quoi | Droit | Où |
|---|---|---|
| Développeur (`DRACORIX`) | Seul compte en écriture sur le dépôt privé (propriétaire, aucun collaborateur), double authentification | Dépôt privé |
| CI (job `miroir`) | **Seule à écrire sur le miroir** : clé de déploiement en écriture de `DRACORIX/vaeom_task_manager`, clé privée dans le secret Actions `MIROIR_CLE` du dépôt privé, exposée au seul step qui pousse | Miroir : Settings → Deploy keys ; privé : Settings → Secrets → Actions |
| Serveurs Vaeom | Lecture anonyme du miroir en HTTPS ; **aucun secret** | aucun |
| Workflows GitHub Actions | `GITHUB_TOKEN` en **lecture seule** par défaut ; seul `github-release` a `contents: write` ; `miroir` n'a que `contents: read` (checkout du dépôt privé) | Settings → Actions → General |
| Actions tierces | Épinglées par **SHA complet** (exigé par le réglage du dépôt) | Settings → Actions → General |

Aucun jeton GitHub ni aucune clé n'est stocké sur les serveurs. Aucune alerte GitHub (Dependabot, Code scanning) n'est activée : les contrôles tournent dans la CI.

## 3. Protection des branches et des tags

**Miroir public `DRACORIX/vaeom_task_manager`** (rulesets) :
- branche `production` : suppression, poussée non rapide et toute mise à jour interdites ; contournement : clés de déploiement seulement ;
- tags `v*` : création, modification et suppression interdites ; contournement : clés de déploiement seulement ;
- création de toute autre branche interdite ;
- issues, wiki, projets, Actions, alertes Dependabot et signalement privé désactivés.

Seule la CI publie donc sur le miroir. Un second jeu de règles, **sans aucun contournement** (pas même la clé de la CI), interdit la suppression et la poussée forcée de `production`, ainsi que la modification et la suppression des tags `v*` : un tag publié ne peut être ni déplacé ni supprimé, même avec le secret `MIROIR_CLE`.

**Dépôt privé** : rulesets et environnements protégés indisponibles en offre GitHub Free. **La barrière réelle est le compte** : un seul compte en écriture, avec double authentification ; puis, prochaine version, des tags signés vérifiés par les serveurs. `production` avance en avance rapide seulement (jamais `--force`). Le refus d'un tag hors de `production` par le job `miroir` est un **garde-fou contre l'erreur de manipulation**, pas une protection : ce contrôle vit dans le `release.yml` du commit tagué, qu'un compte compromis pourrait modifier, et `MIROIR_CLE` est lisible par tout workflow du dépôt privé.

**Serveurs** : l'updater et `install.sh` ne récupèrent **jamais un tag de force** (un tag déplacé arrête la vérification) ; tag = `package.json` contrôlé ; versions avec suffixe refusées ; contrôle de santé et retour arrière automatique ; mise à jour automatique désactivée par défaut. **Tags signés vérifiés** : toujours prévus ([securite/EXCEPTIONS.md](securite/EXCEPTIONS.md)).

## 4. Réglages appliqués

- Dépôt privé : branche par défaut `production` ; `GITHUB_TOKEN` en lecture seule, approbation de demandes de fusion interdite, épinglage SHA exigé ; projets et wiki désactivés ; tag `archive-docker-v0.14.4` (dernière version Docker, ignoré par l'updater).
- Miroir : branche par défaut `production` (créée par le premier passage du job `miroir`) ; rulesets ci-dessus.
- Compromission supposée de `MIROIR_CLE` : supprimer la clé dans Settings → Deploy keys du miroir, en créer une nouvelle (écriture), remplacer le secret `MIROIR_CLE`.
