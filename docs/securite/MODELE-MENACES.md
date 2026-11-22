# Modèle de menaces (STRIDE, résumé)

## Périmètre et flux

```
Navigateur ──HTTPS──> Caddy :443 ──HTTP réseau Docker──> app :8080 ──> SQLite (/data)
                                                           │ Bearer (jeton partagé)
                                                           v
                                     updater :8081 (non publié) ──> socket Docker (hôte)
                                                           └──HTTPS──> ghcr.io (tags, images) + Sigstore (signature)
```

Actifs : comptes et sessions, données métier, **socket Docker (équivalent root sur l'hôte)**, jetons `.env`.

| Menace | Vecteur | Atténuation |
|---|---|---|
| **Usurpation** | Vol de session, devinette de mot de passe | Cookie `__Host-` HttpOnly Secure Strict ; argon2id ; verrouillage + limitation ; rotation de session |
| **Altération** | Image malveillante poussée sur le registre ou registre compromis | L'updater vérifie la signature cosign (identité = `release.yml` du dépôt, émetteur GitHub OIDC) avant tout remplacement ; vérification par empreinte `@sha256`, pas par tag |
| **Altération** | CSRF sur une action d'administration (lancer une mise à jour) | Origin + jeton synchroniseur + SameSite=Strict ; rôle admin ; limite 3 lancements / 10 min |
| **Répudiation** | Action d'admin niée | Journal `audit` (acteur, IP, date) |
| **Divulgation** | Erreurs verbeuses, journaux | Erreur 5xx générique ; masquage pino ; `.env` en 600 ; jetons jamais renvoyés par l'API |
| **Déni de service** | Rafales de requêtes, gros corps | Limitation globale 300/min/IP, connexion 10/5 min ; corps 64 Kio ; limites mémoire/PID par conteneur |
| **Élévation de privilèges** | Compromission de l'app → socket Docker | L'app n'a **pas** le socket ; elle ne parle à l'updater que par 3 routes fixes (`/status`, `/check`, `/apply`) sans paramètre ; l'updater n'agit que sur le conteneur `vaeom.role=app` et l'image configurée |
| **Élévation de privilèges** | Compromission de l'updater | Code minimal sans dépendance d'exécution, non-root (groupe docker uniquement), FS en lecture seule, `cap_drop: ALL`, aucun port publié. **Risque résiduel accepté** : qui contrôle l'updater contrôle Docker. Alternative sans socket documentée dans l'ADR-002 |

| **Divulgation** | Motif d'absence (arrêt maladie, maternité : donnée de santé, RGPD art. 9) vu par les collègues | Le serveur n'envoie le motif et la note qu'à leur auteur ; un collègue avec « voir » sur l'équipe reçoit seulement « absent » et la période (`absences.ts`, test `preferences-absences.test.ts`) ; depuis la v0.8.0, l'auteur peut le montrer à une de ses équipes ou à une personne avec qui il partage son calendrier, case à case (`absence_reason_grants`, destinataires vérifiés par le serveur, retirés avec le partage ; test `shares.test.ts`) |
| **Altération** | Client modifié qui envoie des valeurs hors contrat (horodatage « fait », couleur principale d'étiquette, préférences incohérentes) | Schémas Zod `.strict()` côté serveur ; horodatages et couleur principale calculés par le serveur ; préférences fusionnées puis revalidées en entier |

## Risques résiduels suivis
1. Socket Docker dans l'updater (ADR-002) : revoir si un mode « hôte » (systemd) est demandé.
2. Un jeton de registre privé est stocké dans `.env` (lecture seule `read:packages`). Disparaît quand le dépôt devient public.
3. CA interne Caddy (`tls internal`) : avertissement navigateur tant que la racine n'est pas distribuée.
