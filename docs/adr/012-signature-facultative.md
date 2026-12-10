# ADR-012 : signature des versions facultative tant qu'aucune clé n'est inscrite

- Statut : accepté (2026-12-10)
- Remplace en partie : la décision de l'audit 2026-12 « tags signés par une clé FIDO2 obligatoires » (S-01) et la publication du miroir par GitHub App (S-02).

## Contexte

La v0.21.0 a rendu obligatoire la signature des tags `vX.Y.Z` (clé SSH sur clé matérielle FIDO2) et la publication du miroir par une GitHub App à jeton éphémère. Aucune clé n'a été inscrite et l'App n'a pas été créée : rien n'était publiable, et les serveurs restaient en v0.20.2. Le responsable a choisi de ne pas gérer de clé de signature pour l'instant.

## Décision

- **Signature facultative, pilotée par `deploy/signataires-autorises`** :
  - fichier **sans clé** : le tag doit être **annoté**, porter son propre nom, désigner un commit de la branche `production` et ne jamais avoir été déplacé (S-42). Sa signature n'est pas vérifiée ;
  - **une clé inscrite** : tout redevient obligatoire comme en v0.21.0 (tag signé par une clé autorisée, `install.sh.sig`). Le serveur passe en mode strict dès que `install.sh` (qui porte la liste) est relancé.
- « Une clé inscrite » = toute ligne non vide hors commentaire, même indentée ou mal formée (même règle dans l'updater, `install.sh` et `release.yml`) : une erreur de saisie rend la signature obligatoire au lieu de la désactiver.
- Sans clé, `install.sh` refuse l'installation d'une branche (`VAEOM_REF=<branche>`) : seuls les tags publiés s'installent.
- Le choix vaut pour l'updater (`apps/updater/src/git.ts`), pour `install.sh` (`verify_source`) et pour `release.yml` (job `signature`). Un fichier `/etc/vaeom/signataires-autorises` **absent** ou anormal (lien, propriétaire autre que root) bloque toujours toute installation.
- **Miroir** : retour à la clé de déploiement `MIROIR_CLE` (SSH, clés d'hôte de GitHub épinglées, poussée `--atomic` jamais forcée), comme jusqu'à la v0.20.2. Pas d'environnement `miroir` ni de release sur le miroir. La SBOM signée reste dans la release du dépôt privé.

## Conséquences

- `MIROIR_CLE` est un secret du dépôt privé (pas d'environnement `miroir`, indisponible pour un dépôt privé en offre gratuite) : un workflow modifié sur une autre branche pourrait le lire. La barrière reste le compte unique à double authentification.
- **Risque accepté** : quiconque obtient l'écriture sur le miroir public (compte `DRACORIX`, secret `MIROIR_CLE`) peut faire installer du code, en root, sur tous les serveurs. Les autres protections restent : compte unique avec double authentification, tags jamais déplacés, branche `production`, compilation isolée sans réseau, contrôle de santé et retour arrière.
- Pour revenir à la signature obligatoire : créer la clé (docs/DEPOT-GITHUB.md, section 5), l'inscrire dans `deploy/signataires-autorises` et dans `install.sh`, incrémenter `deploy/DEPLOY_VERSION`, publier une version signée, puis faire relancer `install.sh` sur chaque serveur.
