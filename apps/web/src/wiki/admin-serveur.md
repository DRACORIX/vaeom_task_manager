<!-- titre: Serveur : secours et sauvegardes | public: admin | ordre: 14 -->
# Serveur : secours et sauvegardes

Ces opérations se font **sur le serveur** (Ubuntu), dans `/opt/vaeom`, par la personne qui l'administre. Le guide complet, avec l'installation, le dépannage et toutes les commandes, est dans le dépôt : `docs/tutoriels/administration-systeme.md`.

Raccourci utilisé ci-dessous :
```bash
cd /opt/vaeom
alias vaeom='sudo docker compose exec app /nodejs/bin/node /app/server.mjs'
```

## Commandes de secours
| Besoin | Commande |
|---|---|
| Revoir les identifiants de l'installation (une seule fois) | `vaeom premier-acces` |
| Admin local : mot de passe perdu ou compte bloqué | `vaeom reset-admin`, puis coller la clé de récupération |
| Autre compte : mot de passe perdu ou compte bloqué | `vaeom reset-mdp <identifiant>` |

- `reset-admin` donne un nouveau mot de passe **et** une nouvelle clé de récupération : l'ancienne clé ne fonctionne plus.
- `reset-mdp` donne un mot de passe temporaire (à changer à la connexion), débloque le compte et ferme ses sessions. Un administrateur peut aussi le faire depuis **Utilisateurs** (bouton clé).

Tout est inscrit au journal.

## Sauvegarder
À programmer chaque jour (cron) :
```bash
cd /opt/vaeom
sudo docker compose stop app
sudo docker run --rm -v vaeom_vaeom-data:/data:ro -v /var/backups:/out alpine tar czf /out/vaeom-$(date +%F).tar.gz -C /data .
sudo docker compose start app
```
Copier aussi `/opt/vaeom/.env`, qui contient des secrets, et tout conserver **hors du serveur**.

## Restaurer
Voir §5.3 du guide d'administration système.
