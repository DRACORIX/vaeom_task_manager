# Politique de sécurité

## Signaler une vulnérabilité
Ne pas ouvrir de ticket public. Utiliser **Security → Report a vulnerability** (signalement privé GitHub) sur le dépôt. Accusé de réception sous 72 h, correctif critique publié sous 7 jours.

## Versions prises en charge
Seule la dernière version publiée reçoit des correctifs. Les installations se mettent à jour automatiquement (voir `docs/MISE-A-JOUR.md`).

## Vérifier une image
```
cosign verify ghcr.io/dracorix/task_manager:X.Y.Z \
  --certificate-identity-regexp '^https://github\.com/DRACORIX/task_manager/\.github/workflows/release\.yml@refs/tags/vX\.Y\.Z$' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

## Preuves de conformité
`docs/securite/OWASP-TOP10.md` (contrôle → test), `ASVS.md`, `MODELE-MENACES.md`, `EXCEPTIONS.md`.
