# Historique des versions

Format : `vX.Y.Z` + type (`f` fonctionnalité, `b` correctif, `s` sécurité, `d` documentation). `X` changement profond, `Y` lot de fonctionnalités, `Z` correctif. Le tag Git porte `vX.Y.Z` sans suffixe.

## v0.22.0f (2026-12-10)
Liste des tâches, créneaux horaires et espace d'équipe (demande et recette du 2026-12-09). Migrations 25 (créneaux), 26 (filtres enregistrés) et 27 (date de prise en charge, environnement des filtres). Première version publiée depuis la v0.20.2 : elle contient la v0.21.0 (jamais publiée seule). **Relancer `install.sh` (retéléchargé)** : `deploy/` a changé depuis la v0.20.2 (`DEPLOY_VERSION` 5).

**Publication** ([ADR-012](docs/adr/012-signature-facultative.md)) : signature des versions **facultative** tant qu'aucune clé n'est inscrite dans `deploy/signataires-autorises` (tag annoté sur `production` exigé, jamais déplacé) ; miroir public écrit par la clé de déploiement `MIROIR_CLE`. L'updater, `install.sh` et `release.yml` passent d'eux-mêmes en signature obligatoire dès qu'une clé est inscrite.

**Ce qui change pour les utilisateurs**
- **Plusieurs créneaux le même jour** pour une tâche (par exemple 11:00-12:00, 15:00-16:00 et 18:00-19:00) : bouton **Ajouter un créneau** dans le formulaire, 8 créneaux au plus, sans chevauchement (« Les créneaux 1 et 2 se chevauchent »). Sur plusieurs jours, on utilise **Répéter** (chaque occurrence peut ensuite avoir ses propres heures). [ADR-011](docs/adr/011-creneaux-multiples.md).
  - Agenda et planning : un bloc par créneau (« créneau 2/3 ») ; glisser un bloc déplace toute la tâche, refusé si un créneau passait au jour suivant ; **Annuler l'action** remet tous les créneaux.
  - Charge du planning et tri par durée : somme des créneaux (3 h pour l'exemple ci-dessus, pas 8 h).
  - Séries : chaque occurrence reçoit les créneaux ; **Cette occurrence et les suivantes** les propage.
  - Proposition d'une autre date par une personne attribuée : un seul horaire ; acceptée, tous les créneaux sont décalés pour que le premier commence à l'heure proposée, et la personne est prévenue des heures retenues.
  - Passage à l'heure d'été : des créneaux dans l'heure qui n'existe pas ce jour-là sont refusés avec un message clair ; une occurrence de série tombant ce jour-là garde seulement l'enveloppe (du début du premier créneau à la fin du dernier).
  - Le rappel « avant le début » se déclenche avant le premier créneau. L'export de ses données contient les créneaux.
- **Une ligne par série** dans la liste des tâches : une tâche récurrente n'occupe plus qu'une ligne (prochaine occurrence, règle, nombre d'occurrences à venir), dépliable avec **Voir les occurrences**. Option **Afficher chaque occurrence** dans un filtre. L'agenda et le planning montrent toujours chaque occurrence. Le nombre affiché en tête de liste compte une série pour une ligne.
- **Filtres enregistrés** sur son compte (**Ajouter un filtre**), rangés par environnement : un filtre appartient à **Mes tâches** ou à **une équipe** ; chaque page ne propose que ses filtres et ses étiquettes, jamais un mélange (refusé par le serveur). 20 filtres au plus par environnement, un « par défaut » appliqué à l'ouverture. Les filtres existants sont repris dans leur environnement (étiquettes d'un autre environnement retirées).
  - Critères combinés : étiquettes choisies par recherche (**Choisir une étiquette**, 20 suggestions au plus, utilisable avec des centaines d'étiquettes) puis **Exclure** ou **Garder uniquement** ; **Sans étiquette** ; aujourd'hui, cette semaine, ce mois, échéance avant la fin du mois, en retard, sans date ; état ; importantes. Dates calculées par le serveur (fuseau de l'installation, semaine du lundi).
  - Fenêtre plus large (deux colonnes, **Annuler** et **Enregistrer** en bas à droite, toujours visibles), fermée d'un clic à côté ou avec Échap ; la saisie est gardée en brouillon jusqu'à **Annuler**. Étiquettes affichées avec leurs couleurs et icônes ; la liste des suggestions se ferme dès qu'une étiquette est choisie et ne passe plus sous les boutons. Le réglage de tri du filtre s'appelle **Trier les tâches de ce filtre par**, expliqué.
  - Barre de la liste allégée : recherche, **Afficher chaque occurrence**, puces des filtres, tri. Le menu **Catégorie** est retiré de la liste (il reste sur le tableau de bord). Le filtre actif a une croix **Retirer ce filtre**, et chacun de ses critères une pastille à retirer pour cette fois (**Rétablir le filtre complet**).
  - Une étiquette supprimée ou une équipe quittée est ignorée et signalée, le filtre reste modifiable. L'export de ses données contient les filtres et leur environnement.
- **Tri au choix**, mémorisé sur le compte. Par défaut **Automatique (selon la colonne)**, le plus récent en haut : **À faire** par date d'ajout, **En cours** par date de prise en charge (nouvelle date posée par le serveur au passage en cours, gardée quand la tâche est faite), **Fait** par date de réalisation, **Annulé** par date d'annulation. Aussi : date d'ajout, réalisation, prise en charge, échéance, jour prévu, modification, titre (accents pris en compte), importance, durée, étiquette ; sens inversible ; enregistrable dans un filtre. Le tri est fait par le serveur, avant le découpage en pages.
- **Espace d'équipe** : la gestion d'une équipe (invitations, droits, responsables, retrait, suppression) passe dans l'onglet **Membres** de son espace ; sans droit de gérer, l'onglet montre seulement les personnes. **Mes équipes** devient la liste des équipes (bouton **Gérer** selon les droits, invitations reçues, création pour l'administration) ; sans équipe : « Vous ne faites partie d'aucune équipe pour l'instant ». La notification de changement de droits ouvre l'onglet Membres.
- **Menu latéral repliable** : une flèche à droite de chaque titre de section (Personnel, Équipe, Administration, Aide) la replie ou la déplie ; l'état est mémorisé sur le compte, la section de la page affichée se déplie d'elle-même.

**Sécurité** (quatre revues indépendantes)
- Un filtre ne fait que réduire ce qu'on voit : compteurs de série et dépliage calculés après les droits ; filtre d'un autre compte introuvable (404) ; étiquette ou équipe invisible refusée avec le même message qu'une inexistante ; tri en liste fermée (aucune valeur envoyée par le navigateur dans la requête SQL). Un filtre ne s'applique que dans son environnement (400 ailleurs) ; retirer un critère « pour cette fois » ne peut que réduire les conditions. L'export ne donne plus le nom actuel d'une équipe quittée.
- Modifier les créneaux demande le droit **Replanifier**, comme les dates ; un ancien onglet qui ne connaît pas les créneaux ne peut pas les écraser (409, « rechargez la page »).

## v0.21.0s (2026-12-03)
Correction de l'audit de sécurité interne du 2026-12-03 (constats S-01 à S-66 et T-01 à T-08). Migration 24 (double authentification, index des sessions).

**À faire par l'administrateur du serveur**
- **Relancer `sudo bash install.sh` une fois après la mise à jour** (`DEPLOY_VERSION` 5), avec le script **retéléchargé et vérifié par sa signature** avant de le lancer : procédure « Vérifier install.sh » de [MISE-A-JOUR.md](docs/MISE-A-JOUR.md) (`install.sh.sig`, empreinte de la clé de publication à comparer à une valeur reçue **hors GitHub**). Depuis une v0.20.x : bouton **Mettre à jour vers 0.21.0** puis relance, ou relance directe d'`install.sh` ([tutoriel](docs/tutoriels/mise-a-jour.md)). La mise à jour automatique attend cette relance. Sans elle, le nouveau service de mise à jour refuse toute version (« relancez sudo bash install.sh ») : la clé autorisée n'est posée que par `install.sh`.
- **Les versions non signées ne sont plus applicables** : v0.20.2 et toutes les précédentes, par le bouton, en automatique ou par `install.sh` (`VAEOM_REF=v0.20.2` refusé), retour à une version antérieure compris. Le retour arrière automatique vers le dossier déjà compilé n'est pas concerné.
- **Inscription libre fermée**, y compris sur les serveurs déjà installés : elle ne reste ouverte que si un administrateur l'avait ouverte explicitement (*Administration → Utilisateurs*, « Inscription libre »).
- Ubuntu **24.04 LTS ou 26.04 LTS** seulement (25.10 et autres versions intermédiaires refusées). Node.js et Caddy se mettent désormais à jour automatiquement ([INSTALLATION.md](docs/INSTALLATION.md), 10 bis).
- `caddy.env` passe de `/etc/vaeom/caddy.env` à `/etc/vaeom/caddy/caddy.env` (déplacé par `install.sh`) : adapter un éventuel script maison.
- Un changement d'émetteur du certificat (autre autorité, autre mode, passage au certificat local) attend désormais `sudo vaeom certificat-confirmer` sur le serveur ([INSTALLATION.md](docs/INSTALLATION.md), 6 quater).

**Ce qui change pour les utilisateurs**
- **Double authentification facultative** (*Mon compte → Double authentification*) : application d'authentification (QR code), 10 codes de secours à usage unique ; proposée à tous, imposée à personne. La désactiver demande le mot de passe et un code. Une réinitialisation du mot de passe (gestion, `reset-mdp`, `reset-admin`) la retire.
- **Sessions actives** (*Mon compte*) : voir ses connexions, en fermer une ou toutes les autres ; 10 sessions au plus par compte (les plus anciennes sont fermées).
- **Changer son mot de passe ferme toutes ses autres sessions** ; changer d'adresse e-mail demande le mot de passe (et le code si la double authentification est active). Un changement de rôle ferme les sessions de la personne.
- **Ralentissement au lieu du verrouillage** : après 5 échecs en 15 minutes depuis une même adresse, chaque nouvel essai depuis cette adresse attend (30 s, 1 min… jusqu'à 15 min). La personne qui se connecte depuis un autre appareil ou réseau n'est pas gênée. Liste *Utilisateurs* : mention « ralenti » ; **Déverrouiller** lève le ralentissement.
- **Mots de passe courants refusés** (liste locale de 24 154 mots de passe tirée de SecLists, licence MIT, et de Richelieu, licence CC BY 4.0 : attribution dans le [README](README.md), « Composants et données tiers » ; aucun appel externe), ainsi que ceux tirés de l'identifiant, du nom, du prénom, de l'adresse e-mail ou du nom de l'application. Les règles de composition restent.
- **Annuaire** (invitations d'équipe, partages) : 3 lettres au moins, recherche sur le prénom et le nom, résultat limité au nom affiché (plus aucun identifiant de connexion) ; compte de secours exclu.
- **Garde-fous de la gestion sur les équipes** : un administrateur ou sous-administrateur ne s'ajoute ni ne s'invite lui-même dans une équipe, et n'ajoute, n'invite ni ne donne de droits à un compte qu'il a créé ou réinitialisé depuis moins de 7 jours ou dont le mot de passe temporaire n'a pas été changé. Les responsables de l'équipe sont prévenus de chaque ajout par la gestion.
- **Compte de secours** (administrateur local) : ne peut plus être désactivé ; `sudo vaeom reset-admin` le réactive.
- **Plafonds** : 20 000 tâches actives par auteur et 50 000 par équipe (archives non comptées), 200 messages par ticket, 50 séries récurrentes par membre (200 par équipe), 100 rappels dus affichés. Listes de tâches par période de 400 jours au plus ou par pages de 500 ; description abrégée (500 caractères) dans les listes, complète à l'ouverture.
- **Export RGPD fait par la gestion** : tâches d'équipe et attributions réduites à des identifiants (l'export de ses propres données reste complet).
- **Tâches d'équipe** : un auteur sorti de l'équipe ou privé de « Voir » ne lit et ne modifie plus ses tâches et séries de l'équipe ; accepter une autre date proposée demande « Replanifier » (ou d'être l'auteur) ; rappels d'une tâche devenue invisible supprimés ; invitations retirées quand l'invitant perd « Gérer les membres ».
- **Textes** : dates impossibles (31 février, années hors 1900 à 2200) refusées ; caractères de contrôle, de direction (bidi) et invisibles refusés (les invisibles anodins d'un texte collé sont retirés) ; noms réservés (« Administrateur », « Admin », « Support »…) refusés aux non-administrateurs.
- La page d'accueil n'est plus gardée en cache (un correctif de l'interface arrive au prochain chargement) ; la déconnexion efface les données locales du navigateur (`Clear-Site-Data`, thème compris) ; « Copié » ne s'affiche que si la copie a réussi.

**Sécurité** (références de l'audit interne)
- **Chaîne de confiance des versions** (S-01, S-19, S-42) : tags vérifiés **avant toute extraction** par l'updater et par `install.sh`. Refusés : tag léger, renommé, recréé, commit hors de `production`. Signature des tags et d'`install.sh` par une clé SSH sur clé matérielle FIDO2 **prête mais facultative** : exigée dès qu'une clé est inscrite dans `deploy/signataires-autorises` (copie posée par `install.sh` dans `/etc/vaeom/signataires-autorises`), aucune ne l'est (choix du 2026-12-10, [ADR-012](docs/adr/012-signature-facultative.md)). Clés APT de NodeSource et de Caddy vérifiées par empreinte, dépôts tiers limités à `nodejs` et `caddy` ([ADR-006](docs/adr/006-installation-native.md), [MISE-A-JOUR.md](docs/MISE-A-JOUR.md), « Signature des versions »).
- **Publication** (S-03, S-38 à S-40) : miroir public toujours écrit par la clé de déploiement `MIROIR_CLE` (GitHub App prévue mais non retenue, ADR-012) ; job `signature` en tête de `release.yml` ; SBOM produite par un outil verrouillé, signée (Sigstore) et jointe à la release ; Semgrep, gitleaks et ZAP épinglés par empreinte ; règle ZAP 10049 en avertissement avec verdict ([DEPOT-GITHUB.md](docs/DEPOT-GITHUB.md), [ADR-007](docs/adr/007-miroir-public-https.md)).
- **Compilation isolée** (S-04, S-46) : compte `vaeom-compil`, `vaeom-dependances.service` (téléchargement, `npm ci --ignore-scripts`, Internet seulement) puis `vaeom-compilation.service` (`npm run build` **sans réseau**) ; `vaeom-maj` ne peut plus arrêter l'application, n'écoute que sur son socket et 8081, n'atteint pas les réseaux privés, filtre d'appels système.
- **Mise à jour** (S-21, S-41, S-43, S-44, S-65) : automatique seulement 72 h après la date signée du tag (le bouton reste immédiat) ; `transfer.fsckObjects` ; socket Unix et jeton de santé dérivé ; pas de restauration automatique de la base sur une trace de plus de 15 minutes ; réponses de l'updater bornées.
- **Comptes** (S-05, S-09, S-14, S-15, S-23 à S-27, S-50, S-52) : ralentissement par couple (compte, adresse IPv4 ou /48 IPv6) au lieu du verrouillage, rafales journalisées (`auth.rafale`) ; double authentification TOTP facultative ; mots de passe courants refusés ; rotation réelle de la session au changement de mot de passe ; sessions listées, plafonnées et purgées toutes les 10 minutes ; même réponse à l'inscription que l'adresse existe ou non ; même 401 pour un compte désactivé ; calculs argon2 simultanés limités.
- **Droits et données** (S-06, S-08, S-10 à S-13, S-28 à S-31, S-61, S-64) : voir ci-dessus ; un PATCH sans effet n'écrit rien (corps vide : 400) ; limites de débit sur les listes, archives et journal.
- **Serveur** (S-17 partiel, S-18, S-20, S-22, S-45, S-47 à S-49, S-66) : `vaeom.service` limité à la boucle locale et au port 8080 ; composant du certificat sans D-Bus, écriture réduite à `/etc/vaeom/caddy`, 3 dépôts en 10 minutes (`sudo vaeom certificat-relancer` en cas de blocage) ; confirmation sur le serveur d'un changement d'émetteur, ancienne clé sauvegardée lisible par root seulement ; Caddy durci (délais de réception, `ProtectSystem=strict`, seule capacité `CAP_NET_BIND_SERVICE`) ; sorties relayées au terminal de root filtrées ; commandes console dans le bac à sable du service.
- **HTTP et journal** (S-16, S-32 à S-36, S-55, S-57 à S-59, S-63) : `index.html` en `no-store` ; délais Fastify (30 s par requête, 2 min sans activité) ; `X-Frame-Options: DENY` ; requête non sûre sans `Origin` ni `Sec-Fetch-Site` refusée ; erreurs internes de Fastify remplacées par des messages en français ; rejets anonymes regroupés dans le journal ; audit des tickets réduit au numéro et à la catégorie ; suppression de tâche et changement de calendrier journalisés.
- **Dépendances** (T-03, T-04) : `cross-spawn` 7.1.2 (exemption ciblée du délai de 14 jours jusqu'au 2026-12-14), `eslint` 10.15.0 ; `npm audit` à 0, développement compris.
- Preuves : [OWASP-TOP10](docs/securite/OWASP-TOP10.md), [ASVS](docs/securite/ASVS.md), [modèle de menaces](docs/securite/MODELE-MENACES.md) ; écarts acceptés : [EXCEPTIONS](docs/securite/EXCEPTIONS.md).

**Limites connues**
- **Versions non signées** (ADR-012) : un accès en écriture au miroir public (compte `DRACORIX`, secret `MIROIR_CLE`) suffit pour faire installer du code sur les serveurs. Inscrire une clé FIDO2 rétablit la signature obligatoire.
- Double authentification facultative (ASVS niveau 2 la demande pour tous : décision produit) ; secret TOTP non chiffré en base ; pas de réauthentification avant les opérations sensibles ; cookie de session persistant gardé.
- Compteurs du ralentissement en mémoire (remis à zéro au redémarrage) ; pas de cookie « appareil connu ».
- Les versions compilées appartiennent toujours à `vaeom-maj` ; analyse X.509 du composant du certificat toujours faite en root ; pas de liste de révocation d'une version publiée.
- L'identifiant de connexion reste visible des membres dans le détail d'une équipe ; l'ancienne adresse n'est pas prévenue d'un changement d'e-mail (aucun envoi de courrier).
- Détail et dates de revue : [EXCEPTIONS](docs/securite/EXCEPTIONS.md).

## v0.20.2d (2026-12-01)
Documentation seulement, rien à relancer sur le serveur. Recette du certificat de l'AD validée en v0.20.1 sur un vrai serveur.
- **Dépannage** ([INSTALLATION.md](docs/INSTALLATION.md), section 12) : adresse officielle en IP, autorité manquante nommée, certificat du serveur déposé comme autorité, « Caddy n'a pas répondu en 30 s », vrai refus de Caddy, poste qui avertit encore (inspection HTTPS par un antivirus).
- **Tutoriel [Certificat de l'AD](docs/tutoriels/certificat-ad-cs.md)** : tableau des messages fréquents et de ce qu'il faut faire. Aide de l'application (administration du serveur) : mêmes cas.
- **Règles pour les développeurs** ([MISE-A-JOUR.md](docs/MISE-A-JOUR.md), 11 à 13) : le composant du certificat ne contacte jamais le réseau ; recette avec un vrai certificat d'AD avant publication ; messages d'échec qui disent la vraie raison ; `install.sh` toujours retéléchargé.
- ADR-008 et ADR-010 : points vérifiés sur un vrai serveur le 2026-12-01 ; [registre des incidents](docs/exploitation/INCIDENTS.md) : correction validée.

## v0.20.1b (2026-12-01)
- **Relancer `sudo bash install.sh` une fois après la mise à jour, avec le script retéléchargé** (`DEPLOY_VERSION` 4) : `curl -fsSLO https://raw.githubusercontent.com/DRACORIX/vaeom_task_manager/production/deploy/install.sh`. Le Caddyfile et le composant du certificat changent.

**Corrigé** (installation du certificat de l'AD, recette du 2026-12-01)
- **« configuration Caddy refusée par « caddy validate » » avec un certificat de l'AD** : Caddy cherchait à joindre le répondeur OCSP annoncé par le certificat ; sans accès réseau pendant la vérification, il restait bloqué jusqu'au délai de 30 s. Agrafage OCSP désactivé (`ocsp_stapling off`) ; un délai dépassé est désormais signalé comme tel, et un vrai refus affiche le message de Caddy dans *Dernière demande*. Après la mise à jour et la relance d'`install.sh`, redéposer le certificat : la demande et l'autorité restent enregistrées. Voir le [registre des incidents](docs/exploitation/INCIDENTS.md).
**Corrigé** (recette serveur de la v0.20.0)
- **Plus aucun tiret cadratin** dans l'interface et la documentation. Badges de fichier : le type seul avec ses extensions (« Certificat (.cer, .crt) », « Chaîne (.p7b) », « Clé privée (.key) », « PFX (.pfx, .p12) », « Demande (.csr) »). Cases vides : un mot (« aucun », « inconnu »). Titres du CHANGELOG : `## vX.Y.Z (date)`.
- **Import d'un certificat existant** : extensions attendues à côté de chaque titre (« Certificat (.crt, .cer, .pem) », « Clé privée (.key, .pem) », « Chaîne (.crt, .pem, .p7b) »).
- **Demande à l'AD : modifier le nom principal (CN) met à jour les noms couverts** (l'ancien CN y est remplacé, une adresse IP y reste). Avant, un CN modifié bloquait avec « le nom principal (CN) doit aussi figurer dans les noms couverts ».
- **Chaîne incomplète** : le message nomme l'autorité qui manque (« il manque l'autorité « … » qui a signé ce certificat ») et dit où la prendre sur `/certsrv` (enregistrement dans « Autorité de l'entreprise », ou chaîne .p7b par « Download certificate chain »).
- **Ancienne copie d'`install.sh`** : relancée après une mise à jour, elle notait la nouvelle version des fichiers d'installation sans poser ceux qu'elle ne connaissait pas (`vaeom-certs.timer` absent en v0.20.0). Le script connaît désormais sa propre version (`SCRIPT_DEPLOY_VERSION`) : trop ancien, il s'arrête avant la compilation avec la commande de téléchargement ; différent, il avertit. Page *Mises à jour* : « Téléchargez d'abord le nouveau install.sh ». Voir le [registre des incidents](docs/exploitation/INCIDENTS.md).
- **Certificat du serveur déposé dans « Autorité de l'entreprise »** (`certnew.cer`) : au lieu de « Aucune autorité dans ce fichier », la page dit qu'il s'agit du certificat d'un serveur, qu'il se dépose à l'étape 3 de l'assistant, et où trouver l'autorité sur `/certsrv` (libellés anglais et français).
- **Numéro de série** du certificat fourni affiché dans *Certificat en service* (pour le faire révoquer sur l'AD après un remplacement).
- Tutoriel [Certificat de l'AD](docs/tutoriels/certificat-ad-cs.md) : passer d'une adresse IP à un nom (DNS, `VAEOM_DOMAIN`, `VAEOM_ALIASES`), heure synchronisée, **recommencer au propre et révoquer** un certificat sur l'AD (`certsrv.msc` ou `certutil -revoke`).

## v0.20.0f (2026-11-30)
**Certificat HTTPS : choix du mode, demande à l'AD depuis l'interface** ([ADR-010](docs/adr/010-demande-de-certificat-ad-cs.md), acceptée le 2026-11-30)
- **Relancer `sudo bash install.sh` une fois** après la mise à jour (`DEPLOY_VERSION` 3) : composant root `vaeom-certs` étendu, nouvelle minuterie `vaeom-certs.timer` (relevé quotidien), `vaeom.service` modifié (dossier `/var/lib/vaeom-certs/demande-ad` inaccessible à l'application). Sans cette relance, tout fonctionne comme avant ; « Local » et « Demander à l'AD » restent grisés, l'import reste possible, et la page *Mises à jour* demande la relance. Aucune migration.
- **Nouveau certificat : trois choix** dans *Administration → Certificat* : **Local, généré automatiquement** (autorité interne de Caddy, renouvelé seul), **Demander à l'AD de l'entreprise** (assistant en 4 étapes), **Importer un certificat existant** (dépôt PEM, comme avant). Le passage au certificat local passe par le composant root, avec confirmation, contrôle et retour arrière automatique ; le certificat fourni et sa clé sont ensuite effacés du serveur.
- **Demande à l'AD (AD CS)** : le serveur crée la clé (RSA 3072, ou 2048 si l'AD refuse 3072) et la garde dans une zone que l'application ne peut pas lire ; il prépare la demande (`.csr`) à faire signer avec le modèle « Serveur Web » (page `/certsrv`, commande `certreq`, ou message prêt pour l'administrateur de l'AD). Noms pré-remplis (adresse officielle et autres adresses), **modifiables**, vérifiés par le serveur puis par root (pas de joker ; une IP seulement en nom supplémentaire ; avertissement si un nom ne mène peut-être pas au serveur). Une seule demande en attente, annulable, effacée après 30 jours.
- **Dépôt du fichier rendu par l'AD** : `.p7b` (conseillé), `.cer` en Base 64 ou binaire, reconnus au contenu. Messages clairs : « ceci est votre demande », « ceci est une clé privée : ne l'envoyez jamais » (non envoyé), PFX refusé, autre demande, ancien certificat, mauvais modèle (« Utilisateur »), chaîne incomplète. **Boîte de confirmation** avant l'installation (noms, émetteur, dates, type de clé, empreinte, correspondance avec la demande, chaîne vérifiée), puis un clic « Installer ».
- **Autorité de l'entreprise** enregistrée une fois (empreinte affichée en entier, à comparer avec l'administrateur de l'AD) : un simple `.cer` suffit ensuite ; téléchargement de l'autorité pour les postes hors domaine.
- **Types de fichier sans ambiguïté** : badge icône + texte (« Demande (.csr) », « Certificat (.cer, .crt) », « Chaîne (.p7b) », « Clé privée (.key) », « PFX (.pfx, .p12) »). Textes plus courts et plus simples.
- Nouveau tutoriel pas à pas : [Certificat de l'AD](docs/tutoriels/certificat-ad-cs.md) ; [INSTALLATION](docs/INSTALLATION.md) § 6 ter « depuis l'interface » (méthode manuelle gardée en secours) ; wiki *Serveur : secours et sauvegardes* mis à jour.

**Corrigé**
- **Mode « certificat interne » : plus de fausse alerte.** La page affichait « 0 jours restants » en rouge et un « Sujet » vide pour le certificat de 12 heures que Caddy renouvelle seul. Elle affiche maintenant « Renouvelé automatiquement », « Aucune action nécessaire », la durée en heures, la validité de l'autorité racine de Caddy (celle à installer sur les postes), et masque un « Sujet » vide. Le rouge est réservé au certificat fourni sous 30 jours, toujours avec une icône et « Expire bientôt » ; une alerte reste affichée si un certificat renouvelé seul est réellement expiré.

**Sécurité**
- Clé de la demande à l'AD : jamais lisible par l'application (`InaccessiblePaths`), jamais renvoyée ni journalisée ; nouvelle clé à chaque demande. Demande encodée en DER par root (aucun appel à openssl, aucun nom interpolé). DER et PKCS#7 lus par l'application avec un lecteur borné ; root ne vérifie que des certificats X.509 un par un. Clé privée (PEM, ou binaire DER : PKCS#8, PKCS#1, SEC1, PKCS#8 chiffré) et PFX refusés par le navigateur et par le serveur ; PKCS#7 accepté seulement comme chaîne de certificats (sans contenu ni signataire). Noms : caractères ASCII seulement (vérifiés avant la mise en minuscules), IP non spécifiée, de boucle locale ou IPv4 dans IPv6 refusées. Annulation d'une demande confirmée explicitement. Composant root : plus aucun effacement récursif dans la zone d'attente de l'application (un dossier non vide y est refusé et mis de côté) ; date d'expiration illisible = demande expirée ; clé en attente illisible = refus clair ; restes d'écriture et ancien certificat fourni effacés au passage suivant. Routes réservées à l'administrateur, limitées (création et annulation : 5 par heure), journalisées ; signal temps réel aux seuls administrateurs. Un ancien composant root refuse sans danger les nouveaux types de demande.

**Archivage : droits et retour arrière** (migration 23)
- **Nouveau droit d'équipe « Archiver, restaurer (tâches des autres) »**, séparé de « Supprimer, annuler (tâches des autres) ». Archiver ou restaurer la tâche d'un autre membre demande désormais « Archiver, restaurer » ; la supprimer ou l'annuler, toujours « Supprimer, annuler ». Sa propre tâche : « Ajouter des tâches » suffit, comme avant ; partages de calendrier personnel inchangés. **Personne ne perd de droit** : la mise à jour donne « Archiver, restaurer » à chaque membre et à chaque invitation en attente qui avaient « Supprimer » (une ligne au journal par membre, `equipe.droits_reprise`). Un responsable a les 8 droits (255).
- **Restaurer ce qu'on a archivé soi-même** : la personne dont l'action a archivé une tâche (bouton **Archiver**, ou passage à « faite » / « annulée » archivé aussitôt parce que l'auteur archive « immédiatement ») peut toujours la restaurer, même sans le droit, tant qu'elle voit encore la tâche (sortie de l'équipe ou sans « Voir » : non). L'archivage périodique (délai écoulé) ne donne ce droit à personne. Restaurer est désormais inscrit au journal (`tache.restauree`).
- **Onglet ouvert avant la mise à jour** : changer les droits d'un membre ou inviter depuis un onglet resté sur l'ancienne interface est refusé (« Nouvelle version installée : rechargez la page ») ; sinon cet onglet, qui ne connaît pas « Archiver, restaurer », l'aurait retiré sans le dire. L'interface envoie désormais la version chargée avec chaque écriture (`x-vaeom-version`).

**Corrigé**
- **« Annuler l'action » après le déplacement d'une tâche** (agenda, glisser-déposer ou « Déplacer ») : la tâche revenait à sa place, mais les personnes attribuées recevaient de nouveau la date à accepter (et une notification « replanifiée ») au lieu de retrouver leur attribution telle qu'avant. Le serveur garde désormais, au moment du déplacement, l'état de chaque attribution (acceptée, en attente, autre date proposée) et le remet exactement, sans rien redemander ni notifier ; la notification du déplacement disparaît de leur cloche. Un rappel reporté ou marqué « vu » entre-temps garde son report. Seule la personne qui a déplacé la tâche peut annuler, dans les 5 minutes et tant que la tâche n'a pas changé entre-temps (`POST /api/tasks/:id/annuler-deplacement`, journal `tache.deplacement_annule`).
- **Accents perdus en fin d'installation** : `install.sh` affichait « Identifiants initiaux dj rcuprs » au lieu de « déjà récupérés ». Le filtre de sécurité (`tr -cd '[:print:]'`) retirait aussi les lettres accentuées ; il ne retire plus que les caractères de contrôle (`sed`, en UTF-8).
- **Rappel « maintenant » échu avec jusqu'à une seconde de retard** (et test `planning.test.ts` instable en CI, une fois sur 60 environ) : les instants stockés sans millisecondes (`…:00Z`) étaient comparés en texte à un « maintenant » qui en avait (`…:00.123Z`). `/api/reminders/due` et `/upcoming` comparent désormais à la seconde, au même format ; le format stocké ne change pas (les rappels déjà vus le restent).

**Ajouté**
- **Registre des incidents** d'installation et de mise à jour ([docs/exploitation/INCIDENTS.md](docs/exploitation/INCIDENTS.md)) : symptôme exact, diagnostic, cause, correction et garde-fou de chaque problème constaté sur un serveur réel.
- **Garde-fous contre le retour de l'incident v0.19.2** : test `durcissement-maj.test.ts` (ni `RestrictSUIDSGID`, ni `SystemCallFilter`, ni `MemoryDenyWriteExecute` dans `vaeom-maj.service` tant que l'extraction passe par tar) ; un échec de `tar` « Function not implemented » ou `ENOSYS` indique désormais quoi faire ; recette **par le bouton** sur un vrai serveur avant toute publication qui touche `deploy/` ou l'updater ([MISE-A-JOUR.md](docs/MISE-A-JOUR.md)).
- Nettoyage : restes de dossiers de travail temporaires supprimés (hors dépôt).

## v0.19.2b (2026-11-27)
**Le bouton « Mettre à jour » installe de nouveau**
- **Relancer `sudo bash install.sh` une fois** (le bouton d'une v0.19.1 n'y arrive qu'avec le fichier d'appoint décrit dans [INSTALLATION](docs/INSTALLATION.md), § Dépannage ; la page *Mises à jour* demande ensuite la relance) : seul `vaeom-maj.service` change (`DEPLOY_VERSION` 2). Aucune migration.

**Corrigé**
- **Mise à jour par le bouton ou automatique impossible** sur Ubuntu récent (noyau 7.0, systemd 259, GNU tar 1.35) : « Échec avant remplacement : tar : code 2 (… Cannot open: Function not implemented) ». Avec `RestrictSUIDSGID=yes`, dans `vaeom-maj.service`, `tar` échouait sur certains fichiers en extrayant la nouvelle version (cause confirmée par strace : appel `openat2` refusé sans condition par ce filtre, sans repli de `tar`). L'option est retirée de ce seul service ; `vaeom-maj` reste hors du groupe `vaeom`, sans capacité et avec `NoNewPrivileges` : il ne peut créer de bit setuid/setgid que pour lui-même, et les versions sont remises en lecture seule (bits effacés) ([EXCEPTIONS](docs/securite/EXCEPTIONS.md)). Aucune donnée n'était touchée : l'échec arrive avant toute bascule. Constaté en recette sur serveur réel : l'updater de la v0.15.1 avait mis de côté la 0.19.0 puis la 0.19.1.
- Dépannage et contournement immédiat documentés ([INSTALLATION](docs/INSTALLATION.md), § Dépannage).

## v0.19.1b (2026-11-27)
**Mise à jour plus sûre**
- **Relancer `sudo bash install.sh` sur les serveurs existants**, une fois, après la mise à jour : nouvelle version de `vaeom-maj.service` (compilation en priorité basse) et première écriture de `/etc/vaeom/deploy-version`. Sans cette relance, tout fonctionne, mais la page *Mises à jour* affiche « Cette version demande aussi de relancer install.sh » et les mises à jour automatiques suivantes attendent.
- Aucune migration propre à cette version. Depuis la v0.15.1, la mise à jour passe directement à cette version (migrations 17 à 22), désormais en une seule transaction.

**Corrigé**
- **Migration en échec au milieu** (bloquant) : toutes les migrations en attente s'appliquent dans **une seule transaction** ; un échec annule tout et la base reste au schéma de départ, que l'ancienne version rouvre telle quelle après le retour arrière. Avant, la base restait à moitié migrée, les redémarrages en boucle refaisaient des sauvegardes jusqu'à effacer la seule au schéma de départ, et le retour arrière était refusé : service arrêté.
- **Sauvegarde d'avant migration** : réutilisée pendant des redémarrages en boucle de la même version (plus de nouvelle copie à chaque démarrage) ; celle que désigne `last-migration.json` n'est jamais supprimée par l'élagage (5 gardées).
- **Restauration** : une base restée entre deux schémas (migration interrompue par une ancienne version) est aussi restaurée (schéma entre `fromSchema` exclu et `toSchema` inclus).
- **Réglages perdus** : relancer `install.sh` effaçait les réglages facultatifs ajoutés à la main (`LOG_LEVEL`, `SESSION_*`, `JOURNAL_*`, `EVENTS_*`, `CHECK_INTERVAL_HOURS`, `KEEP_RELEASES`, `HEALTH_TIMEOUT_SEC`) ; ils sont maintenant relus et conservés. `KEEP_RELEASES` est aussi respecté par le nettoyage d'`install.sh`.
- **Onglet resté sur l'ancienne interface** après une mise à jour : un fichier compilé disparu (`/assets/…`) renvoie un vrai 404 au lieu de la page d'accueil ; l'onglet se recharge une fois de lui-même (jamais en boucle) ; sinon la page affiche « Cette page n'a pas pu s'afficher » avec un bouton **Recharger**.

**Ajouté**
- **Contrôle d'intégrité** (`PRAGMA quick_check`) de la base avant la sauvegarde et de la sauvegarde produite : base endommagée = aucune migration, arrêt en code 3 (pas de redémarrage en boucle) et message « Base endommagée » dans le journal.
- **Fichiers d'installation versionnés** (`deploy/DEPLOY_VERSION`) : la page *Mises à jour* signale quand la version en service demande de relancer `install.sh`, avec la commande ; la mise à jour automatique d'une telle version est suspendue (le bouton reste possible). Un test échoue si `deploy/` change sans incrément.
- **Contrôle de santé de l'updater** : retour arrière lancé sans attendre 120 s si l'application redémarre en boucle.
- **Compilation en priorité basse** (`Nice=10`, `CPUWeight=20`, `IOWeight=20`) : l'application reste fluide pendant une mise à jour.
- Documentation : pas de retour arrière après validation, restauration manuelle depuis `backups/pre-*.db`, liste de ce que le bouton ne déploie pas ([MISE-A-JOUR.md](docs/MISE-A-JOUR.md)) ; note dans l'[ADR-006](docs/adr/006-installation-native.md).

**Revue du lot**
- Haut, corrigé : la sauvegarde d'avant migration n'est plus réutilisée sur la seule concordance de version et de schéma. Scénario : une mise à jour échoue, l'ancienne version tourne plusieurs jours, la mise à jour est relancée et réutilisait la vieille sauvegarde ; un retour arrière l'aurait restaurée, perdant en silence tout ce qui avait été saisi entre-temps. Réutilisation désormais limitée aux sauvegardes de moins de 10 minutes (horodatage du nom du fichier) dont l'empreinte du contenu de la base (SHA-256 de toutes les lignes, notée dans `last-migration.json`, champ ignoré par les `restore.ts` antérieurs) est inchangée ; sinon nouvelle copie.
- Bas, corrigés : la transaction n'envoie plus de `ROLLBACK` quand SQLite l'a déjà annulée (l'erreur d'origine, disque plein ou erreur d'entrée-sortie, n'est plus masquée) ; le schéma de la sauvegarde (copie neuve ou réutilisée) est contrôlé ; la page *Mises à jour* demande aussi de relancer `install.sh` au premier passage depuis la 0.15.1 (dossier de version assemblé sans `DEPLOY_VERSION`) ; variables renommées sans ambiguïté : `RELEASE_DEPLOY_VERSION_FILE` (fichier du dossier de version) et `INSTALLED_DEPLOY_VERSION_FILE` (`/etc/vaeom/deploy-version`, application et updater).

**Temps réel complet**
**Corrigé (ce qui ne se mettait pas à jour sans recharger)**
- **Partages de calendrier** : création, droits, acceptation, refus, retrait se voient aussitôt chez les deux personnes, même avant acceptation (la page Partages et le tableau de bord ne s'interrogent plus toutes les 5 min).
- **Compte désactivé ou supprimé** : ses tâches (attribuées, où il est partie, dont il est l'auteur), les équipes dont il était membre, ses absences et ses partages se relisent chez qui les voyait (audience relevée avant la suppression en cascade).
- **Membres d'équipe** : retirer un membre ou lui ôter « voir » fait relire les tâches où il était attribué chez leurs lecteurs ; une entrée ou une sortie d'équipe fait relire les absences des membres qui voient l'équipe.
- **Invitations d'équipe** : envoi, retrait et réponse (acceptée ou refusée) mettent à jour la liste des invitations en attente chez les gestionnaires de l'équipe, et chez la personne invitée sur ses autres appareils.
- **Jours fériés et fuseau de l'instance** : changés par l'administrateur, ils se relisent chez toutes les personnes connectées (le fuseau fait aussi relire tâches et absences).
- **Support** : nouveau ticket, réponse ou changement de statut se voient chez l'auteur et les administrateurs.
- **Séries** : « Arrêter la série » prévient même si aucune occurrence n'est retirée ; les rappels à venir et le détail d'une série font partie des relectures des tâches.
- **Son compte** : rôle changé (sous-administrateur nommé ou révoqué), profil, photo et préférences se mettent à jour sur ses autres appareils ; nom et photo changés se relisent chez les membres de ses équipes et ses partenaires de partage. Notifications lues : la cloche des autres onglets et appareils suit.

**Ajouté**
- **« Nouvelle version installée, Recharger »** : après une mise à jour, les pages déjà ouvertes l'annoncent par un bandeau non bloquant (bouton Recharger ou Plus tard, annoncé aux lecteurs d'écran). Le flux temps réel commence par la version du serveur (`event: hello`).
- **« Temps réel indisponible »** : mention discrète sous le numéro de version quand le flux est refusé (429, 503) ou échoue trois fois de suite ; elle disparaît dès la reconnexion.

**Modifié**
- **Fermeture voulue du flux** (déconnexion, compte désactivé ou supprimé, mot de passe réinitialisé, session invalide) : le serveur l'annonce (`event: fin`) et le navigateur retente aussitôt, ce qui le ramène à la page de connexion sans attendre.
- **Sobriété** : un onglet en arrière-plan marque les données à relire sans les relire, puis relit seulement ce qui est affiché à son retour ; une donnée déjà relue depuis le signal (l'auteur d'une modification) n'est pas relue une seconde fois ; la cloche ne s'interroge plus que toutes les 5 min en filet (au lieu de 30 s) ; invitations, « à décider » et partages du tableau de bord ne s'interrogent plus (signaux) ; les rappels gardent leur relecture à la minute (ils dépendent de l'heure).
- **Limite de débit** : 300 requêtes par minute **par compte** quand la requête porte une session valide, sinon par adresse IP. Des collègues derrière la même adresse (NAT, mandataire) ne se partagent plus le quota ; un cookie forgé ou inconnu reste compté sur l'IP ([OWASP-TOP10](docs/securite/OWASP-TOP10.md), A06).

**Sécurité**
- Le flux ne porte toujours que des types d'une liste fermée (nouveaux : `shares`, `calendrier`, `support`, `compte`), plus la version de l'application en tête ; aucun signal sur une réponse non 2xx ; seules les personnes qui voient ou voyaient l'objet sont prévenues.

**Revue de sécurité de la version**
- Aucun constat critique ni haut. Corrigé :
  - les refus du contrôle d'accès (401 sans session, origine refusée, jeton CSRF invalide, mot de passe temporaire, rôle insuffisant) sont désormais comptés par la limite de débit : la session est seulement résolue avant la limite, le contrôle a lieu après (avant la lecture du corps) ;
  - limites de connexion et d'inscription : adresse IPv6 regroupée par /64 (une machine ne contourne plus la limite en changeant d'adresse dans son bloc) ;
  - invitation de partage de calendrier et ouverture de ticket de support gardent une limite par adresse IP (anti-spam par plusieurs comptes) ; les autres limites de route sont comptées par compte ;
  - nom ou photo changés : signal seulement s'ils changent réellement (un e-mail changé seul ne prévient que soi), et jamais vers un partage en attente (n'importe qui peut en créer un : il ne doit pas servir à observer une personne) ; idem pour un compte désactivé ou supprimé ;
  - une erreur en calculant qui prévenir est journalisée sans jamais empêcher l'écriture ni modifier la réponse.

## v0.19.0f (2026-11-26)
**Planning à côté du formulaire de tâche, glisser-déposer dans l'agenda, case vide « créer ou caler », droit de restauration, ménage**
- **Les v0.17.0 et v0.18.0 n'ont jamais été publiées** : cette version les inclut. Depuis la v0.16.0, appliquer aussi leurs notes ci-dessous (migrations 20 à 22, **relancer `sudo bash install.sh`** une fois pour le composant du certificat).
- Aucune migration propre à cette version.

**Ajouté**
- **Planning dans le formulaire de tâche** : en ajoutant ou en modifiant une tâche, un planning de 1, 2 ou 3 jours s'affiche à côté du formulaire (replié dessous sur petit écran). On y navigue de jour en jour ou à une date choisie, on voit la tâche posée en pointillés et la charge de chaque journée, et un clic sur un créneau remplit jour, début et fin en gardant la durée. Les chevauchements, absences, jours fériés et dates passées sont signalés en direct, sans bloquer l'enregistrement. Le planning se met à jour en temps réel et reste en lecture seule sans le droit de replanifier.
- **Agenda, case vide** : un clic propose « Nouvelle tâche ici » ou « Caler une tâche existante… » (liste des tâches du calendrier, celles à planifier d'abord, avec recherche).
- **Agenda, glisser-déposer** : une tâche prévue se glisse vers un autre jour (heures gardées), un autre créneau (au quart d'heure, durée gardée) ou la ligne « Journée » (heures retirées). Chaque déplacement demande une confirmation qui rappelle l'ancienne et la nouvelle place et signale chevauchements, absences, fériés, jours non travaillés et dates passées ; « Annuler l'action » remet la tâche à sa place. Une occurrence de tâche récurrente déplacée reste dans sa série ; les autres dates ne bougent pas.

**Modifié**
- **Restaurer une tâche archivée** demande désormais le même droit que l'archiver : sa propre tâche d'équipe avec « Ajouter » (ou « Supprimer »), celle d'un autre avec « Supprimer, annuler, archiver » ; « Modifier » ne suffit plus ([ADR-004](docs/adr/004-modele-de-droits.md)). Un auteur réduit à « voir » ou sorti de l'équipe ne supprime, n'annule, n'archive ni ne restaure plus ses anciennes tâches d'équipe.
- [ADR-009](docs/adr/009-taches-recurrentes.md) (tâches récurrentes) acceptée.

**Revue de sécurité de la version**
- Aucun constat critique, haut ou moyen. Corrigé : la liste « Caler une tâche » est filtrée et triée par le serveur (`GET /api/tasks?ouvertes=1` : ni faites ni annulées, tâches à planifier d'abord, 500 au plus), au lieu de lire jusqu'à 2 000 tâches où celles sans date passaient en dernier ; « Nouvelle tâche ici » sur la case de 23 h préremplit une fin à 23:59 (et non 24:00, refusée) ; contrôle de la restauration fait sans condition.
- À savoir : « Annuler l'action » après un déplacement est un second déplacement ; les personnes attribuées reçoivent la date d'origine en nouvelle proposition. Un membre avec « Modifier » sans « Supprimer » qui marque « faite » la tâche d'un autre, archivée aussitôt par la préférence de l'auteur, ne peut pas la restaurer lui-même (l'auteur ou un responsable le peut).

**Ménage**
- Sans changement de comportement : 51 exports inutilisés rendus locaux (serveur, updater, interface) ; deux fonctions recopiées remplacées par un import (réglages dans `bootstrap.ts`, `minutes()` dans le mini-agenda) ; documentation périmée corrigée (tags signés toujours prévus, lien `releases/courante`, état réel de l'ADR-005).

## v0.18.0f (2026-11-26)
**Tâches récurrentes, droits fins dans les tâches d'équipe, temps réel partout, certificat HTTPS changé depuis l'administration, export JSON du journal**
- **Relancer `sudo bash install.sh` sur les serveurs existants**, une fois, après la mise à jour. Il installe le composant root du certificat ([ADR-008](docs/adr/008-certificats-administration.md)) : programme `/usr/local/libexec/vaeom-certs/` (`vaeom-certs.mjs`, `verif.mjs`, `root:root`), unités `vaeom-certs.service` (oneshot root durci) et `vaeom-certs.path` (surveillance de la zone d'attente), zone `/var/lib/vaeom-certs` (`root:vaeom` 0750, `attente/` `vaeom` 0700, `travail/` root 0700) et `/etc/caddy/certs` toujours créé (`root:caddy` 0750). Il met aussi à jour `vaeom.service` (écriture dans `/var/lib/vaeom-certs/attente` seulement ; `/var/lib/vaeom-certs/travail` et `/etc/caddy/certs` inaccessibles) et la commande `vaeom` (`vaeom journaux certs`, `vaeom statut` avec `vaeom-certs.path`). Sans cette relance, tout fonctionne sauf *Administration → Certificat*, qui affiche « Composant d'installation absent ».
- **La v0.17.0 n'a jamais été publiée** : cette version l'inclut. Depuis la v0.16.0, appliquer aussi les notes de la v0.17.0 ci-dessous (migration 20).
- **Migrations 21 et 22 à la mise à jour** (base sauvegardée avant, comme toujours) : tables des tâches récurrentes, index des notifications par tâche.

**Corrigé**
- Notification « Tâche archivée » : le lien ouvre directement la vue Archives (`/taches?vue=archives`) au lieu de la page Tâches.
- Notification « droits » d'un partage de calendrier : le droit s'y appelle toujours « Supprimer » (le nouveau libellé des équipes ne s'y applique pas).
- Page Journal : toutes les actions inscrites ont un libellé lisible (comptes supprimés ou exportés, sous-administrateurs, photos de profil, partages de calendrier, motifs d'absence, mises à jour, pertes du journal…) ; nouvelles familles de filtre « Partages de calendrier », « Photos de profil », « Mises à jour », « Absences ».

**Ajouté**
- **Tâches récurrentes** ([ADR-009](docs/adr/009-taches-recurrentes.md)) : « + Répéter » dans la fenêtre de création d'une tâche (une date est demandée).
  - Fréquences : chaque jour (tous les 1 à 31 jours, option **jours ouvrés seulement**), chaque semaine (1 à 52 semaines, jours choisis, « Du lundi au vendredi » en un clic), chaque mois (1 à 12 mois : le 15, le 2e mardi, le dernier vendredi, le premier ou le dernier jour ouvré ; le 31 devient le dernier jour d'un mois plus court), chaque année (1 à 10 ans).
  - Jours ouvrés : jours non travaillés de la personne (série personnelle) ou samedi et dimanche (série d'équipe), plus les jours fériés de l'instance ; les jours non ouvrés sont sautés, pas décalés.
  - Fin de la série : jamais, jusqu'au …, ou après N fois (1 000 au plus).
  - Résumé en clair (« Toutes les semaines le mardi et le jeudi, jusqu'au 31/12/2026 ») et 5 prochaines dates, calculés par le serveur.
  - Chaque occurrence est une vraie tâche (statut, liste, attributions, archivage), créée jusqu'à **90 jours** à l'avance ; le serveur prolonge les séries au démarrage puis toutes les heures.
  - Modifier ou supprimer une occurrence : **Cette occurrence seulement** ou **Cette occurrence et les suivantes** (les suivantes non commencées sont recréées avec les nouvelles valeurs ; une occurrence supprimée seule n'est jamais recréée). **Arrêter la série** retire les occurrences à venir non commencées.
  - Personnes attribuées : prévenues une fois ; accepter une occurrence accepte aussi les suivantes.
  - Icône de répétition (le survol donne la règle) sur les cartes de la page Tâches et dans l'agenda.
- **Droits fins dans une tâche d'équipe** ([ADR-004](docs/adr/004-modele-de-droits.md)) :

  | Action | Sa tâche | Tâche d'un autre |
  |---|---|---|
  | Modifier | toujours | « Modifier » |
  | Replanifier | toujours | « Replanifier » |
  | Annuler, archiver, supprimer | avec « Ajouter » ou « Supprimer » | « Supprimer » |
  | Restaurer | toujours | « Modifier » |

  - Le droit 16 s'appelle désormais « **Supprimer, annuler, archiver (tâches des autres)** ». Tâche personnelle (calendrier partagé) : règles inchangées (annuler et archiver = « Modifier », supprimer = « Supprimer »).
  - **Tâche archivée = lecture seule** tant qu'elle n'est pas restaurée (modifier, cocher, répondre à une attribution, annuler : 409) ; la supprimer reste permise (ménage des archives).
  - Les boutons **Annuler** (ou Rétablir) et **Archiver** n'apparaissent qu'avec le droit correspondant ; **Restaurer** est grisé sans lui.
  - Droits par défaut d'un nouveau membre : **voir, ajouter et modifier** (au lieu de voir et ajouter) ; un responsable repassé membre les reçoit aussi.
- **Équipes** : **Ouvrir l'espace de l'équipe** en haut à droite ; **Supprimer l'équipe** en bas à droite, avec un récapitulatif et un compte à rebours de 5 s. **Nommer responsable** et **Repasser membre** demandent une confirmation (droits avant et après, la personne est prévenue) ; **Retirer** aussi, avec 5 s de compte à rebours. Échap ou **Annuler** abandonne.
- **Pages Tâches** : **Archives** et **Nouvelle tâche** à droite, sur la ligne de la recherche ; l'adresse `/taches?vue=archives` ouvre directement les archives.
- **« Tout le monde »** en tête de la liste « Attribuer à » : coche ou décoche tous les membres attribuables (pas seulement ceux affichés par la recherche) ; désactivée au-delà de 20 personnes, la limite du serveur.
- **Temps réel partout** : après toute modification réussie d'une tâche, d'une équipe (membres, droits, nom), d'une étiquette, d'une absence ou d'un partage de calendrier, les personnes concernées voient le changement sans recharger (listes, agenda, tableau de bord, archives, rappels, pages des équipes, absences).
- **Certificat HTTPS depuis l'administration** (*Administration → Certificat*, administrateur seulement, [ADR-008](docs/adr/008-certificats-administration.md)) :
  - dépôt PEM par glisser-déposer ou choix de fichiers (certificat, clé privée non chiffrée, chaîne, ou chaîne complète en un fichier ; rôle de chaque fichier reconnu à son contenu) ;
  - aperçu : sujet, noms couverts, émetteur, dates, empreinte SHA-256, chaîne ; erreurs bloquantes (clé qui ne correspond pas, adresse officielle non couverte, moins de 7 jours de validité, algorithme faible, certificat d'autorité ou sans usage serveur) et avertissements (moins de 30 jours, autre adresse non couverte, autorité inconnue du serveur, chaîne remise dans l'ordre) ;
  - confirmation, puis 5 s d'attente, si l'**émetteur change** ou si l'installation **quitte le certificat interne ou Let's Encrypt** ;
  - installation par le composant root, qui revérifie tout, recharge Caddy, contrôle le certificat présenté et `/healthz`, avec **retour arrière automatique** en cas d'échec ; suivi en direct dans la page ;
  - PFX / PKCS#12 : plus tard (la page indique comment le convertir en PEM) ;
  - console : `sudo vaeom journaux certs`, `sudo vaeom statut` (montre aussi `vaeom-certs.path`).
- **Export du journal en JSON** (Administration → Journal) : choix **CSV** ou **JSON** à côté du bouton **Exporter**, pour les requêtes comme pour les événements.

**Sécurité**
- Droits des tâches calculés en un seul endroit (`task-rights.ts`) ; nouveaux indicateurs `Task.canCancel` et `Task.canRestore`, `canEdit`, `canReschedule`, `canLabel`, `canCheck`, `canArchive` faux pour une tâche archivée ; chaque route revérifie (annuler ou rétablir, archiver, supprimer : 403 sans le droit ; archivée : 409).
- Temps réel : un signal ne part qu'après une réponse 2xx, vers qui voyait l'objet avant l'écriture et qui le voit après ; jamais vers qui ne le voit ni avant ni après ; une requête refusée ne signale rien. Le signal ne contient aucune donnée (le navigateur relit l'API, droits appliqués).
- Notification « Tâche archivée » encore non lue : supprimée de chaque cloche quand la tâche est restaurée.
- Tâches récurrentes : règle fermée validée par le serveur (`.strict()`, bornes partout, dates 2000 à 2199), génération bornée (150 occurrences par série et par passage, 1 000 séries par passage) et idempotente (une seule occurrence par date) ; gérer la série d'une équipe suit la règle des tâches (l'auteur avec « Ajouter » ; une autre personne avec « Supprimer », plus « Modifier » et « Ajouter » pour « et les suivantes »), celle d'un calendrier personnel son seul propriétaire ; série invisible = 404 ; audit `tache.serie_creee`, `tache.serie_modifiee`, `tache.serie_supprimee`, `tache.serie_arretee` par identifiants et nombres seulement.
- Certificat : nouvelle frontière **vaeom → root** limitée à un dépôt de fichiers à noms fixes (aucun droit polkit, aucun socket), décrite dans l'ADR-008 et le [modèle de menaces](docs/securite/MODELE-MENACES.md). Routes `GET /api/admin/certificat`, `POST /api/admin/certificat/analyse` (30 par 10 min) et `POST /api/admin/certificat` (10 par heure) réservées à l'administrateur, corps de 200 Kio au plus ; la clé n'est jamais renvoyée, journalisée ni écrite en base. Audit : `certificat.depose`, puis `certificat.installe`, `certificat.refuse`, `certificat.retour_arriere` ou `certificat.echec_critique` (empreinte, sujet, émetteur, dates, confirmations).
- Export JSON du journal : mêmes contrôles que le CSV (administrateur seul, filtres stricts, 100 000 lignes, 120 s, un export à la fois) ; chaque objet passe par `JSON.stringify` (fichier toujours valide) ; l'audit `journal.export` indique le format.
- Revue de sécurité de la v0.18.0 :
  - Séries (`/api/series`) : même règle que les tâches (`seriesRightsOf`) ; l'auteur doit avoir « Ajouter » ; une autre personne, « Supprimer » pour supprimer ou arrêter, et « Modifier » + « Ajouter » + « Supprimer » pour « et les suivantes » (403 sinon).
  - Sortir sa tâche d'une équipe exige le droit de la supprimer dans cette équipe (« Ajouter » pour la sienne) : on ne contourne plus « Supprimer » en la sortant puis en la supprimant.
  - Série orpheline : arrêtée au retrait du membre, à la perte de « Ajouter » et à la désactivation du compte (même transaction), et par le balayage si l'auteur n'est plus actif ou n'a plus « Ajouter » ; audit `tache.serie_arretee` sans contenu.
  - Certificat : un traitement interrompu (arrêt de la machine, délai) est repris au lancement suivant, y compris au démarrage (`vaeom-certs.service` activé) : configuration d'avant restaurée, Caddy rechargé, état `retour_arriere`. Côté application, un `en_cours` ou une demande sans nouvelle depuis 10 minutes est affiché « interrompu » et ne bloque plus un dépôt.
  - Certificat : plus de verrou fichier persistant ; la zone d'attente est vidée dans tous les cas d'erreur (`caddy.env` illisible, zone mal réglée, `demande.json` qui est un dossier), état `refuse` avec la raison : plus de boucle de `vaeom-certs.path`.
  - Récurrence : 50 séries actives par personne et 200 par équipe (409), 20 créations ou « et les suivantes » par 10 minutes et par personne (429).
  - Occurrence changée de calendrier : elle sort de sa série ; les routes de la série ne touchent que les occurrences de son calendrier et de son propriétaire.

**Technique**
- Migration 21 (`taches-recurrentes`) : tables `task_series` (règle, tâche modèle, dates de début et de fin, curseur `generated_until`, arrêt) et `task_series_skips` (occurrences supprimées seules) ; colonnes `tasks.series_id`, `tasks.series_date` ; index `task_series_extend`, `task_series_owner`, `task_series_team` et index unique partiel `tasks_series(series_id, series_date)`. Migration 22 (`notifications-par-tache`) : index `notifications_task(task_id)` (restauration, retrait d'une attribution, suppression en cascade sans parcourir la table).
- API des séries : `GET /api/series/:id`, `POST /api/series/apercu`, `PUT /api/series/:id/suivantes`, `DELETE /api/series/:id/occurrences/:taskId`, `POST /api/series/:id/arreter` ; `recurrence` dans `POST /api/tasks` ; `Task.seriesId`, `Task.recurrenceSummary`. Règle et résumé partagés (`packages/shared/src/recurrence.ts`), génération et balayage horaire (`apps/server/src/recurrence.ts`). L'ADR-009 remplace le point 5 de l'ADR-005 (occurrences calculées) pour les tâches.
- Temps réel (`apps/server/src/signals.ts`) : signaux `tasks`, `teams` et `absences` ajoutés à `notifications` et `invitations` ; un seul point branché sur les routes (relevé de l'audience avant l'écriture, puis après une réponse 2xx ; rien si personne n'écoute, rien si l'objet n'a pas changé). Navigateur (`apps/web/src/lib/live.ts`) : anti-rebond, une seule relecture 300 ms après le dernier signal d'une rafale, 2 s au plus après le premier.
- Export du journal : paramètre `format=csv|json` (défaut `csv`) de `GET /api/admin/journal/export`. JSON : tableau d'objets écrit en flux, `application/json`, sans BOM, fichier `vaeom-journal-<source>-<horodatage>.json`, dates ISO 8601 en UTC. Champs des requêtes : `date`, `methode`, `route`, `statut`, `dureeMs`, `identifiant`, `nom`, `ip`, `taille` ; des événements : `date`, `evenement`, `identifiant`, `nom`, `identifiantSaisi`, `ip`, `detail`. Export interrompu (120 s) : dernier objet `{"interrompu": true, "message": "…"}`, tableau refermé.
- Certificat : variable `CERTS_DIR` (`/var/lib/vaeom-certs` par défaut, chemin absolu), dossier de l'état écrit par root et de la zone d'attente ; `deploy/certs/verif.mjs` (validations, module sans dépendance partagé par root et l'application), `deploy/certs/vaeom-certs.mjs`, `deploy/systemd/vaeom-certs.{service,path}` ; `install.sh --desinstaller` retire le composant et vide la zone d'attente.
- Droits partagés : `DEFAULT_MEMBER_PERMS` (voir, ajouter, modifier), `SHARE_PERMS` (libellés des partages).
- Interface : `ConfirmCountdown` (confirmation dans la page avec compte à rebours, annonces polies aux lecteurs d'écran, focus sur « Annuler »), `EveryoneCheckbox`, `RecurrenceEditor`.
- Tests : `revue-v018.test.ts`, `droits-temps-reel.test.ts`, `recurrence-rules.test.ts`, `recurrence.test.ts`, `certs.test.ts`, `journal-export.test.ts` (JSON), `confirmations.test.tsx`, `recurrence-editor.test.tsx`, `audit-labels.test.ts`, `live.test.tsx` (anti-rebond).

## v0.17.0f (2026-11-25)
**Listes de contrôle, archivage manuel, fenêtre de tâche à la demande, recherche dans les tâches, droits confirmés avant envoi, assistant de création de compte, export CSV du journal**
- Aucune action particulière sur les serveurs : la mise à jour automatique (ou **Mettre à jour**) suffit, **sans relancer `install.sh`** (ni le Caddyfile ni les unités systemd ne changent depuis la v0.16.0).
- **Migration 20 à la mise à jour** : les membres d'équipe présents avant la migration 15 avec tous les droits d'alors (63) reçoivent aussi « Gérer les étiquettes » (127) : ce droit, arrivé avec les étiquettes d'équipe, ne leur avait jamais été donné. Sauf ceux dont les droits ont été changés depuis (63 choisi exprès) ; chaque membre promu est inscrit au journal (« « Gérer les étiquettes » ajouté par la mise à jour »).

**Corrigé**
- Aide : le bouton « Copier le lien » sortait de sa boîte.

**Ajouté**
- **Listes de contrôle** : section « Liste » dans une tâche, 50 éléments de 200 caractères au plus ; Entrée ajoute un élément, ↑ / ↓ (ou Alt + flèches) réordonnent, la croix supprime. Une tâche sans date qui contient une liste est une « liste de tâches » (« Nouvelle liste »). Cocher : qui peut modifier la tâche, ou une personne attribuée (chaque coche est enregistrée aussitôt) ; changer les textes, ajouter, supprimer ou réordonner demande « Modifier ». Progression « 3/5 » sur la carte.
- **Archivage manuel** : action « Archiver » sur la carte (droit « Modifier »), terminée ou non, avec **Annuler l'action** dans la notification. Une tâche ouverte archivée à la main puis restaurée n'est jamais réarchivée par le balayage. Les rappels et les « tâches passées » excluent les tâches archivées.
- **Fenêtre de tâche** : Titre puis Notes, puis les paramètres ajoutés à la demande (« + Date », « + Échéance », « + Étiquettes », « + Rappel », « + Attribuer », « + Liste ») ; la croix d'une section la retire et vide ses valeurs ; séparateurs entre les catégories ; aides repliées dans des infobulles (i). En modification, les sections déjà renseignées sont ouvertes. Le lien « Gérer » des étiquettes n'apparaît qu'avec le droit de les gérer.
- **Pages Tâches** (personnelles et d'équipe) : barre de recherche (titre, notes, étiquettes ; sans tenir compte des accents ni de la casse ; plusieurs mots = tous présents) à la place de la création rapide par titre ; tri (importance, date, durée, étiquette) et filtre par catégorie, comme le tableau de bord ; bouton **Nouvelle tâche** en haut à droite ; **Archives** sur la ligne au-dessus des colonnes.
- **Agenda** : **Absence** et **Nouvelle tâche** juste au-dessus de la grille ; boîte « Calendriers affichés » qui regroupe le nombre de calendriers, leur choix et leur disposition ; calendrier 1 en bleu (repère rond), calendrier 2 en orange (repère en losange), aussi en côte à côte ; la légende sous la barre est supprimée (le repère et son nom suffisent).
- **Droits (équipes et partages)** : cocher ou décocher ne change qu'un brouillon ; **Enregistrer les droits** ouvre un récapitulatif (ajoutés, retirés) à confirmer. La personne reçoit une notification « droits » en temps réel (aucune si rien ne change ou si l'on change ses propres droits). « Gérer les étiquettes » mis en avant dans le tableau des droits.
- **Inviter** (équipes) : choisir la personne, son rôle (administrateur) et ses droits (par défaut : voir et ajouter des tâches), puis **Inviter** après un récapitulatif ; l'invitation arrive aussitôt chez la personne.
- **Création de compte** : assistant en trois étapes (journée type ; affichage avec un aperçu d'agenda mis à jour en direct : jours non travaillés, premier jour de la semaine, heures, jours ouvrables ; récapitulatif), avec Passer, Précédent, Suivant, Terminer. Un seul enregistrement, à « Terminer » ; tout reste modifiable dans Compte → Affichage.
- **Export CSV du journal** (Administration → Journal, administrateur seulement) : onglet Requêtes avec les filtres affichés, onglet Événements avec ses propres filtres (période, compte, adresse IP, type d'événement).
- Export RGPD : la liste de contrôle de chaque tâche.

**Sécurité**
- `PATCH /api/tasks/:id/checklist/:itemId` (cocher, décocher) : tâche invisible = 404 ; droit « Modifier » ou personne attribuée, sinon 403 ; élément d'une autre tâche = 404 ; horodatage et auteur de la coche posés par le serveur. Liste envoyée dans `POST`/`PATCH /api/tasks` : chaque identifiant doit désigner un élément de cette tâche, une seule fois (sinon 400) ; textes, ajouts, suppressions ou ordre exigent « Modifier », les coches seules le droit de cocher.
- `POST /api/tasks/:id/archiver` : droit « Modifier » (tâche invisible = 404, déjà archivée = 409), heure du serveur ; `canArchive` et `canCheck` calculés par le serveur.
- Export du journal `GET /api/admin/journal/export` : administrateur seul (pas le sous-administrateur) ; filtres validés strictement (période bornée de l'an 2000 à demain, compte, IP, méthode, statut ou famille, route en texte simple commençant par « / » comparé tel quel, jamais une expression régulière ni un motif `LIKE`, type d'événement) ; 100 000 lignes au plus (413 avant tout envoi), 120 s au plus (le fichier se termine alors par une ligne qui le signale), un seul export à la fois (429) ; lecture en flux par pages, jamais tout en mémoire. CSV UTF-8 avec BOM, séparateur « ; », fins de ligne CRLF ; texte toujours entre guillemets ; toute cellule qui commence par `=`, `+`, `-`, `@`, une tabulation ou un retour chariot (ou dont un segment après « , » ou « ; » commence par `=`, `+`, `-`, `@`) est préfixée d'une apostrophe (injection de formules). L'export est lui-même journalisé (`journal.export`, avec les filtres et le nombre de lignes).
- Audit des tâches (`tache.liste_modifiee`, `tache.liste_cochee`, `tache.liste_decochee`, `tache.archivee`) : identifiants de la tâche et de l'élément seulement, jamais un titre ni un texte de liste (ADR-004).
- Notifications « droits » : visibles tant que la personne est membre de l'équipe ou que le partage existe ; supprimées avec le partage.
- Revue de sécurité de la v0.17.0 :
  - Liste de contrôle : une sauvegarde faite avec une liste chargée avant la coche d'une autre personne ne l'annule plus. `done` devient facultatif : absent sur un élément existant, la coche en base est gardée ; la fenêtre de tâche ne l'envoie que pour une coche changée dans la fenêtre.
  - Migration 20 : un membre dont les droits ont été changés après la migration 15 (audit `equipe.droits` de cette équipe) garde son 63 choisi ; chaque promotion est auditée (`equipe.droits_reprise`, action système).
  - Export CSV : tout texte entre guillemets ; une cellule dont un segment après « , » ou « ; » commence par `=`, `+`, `-` ou `@` est aussi préfixée d'une apostrophe (Excel qui découpe sur la virgule).
  - Export CSV : plus de route `HEAD` automatique (404), qui faisait tout le travail, l'audit et prenait le verrou.
  - Notifications « droits » : chaque changement reste une notification distincte, 20 non lues au plus par personne et par équipe ou partage (les plus anciennes supprimées).
  - Archivage manuel d'une tâche ouverte : chaque personne attribuée (sauf l'auteur) reçoit une notification « Tâche archivée par … » en temps réel (nouveau type `archivee`) ; l'audit reste sans titre.
  - Page Journal : libellés lisibles pour `tache.liste_modifiee`, `tache.liste_cochee`, `tache.liste_decochee`, `tache.archivee`, `equipe.droits_reprise`, et famille « Tâches (toutes) ».

**Technique**
- Migration 20 : table `task_checklist_items` (position 0 à 49, texte de 1 à 200 caractères, `done_at` et `done_by` posés par le serveur ; index par tâche et index partiel `done_by`) ; table `notifications` reconstruite (types `droits` et `archivee` ajoutés à la contrainte) ; reprise des droits 63 → 127 décrite plus haut. Vérifiée depuis une base au schéma 16 (migrations 17 à 20 à la suite) et sur une base neuve.
- API : `checklist` dans `POST /api/tasks` et `PATCH /api/tasks/:id` (liste complète, remplace l'existante ; ordre du tableau = ordre de la liste ; un élément gardé garde son identifiant) ; `Task.checklist`, `Task.canCheck`, `Task.canArchive`. Listes de toutes les tâches d'une page lues en une requête.
- `journal.db` passe au schéma 3 : index `events(action, at)` ; le filtre « type d'événement » devient un intervalle indexé (plus de `LIKE`), comme le début de route.
- Tests : `checklist-archive-rights.test.ts`, `journal-export.test.ts`, `revue-v017.test.ts` (serveur et interface), `checklist-editor.test.tsx`, `onboarding.test.tsx`, `perms-review.test.ts`, `task-filters.test.ts`.

## v0.16.0f (2026-11-25)
**Préférences d'affichage v2, archivage des tâches, attribution à plusieurs personnes, journal complet et temps réel**
- **Relancer `install.sh` sur les serveurs existants** (Caddyfile : flux temps réel sans tampon, `grace_period 10s` ; `vaeom.service` : `LimitNOFILE`).
- **Premier passage de l'archivage, juste après la mise à jour** : les tâches faites ou annulées depuis plus d'une semaine (délai par défaut) sont archivées d'un coup ; elles restent consultables et restaurables dans « Archives » (Mes tâches, tâches d'équipe).

**Corrigé**
- Certificat fourni (mode `fichiers` : wildcard, autorité de l'AD) : Caddy 2.11 refusait la configuration (`tls {$VAEOM_TLS}` avec les deux chemins dans une seule variable est lu comme UN argument) ; défaut présent depuis l'installation native (v0.15.x), l'installation s'arrêtait à la validation sans toucher au site. Certificat et clé passent désormais par `VAEOM_TLS` et `VAEOM_TLS_KEY` ; ancien `caddy.env` reconnu à la relance d'`install.sh`. Vérifié avec `caddy adapt` (2.11.9) dans les trois modes (internal, fichiers, e-mail).
- « Enregistrer et commencer » (écran « Compte créé ») fonctionne dès le premier clic : le formulaire, recréé par la mise à jour optimiste, perdait la confirmation du serveur ; les erreurs serveur s'affichent désormais. Même correctif pour Compte → Affichage.
- Une seule page de connexion, à l'adresse d'accueil `/` : toute adresse ouverte sans session y ramène ; après connexion, inscription ou expiration : tableau de bord.
- L'administrateur créé à l'installation s'affiche « Administrateur » et non par son identifiant technique (invitations, notifications, attributions, journal) ; le journal affiche le nom de l'auteur (calculé par le serveur), l'identifiant dessous.
- Écran « Compte créé / Personnaliser l'affichage » élargi.

**Ajouté**
- Préférences d'affichage : jours non travaillés réglables (cases à cocher, samedi-dimanche par défaut), premier jour de la semaine, « Jours ouvrables seulement » remplace « Afficher les week-ends » (ancien réglage repris), dans l'agenda et le tableau de bord. Le bilan de la semaine commence au premier jour choisi (calcul serveur).
- Archivage des tâches faites ou annulées après un délai réglable (immédiatement, 1 h, 1 jour, 1 semaine par défaut, 1 mois) ; tâche d'équipe : réglage de son auteur ; balayage serveur chaque minute par lots bornés. Vue « Archives » (Mes tâches, tâches d'équipe) : liste paginée, « Restaurer » (état inchangé, délai relancé ; droit « Modifier »). Les archivées sortent des listes, de l'agenda, du tableau de bord et de « à décider » ; le bilan compte encore les tâches faites dans la semaine. Le premier passage archive les tâches terminées depuis plus d'une semaine.
- Attribution d'une tâche d'équipe à plusieurs personnes (20 au plus) : chacune accepte, met en attente, propose une autre date ou refuse pour elle-même, chacune notifiée ; choix multiple avec recherche, une ligne par personne au survol, « Vous +2 » dans l'agenda. Une date proposée et acceptée s'applique à la tâche et est reproposée aux autres attribués.
- Journal complet des requêtes (base séparée `journal.db`) : chaque requête (route paramétrée, statut, durée, compte, IP, taille), connexions, échecs (identifiant d'un compte existant seulement), verrouillages, déconnexions. Administration → Journal : onglet « Requêtes » filtrable.
- Temps réel : cloche, invitations, tâches à décider et archives rafraîchies aussitôt (signal sans donnée, relecture par l'API, reconnexion à délai croissant). Archivage, restauration et changement des personnes attribuées préviennent les personnes concernées.
- Page de connexion : la phrase « Administrateur, premier accès… » n'apparaît que tant que l'admin local ne s'est jamais connecté (booléen serveur).
- Aide : bouton « Copier le lien de la documentation » pour un assistant IA (sélection du lien si la copie est refusée).

**Sécurité**
- Une inscription depuis un navigateur déjà connecté supprime l'ancienne session, comme la connexion.
- La réponse d'une personne attribuée n'est visible que d'elle, de qui a attribué, de l'auteur et des membres ayant « Modifier ».
- Journal : jamais de mot de passe, jeton, cookie, corps ni query string ; écriture par lots hors requête, file bornée (pertes journalisées), rétention 90 jours + plafond de lignes (`JOURNAL_RETENTION_DAYS`, `JOURNAL_MAX_ROWS`), purge par lots. API `/api/admin/journal/requetes` et `/evenements` (admin, sous-admin ; noms lisibles calculés par le serveur), prête pour l'export CSV.
- `GET /api/events` (SSE) authentifié par la session, battement 25 s, 5 connexions par personne, 2000 par instance ; fermé à la déconnexion, expiration, désactivation ou suppression du compte. Caddyfile : `/api/events` sans compression ni tampon ; `vaeom.service` : `LimitNOFILE=8192`.
- Revue de sécurité de la v0.16.0 :
  - Temps réel : au-delà de 5 flux par personne, la connexion d'une autre session est refusée (429) au lieu de fermer la plus ancienne (boucle de reconnexion sans fin entre onglets) ; celle de la même session remplace sa plus ancienne (connexion à demi ouverte d'un portable sorti de veille) ; un seul flux par navigateur (verrou entre onglets, signaux et battement relayés aux autres ; verrou rendu quand l'onglet est gelé ou mis en cache, repris par un autre onglet après 70 s sans battement) ; compteur de tentatives remis à zéro après 30 s de connexion seulement, relecture complète au plus une fois par 30 s ; le flux ne prolonge plus la session (ses reconnexions ne sont pas une activité) ; 401 sur le flux = session expirée, retour à la page de connexion sans nouvel essai ; 403 : nouvel essai toutes les 60 s ; après une fin normale du flux (rechargement de Caddy), première reconnexion étalée sur 0 à 10 s.
  - Les flux de l'ancienne session sont fermés aussitôt à la connexion et à l'inscription depuis le même navigateur, ceux d'un compte désactivé, supprimé ou dont le mot de passe est réinitialisé par l'administration aussi. Un verrouillage (échecs de connexion d'un tiers) ne coupe plus le temps réel d'une session valide, comme l'API.
  - Journal : `journal.db` plafonné (`JOURNAL_MAX_MB`, 512 Mio par défaut ; plein, il purge ses plus anciennes lignes et continue ; disque plein alors que le journal est loin de son plafond : rien n'est supprimé, les pertes sont comptées ; plafond appliqué après la mise à niveau du schéma), purge complète par plages d'identifiants (plus de limite de tours), réponses 429 répétées d'une même adresse regroupées (une ligne puis un décompte par minute, mémoire bornée). Échec de connexion : l'identifiant tenté n'est gardé (audit et `journal.db`) que s'il désigne un compte existant, sinon « (inconnu) » ; lignes d'audit antérieures inchangées.
  - `EVENTS_MAX_TOTAL` plafonné à 6000 (sous `LimitNOFILE=8192`, lien documenté). Caddy : option globale `grace_period 10s` (un flux ouvert ne retient plus l'ancienne configuration après un rechargement).
  - Onglets ouverts pendant la mise à jour : l'ancien champ `assigneeId` sur une tâche attribuée à plusieurs personnes est refusé (409 « rechargez la page ») au lieu d'écraser la liste ; `Task.assignment` n'a jamais d'état `null` (attribution dont l'état m'est montré, sinon `null`).
  - Membre retiré d'une équipe (ou privé de « voir »), équipe supprimée : les notifications non lues sur les tâches de l'équipe que la personne ne voit plus sont supprimées et ses vues se relisent aussitôt.

**Technique**
- Migration 17 : `tasks.archive_from`, `tasks.archived_at`, trois index partiels. Migration 18 : table `task_assignees`, reprise des attributions ; anciennes colonnes d'attribution de `tasks` plus utilisées. Vérifiées depuis une base au schéma 16 et sur une base neuve.
- API : `GET /api/tasks/archives`, `POST /api/tasks/:id/restaurer`, champ `archivedAt` ; `assigneeIds` (`assigneeId` accepté), `assigneeId` facultatif sur `/attribution`, `Task.assignees` (`Task.assignment` conservé). Export RGPD : `archivedAt` et section des attributions reçues.
- Préférences : un `PATCH` avec l'ancienne clé `weekends` (onglet d'avant la mise à jour) est converti (`false` → `workdaysOnly: true`) puis ignoré, jamais enregistré.
- Performance : plus de balayage global des attributions à chaque modification de tâche ; signaux d'archivage calculés en une requête par lot, une fois par passage et par personne ; plans d'exécution vérifiés par les tests (`raccords-v016.test.ts`).
- Migration 19 : index partiels des échéances par calendrier (`tasks_owner_deadline`, `tasks_team_deadline`). `GET /api/tasks` (avec ou sans période) : candidates relevées par une UNION de branches indexées (auteur / équipes où j'ai « voir » × jour prévu / échéance), plus de balayage de `tasks` ; mêmes résultats (test d'équivalence sur un jeu varié) et plans vérifiés (`revue-v016.test.ts`).
- Journal (`journal.db`, schéma 2) : index `events(actor COLLATE NOCASE, at)`, `events(ip, at)`, `requests(ip, at)`, `requests(route, at)` ; filtre « utilisateur » des événements en UNION de deux branches indexées au lieu d'un OR ; début de route en intervalle indexé (sensible à la casse, comme les routes).
- Balayages d'attribution limités aux tâches du compte concerné (désactivation, suppression, retrait d'équipe, droits) ou de l'équipe supprimée ; « premier accès » de l'admin local calculé une seule fois puis mémorisé (plus de lecture de l'audit à chaque démarrage).
- Temps réel côté navigateur : lecture du flux par `fetch` (statut connu : 401, 429, 503) au lieu d'`EventSource`.
- ADR-008 (proposée) : gestion des certificats depuis l'administration.

## v0.15.2b (2026-11-24)
**Compilation robuste aux coupures réseau, documentation du premier déploiement**
- `npm ci` (installation et mises à jour) : npm réessaie chaque téléchargement (`.npmrc` : `fetch-retries=5`, 20 s à 2 min), puis `install.sh` et l'updater refont `npm ci` une fois après 30 s (pas après un délai de 20 min déjà épuisé). Constaté au premier déploiement : `ETIMEDOUT` vers `registry.npmjs.org` à l'étape Compilation. Un échec persistant arrête la mise à jour avant toute bascule.
- Documentation : identifiants administrateur affichés une seule fois (les noter ; perdus sur une installation vide : repartir de zéro) ; commandes à coller une ligne à la fois ; `VAEOM_NTP` en variable ; dépannage `npm … ETIMEDOUT` ; publication : tag posé **après** l'avance de `production` (contrôle du commit), durée de la release, dépôt public vide (ignorer la suggestion `git init` de GitHub).

## v0.15.1s (2026-11-24)
**Sources récupérées en HTTPS anonyme depuis un miroir public : plus de clé de déploiement** ([ADR-007](docs/adr/007-miroir-public-https.md))
- Motif : sur certains réseaux, le pare-feu inspecte le 443 et coupe SSH vers `ssh.github.com:443` (`kex_exchange_identification`) ; installation et mises à jour impossibles.
- **Dépôt public miroir `DRACORIX/vaeom_task_manager`** : ne porte que `production` et les tags `vX.Y.Z`. Alimenté **uniquement par la CI** : nouveau job `miroir` de `release.yml` (après la release ; `contents: read` pour le checkout du dépôt privé, ni npm ni cache) qui vérifie que le commit du tag est sur `production` (garde-fou contre l'erreur de manipulation, pas contre un compte compromis), puis pousse `production` et le tag en une seule opération (`--atomic`), jamais `--force`, avec la clé du secret `MIROIR_CLE` (exposée au seul step de poussée, effacée en fin de job) et les clés d'hôte de `github.com` épinglées et contrôlées contre les empreintes publiées. Rulesets du miroir : `production` et tags `v*` écrits par les clés de déploiement seulement, aucune autre branche ; second jeu sans contournement : tags ni déplaçables ni supprimables, `production` jamais forcée ni supprimée. Job `miroir` sérialisé (`concurrency`), 10 min max.
- `install.sh` : git de root lancé avec un environnement vidé (`env -i`, ni `GIT_SSL_NO_VERIFY` ni `~/.netrc` hérités) ; accès testé sur les tags `vX.Y.Z` ; proxy HTTP non pris en charge (documenté) ; code de conversion d'arborescences antérieures retiré (vaeom-maj dans le groupe vaeom = arrêt).
- **Updater** : `REPO_URL` (défaut `https://github.com/DRACORIX/vaeom_task_manager.git`), validé strictement (`https://hôte/propriétaire/dépôt` ; `ssh://`, `http://`, `file://`, identifiants, port, options refusés). `DEPLOY_KEY`, `KNOWN_HOSTS` et `GIT_SSH_COMMAND` supprimés. Toutes les commandes git dans un **environnement fermé** : `GIT_TERMINAL_PROMPT=0`, `GIT_ALLOW_PROTOCOL=https`, `GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_GLOBAL=/dev/null`, `GCM_INTERACTIVE=never` (configurations système et globale ignorées) ; options sensibles forcées en ligne de commande : `-c credential.helper= -c http.sslVerify=true -c core.fsmonitor= -c core.hooksPath=/dev/null`. Remote `origin` ramené sur `REPO_URL` s'il pointe ailleurs. Tags toujours jamais forcés.
- **`install.sh`** : étape 6 « Accès au dépôt (HTTPS, lecture seule, sans identifiant) » (`git ls-remote --exit-code` sur `refs/heads/production`, mêmes environnement et options git ; code 2 = dépôt vide ; échec = cause probable affichée : pare-feu, proxy, inspection TLS, dépôt erroné ; plus aucune pause). Dépôt par défaut `DRACORIX/vaeom_task_manager` ; téléchargement sans jeton (`curl -fsSLO https://raw.githubusercontent.com/DRACORIX/vaeom_task_manager/production/deploy/install.sh`). Clés d'hôte, génération de clé, commande SSH et détection `kex` retirées ; paquet `openssh-client` plus demandé. `VAEOM_REPO` : segments `.` et `..` refusés. Cible antérieure à 0.15.1 refusée. Flux réseau : `github.com` (443/tcp, HTTPS) au lieu de `ssh.github.com`.
- v0.15.0 n'a été déployée sur aucun serveur : ne pas l'installer.
- systemd : chemin de l'ancienne clé retiré des `InaccessiblePaths` de `vaeom.service` ; commentaires de `vaeom-maj.service` mis à jour ; `Documentation=` vers le dépôt public.
- Tests : environnement fermé et options forcées transmis à toutes les commandes git (et pas à npm ni tar), remote corrigé ou ajouté, validation de `REPO_URL` (`_` accepté dans les noms, segments `.` et `..` refusés).
- Documentation : ADR-007 (ADR-006 : partie clé de déploiement remplacée), `DEPOT-GITHUB.md` réécrit (deux dépôts, chaîne jusqu'au miroir, droits, rulesets), installation (plus de jeton ni de clé, dépannage `git ls-remote https://github.com/DRACORIX/vaeom_task_manager.git`), mises à jour, administration système, `SECURITY.md`, modèle de menaces (vol de clé de déploiement retiré, compromission de `MIROIR_CLE` ajoutée ; contrôle « tag sur production » requalifié en garde-fou contre l'erreur, barrière réelle = compte unique avec double authentification puis tags signés), exceptions, ASVS, OWASP, aide en ligne.

## v0.15.0f (2026-11-24)
**Installation native, sans Docker** ([ADR-006](docs/adr/006-installation-native.md))
- Docker retiré du projet (Dockerfiles, `docker-compose.yml`, cosign, images GHCR), archivé sous le tag `archive-docker-v0.14.4`. Plus aucun sous-réseau interne (fin des conflits des ponts Docker en 172.x avec le réseau local).
- Deux services **systemd** durcis sous comptes dédiés : `vaeom.service` (application, compte `vaeom`) et `vaeom-maj.service` (mises à jour, compte `vaeom-maj`) ; `ProtectSystem=strict`, `NoNewPrivileges`, aucune capacité, limites mémoire. Jeton partagé transmis par `LoadCredential`. **polkit** : `vaeom-maj` peut seulement démarrer, arrêter, redémarrer l'application et effacer son état d'échec (`reset-failed`), et redémarrer l'updater.
- **Un seul port exposé : 443/TCP** (Caddy natif, paquet officiel) : ni port 80, ni HTTP/3 ; Let's Encrypt par défi TLS-ALPN. Application et updater écoutent sur **127.0.0.1** seulement (8080, 8081). `ufw` : SSH et 443/tcp.
- **Updater par git** : suit les tags `vX.Y.Z` par une **clé de déploiement** en lecture seule propre au serveur (`ssh.github.com:443`, clés d'hôte GitHub épinglées), compile sur le serveur (`npm ci --ignore-scripts`, `npm run build`), bascule atomiquement le lien `/opt/vaeom/releases/courante` (`/opt/vaeom/current` y mène), contrôle `/healthz` (version donnée au seul porteur du jeton), retour arrière du lien, base restaurée par l'application ; garde les 3 versions les plus récentes plus la courante et la précédente ; se redémarre lui-même sur la nouvelle version.
- `install.sh` réécrit : Node.js 26 (NodeSource), Caddy, comptes, clé de déploiement (pause pour l'ajouter dans GitHub, lecture seule), compilation, configuration dans `/etc/vaeom`, santé, retour arrière ; relançable ; `--desinstaller` (données gardées sauf `VAEOM_PURGE=oui`). Le jeton GitHub ne sert plus qu'à télécharger le script : il n'est ni demandé ni stocké.
- Commande d'administration **`vaeom`** : `premier-acces`, `reset-admin`, `reset-mdp`, `statut`, `journaux [app|maj|caddy] [-f] [-n N] [--since QUAND]`, `version`, `maj-verifier`, `maj-etat`.
- **CI native** : application démarrée sans Docker, écoute sur 127.0.0.1 vérifiée, ZAP, shellcheck des scripts. **Release sans images** : contrôle tag = `package.json` et SBOM générée dans un job **en lecture seule** (seul job qui exécute npm), puis publication de la release (`install.sh`, SBOM) par un job distinct, sans npm ni cache.
- Documentation : guide d'installation réécrit (flux, clé de déploiement, certificats, arborescence, dépannage, passage depuis Docker), mises à jour, administration système, sécurité (systemd et polkit à la place des contrôles Docker ; tags signés prévus en v0.15.1).

**Sécurité (revue de l'installation native, chaîne application → `vaeom-maj` → root)**
- **Root n'agit plus jamais à travers un chemin contrôlé par un compte non privilégié** : `install.sh` fait agir le compte propriétaire lui-même dans `/opt/vaeom/releases`, `/opt/vaeom/repo`, `/var/lib/vaeom-maj` et `/var/lib/vaeom` (environnement vide, session sans terminal `setsid`), garde ses propres chemins (`/opt/vaeom` à root, lien `/opt/vaeom/current -> releases/courante` posé une fois, `/etc/vaeom`, `/var/lib/vaeom-install`) et refuse tout lien symbolique à leur place.
- **Miroir git de root** (`/var/lib/vaeom-install/depot.git`) : seule source d'`install.sh` pour le choix de la version et les fichiers `deploy/` (unités, polkit, Caddyfile, commande `vaeom`) ; l'archive à compiler est passée à `vaeom-maj` par un tube. Tags jamais récupérés de force (un tag déplacé arrête le script), versions avec suffixe refusées.
- **Base restaurée par l'application elle-même** (`restore.ts`), sur demande `releases/restauration.json` déposée par l'updater ou `install.sh` : vérifications sans suivre de lien (tailles, propriétaire, nom et contenu de la sauvegarde, version, schéma), idempotente, jamais bloquante. L'updater n'a plus aucun accès aux données : `vaeom-maj` retiré du groupe `vaeom`, `ReadWritePaths` limités à `/opt/vaeom/releases`, `/opt/vaeom/repo`, `/var/lib/vaeom-maj` ; `/var/lib/vaeom` en 0750 (sauvegardes 0700), plus de setgid.
- **Clé de déploiement générée par root** dans `/etc/vaeom/deploy_key` (`root:vaeom-maj` 0640), clés d'hôte GitHub dans `/etc/vaeom/github_known_hosts` ; même commande SSH pour l'updater et `install.sh` (`ssh -F /dev/null`, `IdentitiesOnly`, `BatchMode`, `StrictHostKeyChecking=yes`, `UpdateHostKeys=no`), sans configuration `~/.ssh`. Une clé existante dans `~vaeom-maj/.ssh` est reprise puis ce dossier supprimé.
- **Dossier des versions** en `vaeom-maj:vaeom` 2750 (setgid : versions et demande lisibles par l'application seule). **polkit** : `reset-failed` de `vaeom.service` autorisé, utilisé avant chaque démarrage ; limite de démarrages de l'application portée à 30 en 5 min (mise à jour puis retour arrière possibles) ; `TZ=UTC` dans l'unité.
- `install.sh` arrête l'updater dès le début et ne le relance qu'à la fin (plus de travaux concurrents) ; l'updater est prêt dès l'écoute (première vérification en arrière-plan) et sort tôt du contrôle de santé si l'application est en échec. Nettoyage trié par numéro de version (3 plus récentes + courante + précédente).
- `vaeom journaux` : liste blanche d'options (`app|maj|caddy`, `-f`, `-n N`, `--since`) ; commandes de l'application lancées dans un nouveau pseudo-terminal (`runuser --pty`), le terminal de root n'est jamais transmis.
- Contre-revue indépendante : l'updater garde une trace de la mise à jour en cours (`/var/lib/vaeom-maj/en-cours.json`) et la reprend au démarrage (santé de la cible, sinon retour arrière) ; arrêt propre sur SIGTERM (opération en cours terminée, 50 s max) ; dossier de compilation vidé avant chaque compilation ; `install.sh` attend la fin d'une mise à jour avant d'arrêter l'updater, ne transmet jamais le terminal de root (sorties par tube), tue tout processus restant de `vaeom-maj` après compilation, nettoie les versions avant de relancer l'updater et filtre les sorties affichées ; commandes console sans restauration de base ; `InaccessiblePaths` croisés entre les deux services ; interface servie depuis le dossier réel de la version en cours.
- Risque résiduel suivi : tags non signés jusqu'à la v0.15.1 ; d'ici là, un seul compte en écriture (rulesets indisponibles en dépôt privé GitHub Free).

**Publication**
- `production` (branche par défaut) passe à la v0.15.0 ; `install.sh` se télécharge depuis `production` et installe le dernier tag publié (plus besoin de `VAEOM_REF`).
- CI : le job `natif` installe les outils de compilation malgré `NODE_ENV=production` (`npm ci --include=dev`, comme le serveur).
- Dépôt GitHub : Actions en lecture seule par défaut, épinglage SHA exigé ; droits et chaîne de publication documentés ([docs/DEPOT-GITHUB.md](docs/DEPOT-GITHUB.md)).

## v0.14.4f (2026-11-23)
**Certificat de l'autorité AD, autres adresses**
- `VAEOM_ALIASES` (question à l'installation, en certificat interne ou fourni) : d'autres adresses (IP, nom court) répondent en HTTPS et redirigent vers l'adresse officielle, la seule origine acceptée par l'application. Caddy : `default_sni` pour les connexions par IP (sans nom). `skip_install_trust` : plus de tentative (vaine, conteneur en lecture seule) d’installer l’autorité interne de Caddy dans le système.
- Guide, heure : sur Ubuntu 26.04, désactiver les sources NTS d’Ubuntu injoignables pour que les contrôleurs de domaine soient retenus (constaté sur le serveur de test).
- Guide : section « Certificat signé par l'autorité de l'AD » (demande générée sur le serveur, modèle **Serveur Web** et piège du modèle « Utilisateur », vérification sous Windows, conversion d'un `.p7b`). Validé sur le serveur de test (nom complet, nom court et IP).

## v0.14.3f (2026-11-23)
**Certificat fourni (wildcard d'entreprise)**
- Installation : réponse `fichiers` (ou `VAEOM_TLS=fichiers VAEOM_CERT=… VAEOM_KEY=… VAEOM_CA=…`). Le script vérifie que la clé correspond au certificat, que le nom est couvert et que le certificat n'est pas expiré, puis copie certificat et chaîne (`fullchain.pem`) et clé (`key.pem`) dans `/opt/vaeom/certs` (600, root). La date d'expiration est affichée en fin d'installation, et une relance avec de nouveaux fichiers renouvelle le certificat.
- `docker-compose.yml` : `./certs` monté en lecture seule dans Caddy.
- Guide : section « Certificat fourni » (prérequis DNS, passage depuis `internal`, vérification, renouvellement, protection de la clé). Validé sur le serveur de test (wildcard, chaîne valide).

## v0.14.2f (2026-11-23)
**Un seul script qui fait tout** (testé sur Ubuntu 26.04 vierge)
- `install.sh` prépare aussi le système : `apt full-upgrade`, outils de base, synchronisation de l'heure ; pare-feu `ufw` (port SSH lu dans la configuration de `sshd` et autorisé avant l'activation, puis 80/tcp, 443/tcp, 443/udp) ; Docker ; puis l'application. Étapes numérotées, invitation à redémarrer si le noyau a changé. Désactivables : `VAEOM_UPGRADE=false`, `VAEOM_FIREWALL=false`.
- Certificat : un e-mail Let's Encrypt est refusé pour une adresse IP ou un nom interne (le certificat ne pourrait jamais être délivré) ; `internal` proposé par défaut.
- Mode sources : le jeton GitHub est demandé par le script s'il n'est pas fourni.
- Revue de sécurité : attente du verrou d'apt (10 min), aucun service redémarré pendant la mise à jour, configurations conservées (dpkg et ucf) ; ports SSH lus aussi dans `ListenAddress`, `ssh.socket` et la session en cours (reconnexion garantie sur port non standard) ; aucune détection ne peut arrêter le script ; `ufw` indisponible signalé sans échec ; règle Let's Encrypt insensible à la casse et au point final, suffixes internes complétés ; questions sautées proprement sans terminal ; `tmux` conseillé.
- Flux : l'heure sur Ubuntu 25.10+ (chrony avec NTS) demande aussi 4460/TCP vers `*.ntp.ubuntu.com` ; dépannage « serveur NTP interne » (constaté sur le serveur de test : heure non synchronisée).
- README et guide d'installation réécrits autour du script unique ; étapes manuelles en annexe ; dépannage « passer en certificat interne ».

## v0.14.1f (2026-11-23)
- Fiche au survol : la flamme « importante » prend la couleur du texte de l'en-tête (elle disparaissait sur une étiquette rouge) ; actions rapides réparties à égale distance.
- README et guide d'installation : commandes d'installation manuelle de Docker (dépôt officiel), avec vérification, en lignes courtes (une ligne longue coupée au copier-coller cassait la commande) ; installation de l'application en deux temps (jeton, puis script), testée sur Ubuntu 26.04.
- README et guide d'installation : préparation d'une Ubuntu vierge pas à pas (mise à jour, heure, redémarrage, ouverture des ports avec `ufw`, pare-feu réseau).

## v0.14.0f (2026-11-23)
**Installation en une commande**
- `install.sh` installe **Docker** (dépôt officiel) s'il est absent, affiche les **flux et ports à ouvrir**, pose ses questions même lancé par `curl … | sudo bash`, et propose l'IP du serveur par défaut.
- **Mode sources** (`VAEOM_REF=developpement`) : télécharge la branche (jeton en lecture seule, non conservé), compile les images sur le serveur (fichier d'échange de 2 Go ajouté si la mémoire manque), sans mise à jour automatique. Relancer la commande met à jour.
- Sécurité du script (revue de la v0.14.0) : jeton jamais visible dans `ps` (environnement et en-tête lu par curl sur son entrée), script exécuté seulement une fois entièrement téléchargé, valeurs saisies filtrées par liste blanche avant `.env`, mode (publié ou sources) fixé à l'installation, fichier d'échange ajouté à `/etc/fstab` seulement s'il est actif, liens symboliques refusés dans les sources.
- Nouveau guide [`docs/INSTALLATION.md`](docs/INSTALLATION.md) : de l'Ubuntu vierge au premier accès, jeton GitHub, flux, vérification, désinstallation, dépannage.

**Interface**
- Agenda : la ligne de l'heure actuelle a un liseré couleur de page, visible même sur une tâche de la même couleur.
- Fiche au survol : largeur adaptée au contenu (320 à 460 px), date et heure jamais tronquées ; **Ouvrir** prend la couleur du texte de l'en-tête (blanc sur une étiquette foncée).
- Étiquettes : « Auto » choisit le texte le plus lisible (noir ou blanc) sans avertissement ; l'avertissement n'apparaît que si l'on force le moins lisible, avec **Revenir en Auto**.

## v0.13.1f (2026-11-23)
- **Œil** dans les champs de mot de passe (connexion, mot de passe temporaire, mot de passe actuel) : affiche ou masque la saisie, comme pour le nouveau mot de passe.

## v0.13.0f (2026-11-23)
**Photos de profil et pastilles**
- **Photo de profil** (Compte) : PNG, JPEG ou WebP, recadrée en 256 × 256 par le navigateur ; le serveur vérifie le vrai format dans les octets, le poids (150 Ko) et les dimensions, la stocke et la sert lui-même (type fixé, sans exécution possible). **Retirer** revient aux initiales. Migration 16.
- Sans photo : **initiales sur une couleur unique** par personne, attribuée par le serveur (plus petit rang libre), 36 couleurs sourdes indépendantes du thème.
- **Pastilles** sur les tâches qui concernent une autre personne (auteur, personne attribuée, qui a attribué), dans l'agenda, les tâches et la fiche au survol ; en ligne, chevauchées de plus en plus serrées ; au-delà de 5, une seule pastille avec le nombre. Pastille aussi sur le bouton du profil.

**Sécurité (revues de la v0.12.0)**
- Un ancien membre auteur d'une tâche d'équipe ne voit plus et ne pose plus les étiquettes de l'équipe (ni dans son export).
- Un membre qui gère les membres ne peut plus donner un droit qu'il n'a pas, ni changer ses propres droits.
- Migration 15 : contrôle des clés étrangères limité aux tables reconstruites.
- Photo de profil (revue de la v0.13.0) : rien ne doit suivre la fin de l'image (pas de données cachées), 10 envois par minute au plus, photo d'un compte désactivé plus servie.
- Test « tâche passée » rendu indépendant de l'heure (il échouait entre 1 h et 3 h du matin).

## v0.12.0f (2026-11-23)
**Personnel et équipe séparés**
- Menu **Personnel** (Mon agenda, Mes tâches, Mes étiquettes, Partages) : uniquement vos tâches personnelles. Le tableau de bord garde les deux.
- **Espace d'équipe** (menu Équipe → nom de l'équipe) : onglets **Tâches**, **Agenda**, **Étiquettes**, **Membres**. L'agenda d'équipe peut afficher votre agenda personnel en même temps.
- **Étiquettes d'équipe** : propres à chaque équipe, proposées à sa création, gérées avec le nouveau droit **Gérer les étiquettes** (responsables d'office). Une tâche d'équipe ne porte que les étiquettes de son équipe, une tâche personnelle que celles de son propriétaire. Migration 15 : les étiquettes personnelles posées sur des tâches d'équipe sont copiées dans l'équipe.
- Encadré de **première visite** (agenda personnel, espace d'équipe) : ce qui est privé, ce qui est partagé, quels boutons utiliser.

**Agenda**
- **Deux calendriers** au choix (A et B parmi le vôtre, vos équipes, les calendriers partagés), **superposés** (pastille de couleur) ou **côte à côte** (jour coupé en deux, fonds de couleur), avec **légende** et bouton **×** pour retirer le second.
- Vue **5 mois** (touche 5) ; en 3 et 5 mois, bouton **Tous les jours / Jours avec tâches**.
- Flèches et **Aujourd'hui** à position fixe, à gauche du titre : elles ne bougent plus quand la période change.
- **Fiche au survol** réorganisée : Ouvrir en haut à droite, titre en gras, étiquettes puis équipe, description encadrée, informations une par ligne (créée par, attribuée à, attribuée par, statut et heure de la réponse), actions rapides sur une ligne.

**Corrections**
- « Étiquette inconnue » en enregistrant une tâche créée par quelqu'un d'autre : la tâche portait une étiquette personnelle de son auteur, que le serveur refusait au nom d'une autre personne. Les étiquettes appartiennent désormais au calendrier de la tâche.
- Étiquettes proposées neutres (solo et équipe) : Juridique, Client et Administratif remplacés par Rendez-vous, Idée et Suivi (les étiquettes existantes ne sont pas touchées).
- Encadrés de l'aide : rectangle simple avec un contour plus foncé.
- Migration 15, à savoir : les étiquettes personnelles d'une personne qui avait accès à un calendrier partagé sont retirées des tâches de ce calendrier, et les étiquettes personnelles posées sur des tâches d'équipe sont remplacées par leurs copies d'équipe (sauvegarde automatique de la base avant migration).

## v0.11.0f (2026-11-22)
**Notifications**
- La **cloche** regroupe désormais les **notifications** et les rappels : invitation à une équipe, partage de calendrier, **tâche attribuée** (par qui, pour quand) et chaque réponse (acceptée, en attente, autre date proposée, refusée, date acceptée, date changée). Cliquer ouvre l'objet et marque la notification lue ; **Tout marquer lu**. Migration 14.
- **En direct** : une notification qui arrive pendant que l'application est ouverte s'affiche en bas à droite (vérifiée toutes les 30 s) et met à jour le tableau de bord.
- Le serveur rédige les textes, garde 60 jours (200 au plus), remplace une notification non lue répétée au lieu d'en empiler, et ne montre jamais une tâche que la personne ne voit plus.

**Équipes**
- **Mes équipes** est toujours dans le menu. Un simple membre y voit ses équipes, leurs membres et les droits (lecture seule), et un bouton **Calendrier de l'équipe**. Sans équipe : « Vous ne gérez aucune équipe et n'êtes rattaché(e) à aucune équipe ». Les invitations en attente s'y affichent aussi.
- Tâche attribuée : dans l'agenda, **icône de personne + nom** (« Vous ») et « à accepter » tant que ce n'est pas fait ; au survol et dans la tâche : **par qui et quand** elle a été attribuée.

**Agenda**
- **Deux calendriers à la fois** : liste **+ Ajouter un calendrier** à côté du calendrier choisi.

**Étiquettes**
- **10 étiquettes proposées** à la création d'un compte (Urgent, Important, Facultatif, En attente, Bloqué, À relancer, Client, Réunion, Administratif, Juridique) ; bouton **Ajouter les étiquettes proposées** pour les comptes existants (seulement celles qui manquent).

**Interface**
- Bouton du profil (bas du menu) : prénom et nom seulement.

## v0.10.0f (2026-11-22)
**Tâches d'équipe attribuées**
- **Attribuer à** un membre de l'équipe (ou à soi) en créant ou modifiant une tâche d'équipe ; un membre peut attribuer au responsable et inversement.
- La personne répond depuis **À décider** (tableau de bord) ou la fenêtre de la tâche : **Accepter**, **En attente**, **Proposer une autre date**, **Refuser**. Une date proposée n'est appliquée qu'une fois acceptée par l'autre personne. Migration 13.
- La personne attribuée peut marquer la tâche faite sans le droit « Modifier » ; une tâche acceptée puis replanifiée par un autre lui est reproposée.

**Thème au choix**
- **Compte → Thème** : Sable, Océan, Pastel ou **Marine sombre**. Préférence enregistrée par le serveur (suit la personne sur tous ses appareils) ; confirmation seulement après sa réponse. Contrastes WCAG AA vérifiés pour chaque thème par les tests.

**Tableau de bord : bilan de la semaine**
- « À faire cette semaine » et « Faites cette semaine » sont calculés par le serveur et **repartent de zéro chaque lundi** : une semaine à 100 % n'apparaît plus comme faite la semaine suivante ; les tâches en retard restent à faire.
- Les chiffres et listes portent sur **mes** tâches (les miennes et celles qui me sont attribuées), pas celles des collègues de l'équipe.

**Corrections**
- Agenda : un calendrier mémorisé sur le navigateur mais plus accessible (autre compte, équipe quittée, partage retiré) revient à « Tous mes calendriers » au lieu d’afficher « Calendrier introuvable ».
- Attributions remises en cohérence quand une équipe est supprimée, un membre retiré ou désactivé, un compte supprimé.

## v0.9.0f (2026-11-22)
**Sous-administrateurs**
- L'administrateur nomme ou révoque un **sous-administrateur** (bouton bouclier, page Utilisateurs) ; effet immédiat, journalisé. Migration 12.
- Le sous-administrateur gère les comptes **utilisateurs** (créer, réinitialiser, désactiver, exporter, supprimer), les **équipes** et lit le **Journal**. Il ne touche pas aux comptes d'administration (boutons grisés avec la raison, refus du serveur), ni aux paramètres, mises à jour et réponses au support.

**Corrections**
- Page Utilisateurs : plus de débordement horizontal quand l'encadré « Inscription libre » n'est pas affiché.

## v0.8.0f (2026-11-22)
**Partager mon calendrier**
- Nouveau menu **Partages** : inviter une personne à voir son calendrier personnel, avec les droits choisis (voir, modifier, replanifier, supprimer). Elle **accepte ou refuse** depuis son tableau de bord ; droits modifiables et accès retirable à tout moment.
- Agenda : **Calendrier de …** dans la liste des calendriers. Ces tâches ne comptent pas dans votre charge.

**Absences : motif visible au choix**
- Dans la fenêtre Absence, **Rendre le motif visible pour** : ses équipes et/ou les personnes avec qui l'on partage son calendrier. Par défaut, toujours « absent » seulement ; la note reste privée. Destinataires vérifiés par le serveur. Migration 11.

**Projet**
- En développement, la version (nom des sauvegardes de migration) suit le `package.json`.

## v0.7.1b (2026-11-22)
**Corrections**
- Grands écrans : l'agrandissement général (texte, icônes ×1 à ×1,5) est retiré ; seul le calendrier prend la place disponible. Les tâches hautes y montrent plus de détails (étiquettes, début de la description), contenu calé en haut de la case.

**Projet**
- Branche `main` supprimée : `production` est la branche par défaut, `developpement` la branche de travail. CI sur ces deux branches.
- Fichiers de travail hors dépôt : `CLAUDE.md` retiré (ADR-003 révisée), ajouté à `.gitignore` et `.dockerignore`.

## v0.7.0f (2026-11-22)
**Comptes**
- **Réinitialiser le mot de passe** depuis Utilisateurs : mot de passe temporaire affiché une fois, sessions fermées, compte déverrouillé. Pas sur soi ni sur l'administrateur local.
- **Mot de passe temporaire à changer** : après une création ou une réinitialisation par un admin, la personne choisit son mot de passe avant tout le reste (imposé par le serveur). Mention « temporaire » dans la liste. Migration 10.
- **Supprimer un compte** : tâches personnelles supprimées, tâches d'équipe confiées à un membre actif ayant le droit « Modifier » dans chaque équipe concernée (pas d'élévation de droits), confirmation par l'identifiant, export proposé avant. Journalisé.
- **Exporter les données** (RGPD) : chacun dans Compte → Mes données ; l'administrateur pour un compte (journalisé). JSON sans secret ni donnée d'autrui.

**Corrections**
- Déconnexion : l'écran ne revenait pas à la connexion alors que le serveur avait bien fermé la session (régression de la v0.6.1, jamais publiée).

## v0.6.1b (2026-11-22)
**Corrections**
- Version du pied de menu figée en `0.2.1-dev` : en développement, le serveur relit maintenant `package.json` à chaque appel (`DEV_VERSION_FILE`), sans redémarrage.
- « C'est passé » → **Déplacer** proposait la date d'origine, si bien que valider ne changeait rien : la date proposée est maintenant le lendemain, à la même heure ; **Valider** reste grisé tant que le créneau est identique.
- Les confirmations (« Tâche déplacée… », « Marquée faite », retour arrière) ne s'affichent qu'**après** la réponse du serveur, et seulement si la tâche renvoyée porte le changement. La confirmation ne se perd plus quand la carte se referme entre-temps.
- La déconnexion n'est affichée que si le serveur l'a faite.

**Améliorations**
- **Session expirée** : retour automatique à l'écran de connexion, avec un message ; on retrouve la même page une fois reconnecté.
- **Tâches** : colonne **Annulée** (glisser, ou bouton ⊘), pour sortir une tâche abandonnée de « En cours » ; la flèche ← la rétablit.
- **Grands écrans** : contenu élargi (jusqu'à 110 rem), grille de l'agenda qui remplit la hauteur de l'écran ; les tâches hautes montrent plus de détails (étiquettes, description). Tailles de texte et d'icônes inchangées.

**Projet**
- Historique Git réécrit : un seul auteur (DRACORIX), sans co-auteur.

## v0.6.0f (2026-11-20)
**Équipes : invitations**
- Un responsable ou un administrateur **invite** ; la personne **accepte ou refuse** depuis son tableau de bord. Personne n'entre dans une équipe sans son accord.
- Invitations en attente visibles par les gestionnaires, avec **Retirer**. Seul un administrateur invite comme responsable. Migration 9 (`team_invitations`).

**Comptes**
- L'administrateur **désactive** un compte (sessions fermées, connexion refusée, invitations retirées), le **réactive**, ou **déverrouille** un compte bloqué après trop d'échecs. Impossible sur son propre compte ou sur le dernier administrateur actif. Journalisé.
- Un compte désactivé n'apparaît plus dans la recherche de personnes.

**Projet**
- Nettoyage : exports morts retirés (`Username`, `validTiming`), dépendance `zod` en double retirée de l'interface (fournie par le paquet partagé), notes techniques rangées par sujet (équipes, comptes) au lieu de s'empiler dans le tutoriel de l'agenda.

## v0.5.0f (2026-11-20)
**Rappels v2**
- Rappel **maintenant**, à une **date précise**, ou avant le début ou l'échéance ; jusqu'à 10 rappels par tâche.
- **Répétition** chaque jour, semaine ou mois jusqu'à une date (un an au plus) : « Vu » passe à l'occurrence suivante. Plusieurs jours précis = plusieurs rappels.
- Réenregistrer une tâche ne refait plus sonner les rappels déjà vus (correctif).
- Migration 8 : table des rappels recréée (ancre « date », heure murale, répétition), données conservées.

**Tâches passées**
- Une carte demande quoi faire d'une tâche dont le créneau est passé : Faite, Déplacer, Annuler (garder ou supprimer), Plus tard. Liste calculée par le serveur (`GET /api/tasks/review`), « Plus tard » mémorisé et levé si la tâche est replanifiée.

**Lisibilité**
- Texte des tâches sur trame (hachures, motifs) détaché par un léger halo de la couleur du fond (agenda, tableau de bord, liste).
- Liste des tâches : poignée de glisser-déposer en haut à droite, plus grande.

## v0.4.0f (2026-11-20)
**Tableau de bord**
- Bandeau **Rappels du jour** en haut : rappels échus ou qui sonnent aujourd'hui (calculés par le serveur), avec Ouvrir, 1 h, Vu.
- Le repère « maintenant » descend avec l'heure, dans la tâche en cours (journée et colonne du jour), comme dans l'agenda.
- Listes : étiquettes, puis icônes, puis titre ; tri par importance (défaut), date, durée ou étiquette ; filtre par catégorie (étiquette).
- La charge compte les tâches faites ; seules les tâches annulées en sortent. Les tâches annulées restent visibles, barrées.

**Tâches**
- Annuler une tâche : **la garder barrée** (rétablissable) ou **la supprimer** (définitif, droit « Supprimer »).
- Fenêtre de tâche : confirmation avant de fermer, d'annuler, de changer de page ou de quitter l'onglet si la saisie n'est pas enregistrée.
- Liste des tâches : titres alignés, importantes en tête de colonne.

**Agenda**
- En-tête sur deux lignes : période et navigation, puis Absence et Nouvelle tâche ; en dessous la vue, le calendrier et un menu **Affichage** (semaine ou jour J à la colonne choisie, week-ends, heures habituelles).
- Jour J à la 1re, 2e, 3e… colonne (remplace « Hier, puis aujourd'hui »).
- Squelette de chargement au lieu d'une grille vide ; données gardées pendant la navigation.

**Fluidité**
- Pages chargées à la demande (le premier affichage ne charge que le tableau de bord), squelettes de chargement.
- Animations courtes en CSS pur (aucune bibliothèque) : apparition des listes, menus, fenêtres, jauges, coche, repère « maintenant ». Coupées si le système demande moins d'animations.

## v0.3.0f (2026-11-20)
**Vue semaine au choix** (agenda et tableau de bord)
- Semaine par semaine (lundi → vendredi ou dimanche), **aujourd'hui en premier** (fenêtre glissante : mer, jeu, ven, lun, mar…) ou **hier puis aujourd'hui**. Les week-ends masqués sont sautés. Réglage dans l'agenda et dans Compte → Affichage.

**Tableau de bord**
- Aperçu au survol de toutes les tâches (journée, semaine, listes) avec les actions rapides.
- Frise « Aujourd'hui » refaite : rail aligné, points centrés, repère « maintenant » à sa place.
- Charge colorée : vert (léger), jaune, orange, rouge, bordeaux au-delà de 90 % de la journée habituelle, avec texte équivalent.
- Icône **journée surchargée** (plus de 8 h ou plus de 90 %) : au survol, conseils santé (pauses, eau, repos des yeux, durées légales) et liens officiels (INRS, Service-Public, ministère du Travail).

**Projet**
- Branches `developpement` (travail courant) et `production` (versions publiées) ; script d'installation servi depuis `production`.
- Version réelle affichée en pied de menu, y compris en local (`X.Y.Z-dev`).

## v0.2.1s (2026-11-20)
- Image updater : cosign recompilé avec Go 1.27.4 (CVE-2026-97054, HIGH, Go stdlib), exception de délai documentée.

## v0.2.0f (2026-11-19)
**Étiquettes**
- Fond, contour et forme réglables séparément, chacun avec sa couleur ; texte noir, blanc ou automatique, avec contrôle de lisibilité.
- 50 icônes, ou un emoji ; couleurs mémorisées dans le compte.
- Motifs allégés ; grand aperçu (horaires, description, auteur).

**Liste des tâches**
- Glisser-déposer entre colonnes, avec confirmation désactivable.
- Notification « Tâche déplacée dans … » avec **Annuler l'action**.
- Cartes plus riches (description, horaires, échéance, rappels, équipe, étiquettes, auteur) avec un dégradé de la couleur d'étiquette.

**Agenda**
- Option « Heures habituelles » (vue Semaine et Jour).
- La ligne « Journée » est masquée quand elle est vide.
- Survol d'une tâche : détail et actions Faite, Déplacer, Annuler la tâche, Ouvrir.
- Aujourd'hui et le passé sont plus lisibles.

**Absences**
- Congés, RTT, arrêts, formation, temps bloqué ; journée, matin ou après-midi.
- Le motif reste privé : les collègues ne voient que « absent ».

**Tableau de bord**
- Quatre chiffres compacts et la journée en tête.
- Puis la semaine (week-ends selon la préférence), les listes semaine ou mois, « à planifier » et l'historique des tâches faites.
- Le temps prévu est rapporté à la durée de la journée.

**Inscription**
- Questionnaire d'affichage facultatif. Les réglages sont aussi modifiables dans Compte → Affichage.

**Interface**
- Curseur main sur tout élément cliquable, curseur « interdit » avec explication sur ce qui est désactivé.
- La cloche des rappels s'ouvre au premier plan.

**Serveur**
- Migration 7.
- Préférences et absences validées côté serveur.
- Horodatage « fait » et annulation des tâches.

## v0.1.0 (2026-11-18)
- Socle : authentification, tâches, agenda, équipes et droits, jours fériés, mises à jour signées.
