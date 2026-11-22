# ADR-003 : kit IA, pilotage et mémoire hors du dépôt

## Statut
Acceptée (2026-11-18), validée par l'humain le 2026-11-18.

## Contexte
`NV_PROJET_IA/` (kit, mémoire Obsidian, profil utilisateur) et `pilotage/` vivent à la racine du dossier de travail. Le dépôt est privé aujourd'hui et sera public demain.

## Décision
`NV_PROJET_IA/`, `pilotage/`, `.claude/` et `CLAUDE.md` sont dans `.gitignore` (et `.dockerignore`). Le dépôt ne contient que le produit, ses tests, sa CI et sa documentation technique (`docs/`).

**Révision du 2026-11-22** (demande de l'humain) : `CLAUDE.md` est un fichier de travail ; il sort du dépôt et de son historique. Aucun fichier de travail n'est jamais poussé.

## Alternatives considérées
1. **Tout versionner** : rejeté, le profil personnel et les journaux de sessions seraient publiés.
2. **Dépôt privé séparé pour le kit** : recommandé pour sauvegarder et partager la mémoire entre postes. Il reste à créer, sur décision de l'humain.

## Conséquences
- **[+]** Aucune fuite de données personnelles au passage en public.
- **[-]** La mémoire n'est pas sauvegardée par Git tant que le dépôt dédié n'existe pas (copie actuelle sur le partage réseau Z:).
