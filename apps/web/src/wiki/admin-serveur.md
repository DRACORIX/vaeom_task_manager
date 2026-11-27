<!-- titre: Serveur : secours et sauvegardes | public: admin | ordre: 14 -->
# Serveur : secours et sauvegardes

Ces opérations se font **sur le serveur** (Ubuntu), en SSH avec un compte `sudo`, par la personne qui l'administre. Le guide complet, avec l'installation, le dépannage et toutes les commandes, est dans le dépôt : `docs/tutoriels/administration-systeme.md`.

Toutes les commandes passent par `vaeom` (installée avec l'application) : `vaeom aide` les liste.

## Commandes de secours
| Besoin | Commande |
|---|---|
| Revoir les identifiants de l'installation (une seule fois) | `sudo vaeom premier-acces` |
| Admin local : mot de passe perdu ou compte bloqué | `sudo vaeom reset-admin`, puis coller la clé de récupération |
| Autre compte : mot de passe perdu ou compte bloqué | `sudo vaeom reset-mdp <identifiant>` |
| État des services (dont la surveillance du certificat), version, santé | `sudo vaeom statut` |
| Journaux (application, mises à jour, HTTPS, certificat) | `sudo vaeom journaux app` (ou `maj`, `caddy`, `certs`) |
| Journaux : suivre en direct, plus de lignes, depuis une date | `sudo vaeom journaux app -f`, `-n 500`, `--since -1h` ou `--since "2026-11-24 08:00"` |

- `reset-admin` donne un nouveau mot de passe **et** une nouvelle clé de récupération : l'ancienne clé ne fonctionne plus.
- `reset-mdp` donne un mot de passe temporaire (à changer à la connexion), débloque le compte et ferme ses sessions. Un administrateur peut aussi le faire depuis **Utilisateurs** (bouton clé).

Tout est inscrit au journal.

`vaeom journaux` n'accepte que ces options : `app`, `maj`, `caddy` ou `certs` (sinon tous les services), `-f` (suivre), `-n N` (nombre de lignes, 200 par défaut) et `--since` (date, durée comme `-1h`, ou `today`). Toute autre option est refusée.

## Certificat HTTPS
Un **administrateur** renouvelle le certificat depuis **Administration → Certificat**, sans accès au serveur :
1. glisser le certificat, la clé privée (non chiffrée) et la chaîne, au format PEM (ou une chaîne complète), ou **Choisir des fichiers…** ; le rôle de chaque fichier est reconnu à son contenu ;
2. lire l'aperçu : noms couverts, émetteur, dates, empreinte, chaîne ; les **erreurs** bloquent (clé qui ne correspond pas, adresse officielle non couverte, moins de 7 jours de validité, algorithme faible, certificat qui n'est pas prévu pour un serveur), les **avertissements** informent (moins de 30 jours, autre adresse non couverte, autorité inconnue du serveur, chaîne remise dans l'ordre) ;
3. confirmer si l'**autorité change** ou si l'installation **quitte le certificat interne ou Let's Encrypt** (il ne sera plus renouvelé automatiquement) ; le bouton *Installer* s'active alors après 5 secondes.

Le serveur revérifie tout, installe le certificat, recharge HTTPS et contrôle le résultat ; en cas de problème, **l'ancien certificat revient seul** (« retour arrière »). La page suit l'avancement en direct : installé, refusé (rien n'a changé), retour arrière, ou échec critique. Le journal garde l'empreinte et les dates, jamais la clé. Le rechargement coupe le temps réel quelques secondes ; les navigateurs se reconnectent seuls.

- La page indique « **Composant d'installation absent** » tant que `sudo bash install.sh` n'a pas été relancé après la mise à jour en v0.18.0. Vérifier ensuite avec `sudo vaeom statut` (ligne `vaeom-certs.path`).
- Suivre ce que fait le serveur : `sudo vaeom journaux certs`.
- Format PFX : pas encore pris en charge, le convertir en PEM (la page donne la commande).
- **Échec critique** (rare : même l'ancien certificat ne repart pas) : en console, `sudo bash install.sh` avec les fichiers du certificat (voir le guide d'administration système).

## Sauvegarder
À programmer chaque jour (cron) :
```bash
sudo systemctl stop vaeom-maj vaeom
sudo tar czf /var/backups/vaeom-$(date +%F).tar.gz -C /var/lib/vaeom .
sudo systemctl start vaeom vaeom-maj
sudo tar czf /var/backups/vaeom-config-$(date +%F).tar.gz -C /etc vaeom
```
`/var/lib/vaeom` contient les données, `/etc/vaeom` la configuration et des secrets : tout conserver **hors du serveur**, la configuration chiffrée.

## Restaurer
Voir §5.3 du guide d'administration système. Après une mise à jour ratée, rien à faire : la version précédente revient et l'application remet elle-même la base d'avant la migration (journal « base restaurée »). Une mise à jour **validée** ne revient plus en arrière : revenir à la base d'avant se fait à la main depuis les sauvegardes `pre-*.db` (procédure dans `docs/MISE-A-JOUR.md`, « Restauration manuelle »).

## Relancer install.sh après une mise à jour
Le bouton **Mettre à jour** ne change pas les fichiers d'installation du serveur (services systemd, règles, configuration HTTPS). Quand une version en apporte de nouveaux, la page **Mises à jour** affiche « Cette version demande aussi de relancer install.sh » : sur le serveur, lancer `sudo bash install.sh` (données, réglages et jeton conservés). En attendant, l'application fonctionne, mais aucune mise à jour automatique ne s'applique. C'est le cas de la **v0.19.1** et de la **v0.19.2** (service de mise à jour corrigé : avant elle, le bouton pouvait échouer avec « Cannot open: Function not implemented ») sur un serveur déjà installé.

Relire le script avant de le lancer. Pour le récupérer : `curl -fsSLO https://raw.githubusercontent.com/DRACORIX/vaeom_task_manager/production/deploy/install.sh`. Ensuite, vérifier : `sudo vaeom statut`, `sudo vaeom maj-etat`, et la page **Mises à jour** sans avertissement. Après validation, une mise à jour ne revient plus en arrière d'elle-même. Procédure complète : `docs/tutoriels/mise-a-jour.md`.
