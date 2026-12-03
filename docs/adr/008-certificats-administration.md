# ADR-008 : gestion des certificats depuis l'administration

## Statut
**Acceptée** (2026-11-26), après validation humaine des points ouverts (voir « Décisions » ci-dessous). Proposée le 2026-11-25.
Prolongée par l'[ADR-010](010-demande-de-certificat-ad-cs.md) (2026-11-30) : demande à l'AD CS, mode local, autorités de
l'entreprise, champ `type` dans la demande (sans `type` : la demande décrite ici, inchangée).

**Révisée le 2026-12-03 (v0.21.0, constats S-17, S-20, S-48 de l'audit de sécurité interne)** :
- **Changement d'émetteur confirmé sur le serveur**, plus seulement dans l'interface : un autre émetteur (autre autorité, y compris sous le même nom : « même émetteur » est prouvé par la signature, le nouveau certificat doit être signé par une autorité de la chaîne en service), un changement de mode ou le passage au certificat local sont vérifiés par root puis **mis en attente** jusqu'à `sudo vaeom certificat-confirmer` (affiche avant / après : mode, émetteur, empreinte SHA-256, dates ; la confirmation est liée au texte affiché ; abandon après 24 h ou par `sudo vaeom certificat-annuler`). Interface : « En attente de confirmation sur le serveur ». Le renouvellement par la même autorité reste direct. La décision 3 ci-dessous (`confirmeEmetteur`) reste exigée, en plus.
- **Ancienne clé sauvegardée** à chaque remplacement ou retrait : `/var/lib/vaeom-certs/sauvegardes/<instant>/` (root 0600, 5 gardées) : un administrateur web ne peut plus effacer la clé de l'entreprise.
- **`caddy.env` déplacé** de `/etc/vaeom/caddy.env` vers `/etc/vaeom/caddy/caddy.env` (migration automatique par `install.sh`) : le composant n'écrit plus que dans `/etc/vaeom/caddy` au sein de `/etc/vaeom`. Il n'a plus accès à D-Bus ni au gestionnaire systemd : Caddy est rechargé par `caddy reload` (socket d'administration) au lieu de `systemctl reload caddy`.
- **Déni de service** : 3 dépôts en 10 minutes au plus côté application (429) ; `sudo vaeom certificat-relancer` remet l'unité en service après une rafale (S-48). Analyse X.509 toujours faite en root (S-17 partiel, [EXCEPTIONS](../securite/EXCEPTIONS.md)). Tests : `certs-confirmation.test.ts`.

Implémentation : `deploy/certs/verif.mjs` (validations 2 à 9, module sans dépendance partagé par root et l'application),
`deploy/certs/vaeom-certs.mjs` (composant root), `deploy/systemd/vaeom-certs.{service,path}`, `deploy/install.sh`,
`apps/server/src/certs.ts` (routes), `apps/web/src/pages/Certificate.tsx` (Administration → Certificat). Livrée en
v0.18.0 ; sur un serveur existant, `install.sh` doit être relancé une fois pour installer le composant root. Variable
`CERTS_DIR` de l'application : dossier de l'état et de la zone d'attente (`/var/lib/vaeom-certs` par défaut).

## Décisions (validation humaine du 2026-11-26)
1. **Option 4 (`.path`)**, pas de polkit : le compte `vaeom` ne reçoit aucun droit nouveau.
2. **PFX plus tard.** La v1 accepte le PEM seul : certificat, clé et chaîne séparés, ou chaîne complète dans un fichier.
3. **Changement d'émetteur : avertir et confirmer.** L'interface affiche l'avertissement, l'administrateur confirme ; la
   confirmation fait partie de la demande (`confirmeEmetteur`) et root revérifie qu'elle est présente si l'émetteur change.
4. **Seuils proposés retenus** : 7 jours de validité restante au minimum (avertissement sous 30 jours), `notBefore` toléré
   5 min dans le futur, 64 Kio et 10 certificats au plus pour certificat + chaîne, 16 Kio pour la clé, 1 Kio pour la demande ;
   RSA ≥ 2048 bits, ECDSA P-256 / P-384, Ed25519 ; signatures SHA-1 et MD5 refusées.
5. **Passage de `internal` / Let's Encrypt à `fichiers` depuis l'interface : oui, avec confirmation** (`confirmeBascule`,
   revérifiée par root), et retour arrière automatique (fichiers ET lignes `VAEOM_TLS` / `VAEOM_TLS_KEY`) si Caddy ne repart pas.

### Précisions d'implémentation (écarts assumés avec la proposition)
- **Zone d'attente déplacée** : `/var/lib/vaeom-certs/attente/` (`vaeom` 0700) dans `/var/lib/vaeom-certs` (`root:vaeom` 0750),
  et non `/var/lib/vaeom/certs-attente/`. Le dossier parent appartient à root : `vaeom` ne peut ni renommer ni remplacer
  sa zone d'attente (par exemple par un lien vers `/etc/caddy/certs` entre deux opérations de root). En plus, root ouvre le
  dossier une fois (`O_DIRECTORY|O_NOFOLLOW`) et y accède par `/proc/self/fd/<n>/<nom fixe>` (équivalent d'`openat` en Node).
  `vaeom.service` reçoit `ReadWritePaths=-/var/lib/vaeom-certs/attente` et `InaccessiblePaths=-/var/lib/vaeom-certs/travail`.
- **Node.js plutôt qu'openssl** : le composant est écrit en Node sans dépendance (`node:crypto` `X509Certificate`,
  `createPrivateKey` / `createPublicKey`, `node:tls` pour la poignée de main de contrôle). Aucun appel à openssl, donc
  aucun analyseur de ligne de commande ni fichier temporaire ; seules commandes lancées : `/usr/bin/caddy validate` et
  `/usr/bin/systemctl reload|is-active caddy.service`, chemins absolus, arguments fixes, sans shell. Le même module de
  validation sert à l'aperçu de l'application : une seule logique à auditer.
- **Fichiers reconstruits** : root n'installe jamais le texte déposé, mais la chaîne réordonnée (feuille puis chaque autorité)
  ré-encodée depuis le DER, et la clé réexportée en PKCS#8. Le texte hors des blocs PEM (« Bag Attributes ») est ignoré et
  signalé ; un bloc `EC PARAMETERS` accompagnant une clé EC est toléré. Une chaîne fournie dans le désordre est remise dans
  l'ordre (avertissement) ; un certificat sans lien de signature avec la chaîne est refusé.
- **Demande** : `{"id","at","empreinte","confirmeEmetteur","confirmeBascule"}`, exactement ces champs (refus sinon) ;
  l'empreinte SHA-256 de la feuille doit être celle du certificat déposé.
- **Sauvegarde** : `/etc/caddy/certs/precedent/` en `root:root` 0700 (Caddy n'en a pas besoin), vidée après un succès
  (l'ancienne clé ne reste pas sur le disque).
- **Verrou** : fichier créé en exclusif (`O_EXCL`) avec le PID, en plus de la sérialisation d'une unité oneshot par systemd.
- **Capacités** : `CAP_NET_BIND_SERVICE` est ajoutée à l'ensemble limite, uniquement pour pouvoir exécuter
  `/usr/bin/caddy` (le paquet lui donne cette capacité de fichier ; hors de l'ensemble limite, `execve` échoue). Avec
  `NoNewPrivileges`, elle n'est jamais acquise. `ReadWritePaths` comprend `/etc/vaeom` (remplacement atomique de
  `caddy.env` par renommage, seules les lignes `VAEOM_TLS` et `VAEOM_TLS_KEY` changent).
- **Certificat actuel affiché** : root écrit un **résumé public** (sujet, SAN, émetteur, dates, empreinte, mode) dans
  `etat.json` à chaque passage. Sans demande en attente, le service ne fait que ce relevé : `install.sh` le lance en fin
  d'installation. En mode `fichiers`, le résumé vient de `fullchain.pem` ; sinon, du certificat présenté sur
  `127.0.0.1:443`. L'application ne lit jamais `/etc/caddy/certs`.
- **Journal d'audit** : `certificat.depose` (empreinte, sujet, émetteur, dates, confirmations), puis le résultat de root
  recopié une seule fois par l'application, au nom de l'administrateur qui a déposé : `certificat.installe`,
  `certificat.refuse`, `certificat.retour_arriere`, `certificat.echec_critique`. Jamais la clé.
- **Non fait en v1** : la commande console `sudo vaeom certificat` (option 6 ; en secours, relancer `install.sh` avec
  `VAEOM_CERT`, `VAEOM_KEY`, `VAEOM_CA`), la notification à tous les administrateurs, le PFX.

## Contexte
- Aujourd'hui, un certificat fourni (`VAEOM_TLS=fichiers`) n'entre que par `deploy/install.sh`, lancé par root : il vérifie la correspondance clé/certificat, le nom (`-checkhost`), l'expiration, puis copie `fullchain.pem` et `key.pem` dans `/etc/caddy/certs` (`root:caddy` 0640) et recharge Caddy. Un renouvellement demande donc une session SSH et `sudo`.
- Les administrateurs fonctionnels (souvent sans accès au serveur) veulent déposer le certificat renouvelé depuis **Administration → Paramètres**.
- L'application tourne sous le compte `vaeom`, **sans aucun privilège** (`ProtectSystem=strict`, `ReadWritePaths=/var/lib/vaeom`, aucune capacité, `NoNewPrivileges`). Caddy tourne sous `caddy` ; son API d'administration est sur un socket Unix réservé à `caddy`. L'updater (`vaeom-maj`) n'a de droits polkit que sur `vaeom.service` et lui-même (ADR-006).
- Règle de l'ADR-006 : root ne lit ni n'écrit jamais **à travers** un chemin contrôlé par un compte non privilégié.
- Un certificat mal posé coupe le HTTPS, donc l'interface qui permettrait de le corriger : il faut un retour arrière **automatique**.

## Options comparées

| | Option | Privilège donné à l'application | Retour arrière | Avis |
|---|---|---|---|---|
| 1 | L'application écrit directement dans `/etc/caddy/certs` et recharge Caddy | Écriture sur la configuration TLS du frontal, droit de recharger Caddy | À sa charge, sans garantie (elle peut être celle qui est cassée) | **Écartée** : une faille de l'application deviendrait une prise de contrôle du TLS |
| 2 | L'application pousse le certificat par l'API d'administration de Caddy (`load_pem`) | Accès au socket admin = **toute** la configuration de Caddy (routes, `file_server`, mandataires) | Possible par l'API | **Écartée** : bien plus large que le besoin |
| 3 | L'updater (`vaeom-maj`) installe le certificat | Aucun pour l'application, mais `vaeom-maj` devrait écrire dans `/etc/caddy` et recharger Caddy | Oui | **Écartée** : mélange mises à jour et TLS, élargit le compte le plus exposé au réseau (GitHub) |
| 4 | **Zone d'attente + composant root minimal déclenché par une unité `.path`** | Aucun : l'application dépose des fichiers dans **son** dossier | Oui, par le composant root | **Proposée** |
| 5 | Même composant, démarré par l'application via une règle polkit (`systemctl start vaeom-certs.service`) | Un droit polkit pour `vaeom` sur une unité | Oui | Variante : donne une action explicite, mais crée le premier droit polkit du compte `vaeom` ; à préférer seulement si `.path` pose problème |
| 6 | Commande console `sudo vaeom certificat <cert> <clé> [<chaîne>]` | Aucun | Oui | **Complément** : même composant root, pour qui a SSH (et en secours si l'interface est inaccessible) |

## Décision proposée
Options **4 + 6**, avec un seul composant root partagé.

### Dépôt par l'application (compte `vaeom`, sans privilège)
- Route réservée à l'**administrateur** (pas au sous-administrateur : le TLS protège toute l'instance), CSRF et Origin comme toute route, limitée (ex. 10 / heure), journalisée (`certificat.depose`).
- Formats acceptés en v1 : **PEM** (certificat, chaîne, clé non chiffrée). PFX/PKCS#12 : converti **par l'application** (sans privilège) dans une version ultérieure, jamais par root, mot de passe jamais écrit sur disque.
- Pré-contrôle par l'application (Node `crypto.X509Certificate`) pour un retour immédiat dans l'interface. Ce pré-contrôle n'est **qu'une aide** : root refait tout.
- Écriture dans `/var/lib/vaeom-certs/attente/` (`vaeom` 0700, dossier parent à root) : `fullchain.pem`, `key.pem` (0600), puis `demande.json` en **dernier**, par renommage atomique (`{"id": "<aléa>", "at": "<instant>", "empreinte": "<SHA-256>", "confirmeEmetteur": bool, "confirmeBascule": bool}`, rien d'autre : aucun chemin, aucune commande, aucun nom de domaine).
- Résultat lu dans `/var/lib/vaeom-certs/etat.json` (`root:vaeom` 0640) : `en_cours`, `installe` (empreinte, sujet, fin de validité), `refuse` (raison lisible), `retour_arriere` (raison), `echec_critique` ; plus le résumé public du certificat en place (`actuel`). Affiché dans l'interface, recopié dans le journal (`certificat.installe`, `certificat.refuse`, `certificat.retour_arriere`, `certificat.echec_critique`).

### Composant root (`vaeom-certs.service`, oneshot, déclenché par `vaeom-certs.path`)
- `vaeom-certs.path` : `PathExists=/var/lib/vaeom-certs/attente/demande.json` ; `vaeom-certs.service` : `Type=oneshot`, `TimeoutStartSec=300` (pire cas avec retour arrière), limite de démarrages (ex. 5 en 10 min).
- Script installé par `install.sh` dans `/usr/local/libexec/vaeom-certs/` (`vaeom-certs.mjs` et `verif.mjs`, `root:root`, dossier 0755). **Jamais** exécuté depuis `/opt/vaeom/releases` (écrit par `vaeom-maj`) : sinon l'updater deviendrait root. Il change seulement quand `install.sh` est relancé.
- Durcissement : `ProtectSystem=strict`, `ReadWritePaths=/etc/caddy/certs /var/lib/vaeom-certs /etc/vaeom`, `ProtectHome=yes`, `PrivateTmp=yes`, `NoNewPrivileges=yes`, `CapabilityBoundingSet=CAP_CHOWN CAP_FOWNER CAP_DAC_OVERRIDE CAP_NET_BIND_SERVICE` (voir les précisions), `RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6` (D-Bus pour recharger Caddy, boucle locale pour le contrôle HTTPS), `SystemCallFilter=@system-service`, `IPAddressAllow=localhost`, `MemoryMax=192M`, `TasksMax=32`.
- Un seul traitement à la fois : systemd ne lance jamais deux fois à la fois un service oneshot (pas de verrou fichier, qui restait en place après un arrêt brutal ; l'ancien `verrou` est effacé au lancement).
- Lancé aussi **au démarrage de la machine** (`WantedBy=multi-user.target`) : un état `en_cours` trouvé au lancement vient toujours d'un traitement interrompu (arrêt, délai dépassé). La sauvegarde `precedent/` de cette demande (reconnue par `precedent/manifeste.json`, écrit après la copie et avant tout changement) est restaurée (fichiers et anciennes lignes `VAEOM_TLS*`), Caddy rechargé et contrôlé, état `retour_arriere` (raison : interruption) ; `echec_critique` si l'ancienne configuration ne repart pas. Sans manifeste de cette demande, rien n'avait changé : rien n'est restauré.
- **Zone d'attente toujours vidée** dès qu'une demande est prise en charge, quelle que soit l'erreur (`caddy.env` illisible, zone mal réglée, `demande.json` qui est un dossier, erreur imprévue) : état `refuse` avec la raison, jamais une demande laissée en place (`vaeom-certs.path` relancerait le service en boucle). Effacement prudent : `lstat` d'abord, un lien est effacé lui-même, seul un vrai dossier l'est récursivement.
- **Délais bornés côté application** : un `en_cours` sans nouvelle depuis plus de **10 minutes**, ou une demande jamais prise en charge depuis plus de 10 minutes, est tenu pour interrompu (`interrompu`, affiché « Traitement interrompu : relancez le dépôt ») et ne bloque plus un nouveau dépôt ; les restes de la demande abandonnée sont effacés par l'application avant le dépôt.

### Validation par root (toutes bloquantes, sauf mention)
1. **Fichiers** : dossier d'attente ouvert une fois (`O_DIRECTORY|O_NOFOLLOW`), puis chaque fichier **relativement à ce dossier** (`openat`, `O_NOFOLLOW`, noms fixes) ; refus si lien, si pas un fichier régulier, si propriétaire différent de `vaeom`, si plus d'un lien physique. Contenu copié dans une zone privée de root (`/var/lib/vaeom-certs/travail/`, 0700) **avant** toute analyse : plus aucune lecture dans la zone de `vaeom` ensuite (pas de course entre contrôle et usage).
2. **Tailles** : certificat + chaîne ≤ 64 Kio, au plus 10 certificats ; clé ≤ 16 Kio ; `demande.json` ≤ 1 Kio.
3. **Format** : PEM strict (blocs `CERTIFICATE`, une seule clé `PRIVATE KEY` / `RSA PRIVATE KEY` / `EC PRIVATE KEY`), aucun autre bloc ; clé chiffrée refusée (Caddy ne la lirait pas).
4. **Algorithmes** : RSA ≥ 2048 bits, ECDSA P-256 / P-384, Ed25519 ; signature SHA-1 ou MD5 refusée.
5. **Correspondance** : clé publique du certificat feuille = clé publique dérivée de la clé privée.
6. **Chaîne** : feuille en premier, chaque certificat signé par le suivant. Confiance du magasin système (`openssl verify`) : **avertissement** seulement (les autorités d'entreprise sont courantes).
7. **Dates** : `notBefore` ≤ maintenant + 5 min ; `notAfter` > maintenant + 7 jours (refus d'un certificat quasi expiré) ; avertissement sous 30 jours.
8. **Noms** : le SAN couvre `VAEOM_DOMAIN`, lu par root dans `/etc/vaeom/caddy/caddy.env` (**jamais** dans la demande) ; avertissement pour chaque `VAEOM_ALIASES` non couvert (comme `install.sh`).
9. **Usage** : si `extendedKeyUsage` est présent, il contient `serverAuth` ; certificat feuille non-CA.
- Outils : `node:crypto` (aucun programme externe pour l'analyse), sur les fichiers de la zone privée.

### Installation et retour arrière automatique
1. Copie de la configuration en place dans `/etc/caddy/certs/precedent/` (`root:root` 0700).
2. Écriture de `fullchain.pem.nouveau` et `key.pem.nouveau` (`root:caddy` 0640), `fsync`, puis renommage atomique sur `fullchain.pem` et `key.pem`.
3. Si l'instance n'était pas en `VAEOM_TLS=fichiers`, les lignes `VAEOM_TLS` et `VAEOM_TLS_KEY` de `/etc/vaeom/caddy/caddy.env` prend la valeur **fixe** `/etc/caddy/certs/fullchain.pem /etc/caddy/certs/key.pem` (aucune valeur venue de la demande ; ancienne ligne gardée pour le retour arrière).
4. `caddy validate` sur la configuration, puis `systemctl reload caddy`.
5. Contrôles (30 s au plus) : `caddy.service` actif, et poignée de main TLS sur `127.0.0.1:443` avec SNI `VAEOM_DOMAIN` qui présente **l'empreinte du nouveau certificat**, puis `GET /healthz` en 200.
6. Échec à n'importe quelle étape : remise des fichiers de `precedent/` (et des anciennes lignes `VAEOM_TLS` / `VAEOM_TLS_KEY`), rechargement, nouveau contrôle ; état `retour_arriere` avec la raison. Si même l'ancienne configuration ne repart pas : état `echec_critique`, journal en erreur, intervention console (`sudo vaeom certificat` ou `install.sh`).
7. Fin : fichiers de la zone d'attente et de la zone privée **effacés** (la clé ne reste pas dans `/var/lib/vaeom`), `etat.json` écrit par renommage atomique, **puis** sauvegarde `precedent/` effacée (gardée seulement après un `echec_critique`, pour l'intervention console).

### Journalisation
- journald (`vaeom-certs.service`) : étapes, empreintes SHA-256, sujet, émetteur, dates, résultat. **Jamais** le contenu de la clé.
- Application : événements `certificat.*` dans le journal d'audit et `journal.db`.

### Ce que root ne fait JAMAIS
- Suivre un lien symbolique, ou ouvrir un fichier de la zone d'attente autrement que par un nom fixe relatif au dossier ouvert.
- Lire hors de la zone d'attente ce que la demande désignerait : la demande ne contient **aucun** chemin, nom de domaine, commande ni option.
- Exécuter, interpréter ou passer à un shell un contenu déposé (pas d'`eval`, pas de `source`, pas de nom de fichier venu de l'extérieur dans une commande).
- Écrire ailleurs que dans `/etc/caddy/certs`, `/var/lib/vaeom-certs`, les lignes `VAEOM_TLS` et `VAEOM_TLS_KEY` de `/etc/vaeom/caddy/caddy.env`, et effacer les fichiers fixes de la zone d'attente.
- Exécuter du code de `/opt/vaeom` (écrit par l'updater).
- Écrire la clé privée dans un journal, ou la laisser dans la zone d'attente après traitement.
- Redémarrer autre chose que recharger `caddy.service`.

## Conséquences
- **[+]** L'application reste sans privilège : sa compromission permet au pire de **proposer** un certificat, qui doit encore être valide, couvrir le domaine officiel et correspondre à sa clé. Elle ne peut ni lire la clé en place, ni toucher à la configuration de Caddy.
- **[+]** Retour arrière automatique : un mauvais certificat ne coupe pas durablement l'accès.
- **[+]** Même composant pour l'interface et la console (`sudo vaeom certificat`) : une seule logique à auditer et à tester.
- **[-]** Un composant root de plus, à tester sur chaque version d'Ubuntu ciblée (contrôles `openssl`, unités `.path`). Il ne se met à jour qu'en relançant `install.sh` (choix volontaire, à documenter dans MISE-A-JOUR.md).
- **[-]** Une application compromise pourrait remplacer un certificat valide par un **autre certificat valide** pour le même domaine dont elle détiendrait la clé (par exemple obtenu auprès d'une autorité d'entreprise) : interception possible. Atténuations : administrateur seul, alerte dans le journal et notification à tous les administrateurs à chaque installation, empreinte affichée ; option à trancher : n'accepter qu'un certificat du **même émetteur** que l'actuel, sauf confirmation par la console.
- **[-]** La clé privée transite par l'application (HTTPS, mémoire, fichier 0600 effacé après traitement).
- **[-]** Le rechargement de Caddy ferme les connexions longues (temps réel) : les navigateurs se reconnectent seuls.

## Points validés (humain, 2026-11-26)
Voir « Décisions » en tête : `.path` ; PFX plus tard ; changement d'émetteur averti et confirmé ; seuils proposés ;
passage à `fichiers` depuis l'interface avec confirmation et retour arrière automatique.

## À vérifier sur un vrai serveur Ubuntu (non testable sous Windows ni en CI)
- Vérifié le 2026-12-01 : `caddy validate` sous `IPAddressAllow=localhost` ne doit contacter aucun service extérieur ; un certificat d'AD avec répondeur OCSP le bloquait jusqu'au délai, d'où `ocsp_stapling off` (v0.20.1).
- Déclenchement de `vaeom-certs.path`, durcissement de `vaeom-certs.service` (Node, `caddy validate` et `systemctl` sous
  `SystemCallFilter=@system-service`, `IPAddressAllow=localhost`, capacités) ;
- rechargement de Caddy avec des fichiers de même chemin (nouvelle empreinte bien présentée), bascule `internal` →
  `fichiers` et retour arrière (certificat refusé par `caddy validate`, Caddy arrêté) ;
- lecture par `/proc/self/fd/<n>/<nom>`, refus d'un lien symbolique, d'un lien physique, d'un tube dans la zone d'attente.

## Alternatives écartées
Voir le tableau : options 1, 2 et 3. Let's Encrypt seul ne suffit pas (serveurs internes sans accès entrant, autorités d'entreprise).
