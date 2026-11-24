# ADR-002 : mises à jour par un service « updater » dédié

## Statut
**Remplacée par [ADR-006](006-installation-native.md)** (2026-11-24, v0.15.0) : installation native, plus de Docker ni de registre. Le principe d'un updater séparé, joint par jeton sur 3 routes fixes, avec contrôle de santé et retour arrière, est conservé ; images, cosign et socket Docker disparaissent.

Historique : acceptée (2026-11-18), validée par l'humain le 2026-11-18. Code Docker archivé sous le tag `archive-docker-v0.14.4`.

## Contexte
Exigences : installation avec Docker seul ; mise à jour au démarrage ou par un bouton dans l'interface ; passage direct de la version N à la dernière ; source GHCR privé puis public.

## Décision
- Deux images : `task_manager` (application, **sans** accès Docker) et `task_manager-updater` (Node + cosign, seul service avec le socket Docker, aucun port publié).
- L'application dialogue avec l'updater sur le réseau Docker interne par 3 routes fixes (`/status`, `/check`, `/apply`), avec un jeton partagé de 256 bits.
- Cible = plus haute version semver stable du registre ; vérification du label de version, puis signature cosign liée au tag exact ; remplacement par empreinte ; contrôle de santé ; retour arrière automatique avec restauration de la base.
- Migrations append-only exécutées par l'application au démarrage, précédées d'une sauvegarde.

## Alternatives considérées
1. **Watchtower** : rejeté. Pas de bouton dans l'interface, pas de retour arrière, pas de vérification de signature, et le projet est peu maintenu.
2. **Mode hôte (systemd + script, sans socket dans un conteneur)** : plus sûr (pas de socket monté), mais demande une installation hors Docker. **Gardé en option** si un client refuse le socket. Le bouton de l'interface déposerait alors une demande dans un volume surveillé par une unité `.path`.
3. **Mise à jour par l'application elle-même** : rejeté, un conteneur ne peut pas se remplacer proprement et cela exigerait le socket dans l'application exposée.

## Conséquences
- **[+]** Docker seul suffit ; mise à jour en un clic ou automatique ; aucune image non signée ne peut être installée.
- **[-]** L'updater détient le socket Docker (équivalent root) : code minimal, non-root, lecture seule, sans port publié (voir `docs/securite/MODELE-MENACES.md`).
- **[!]** L'updater ne se met pas à jour lui-même (backlog).
