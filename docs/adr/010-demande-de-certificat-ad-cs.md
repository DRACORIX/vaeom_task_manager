# ADR-010 : demande de certificat à l'autorité de l'AD (AD CS) depuis l'administration

## Statut
**Acceptée (2026-11-30)**. Proposée le même jour, complétée après une revue de sécurité indépendante (points M1 à M3, L4
à L9, recommandations de sécurité sur les questions ouvertes), puis validée par l'humain avec les décisions ci-dessous.

**Révisée le 2026-12-03 (v0.21.0)** : les décisions de l'[ADR-008](008-certificats-administration.md) révisées s'appliquent ici. Le premier certificat de l'AD sur un serveur en certificat local, un certificat d'une autre autorité que celle en service et le passage au mode local attendent `sudo vaeom certificat-confirmer` sur le serveur ; le renouvellement signé par l'autorité en service reste direct. `caddy.env` est désormais `/etc/vaeom/caddy/caddy.env`. Tests : `certs-confirmation.test.ts`.
Maquette interactive (développement uniquement) : `/propositions/certificats-ad-cs`
(`apps/web/src/propositions/certificats-ad-cs.tsx`).

Implémentation (lots certificats 1 et 2) : `deploy/certs/verif.mjs` (noms, encodeur DER de la demande, appariement,
autorités), `deploy/certs/vaeom-certs.mjs` (types de demande, clé et demande créées par root, mode local, autorités,
expiration), `deploy/systemd/vaeom-certs.timer`, `deploy/systemd/vaeom.service` (`InaccessiblePaths`), `deploy/install.sh`
(`demande-ad/` créé avant le démarrage de l'application), `apps/server/src/certs.ts` et `certs-fichiers.ts` (routes,
lecteur DER / PKCS#7), `apps/web/src/pages/Certificate.tsx` et `apps/web/src/pages/certificat/` (choix du mode,
assistant, boîte de confirmation, autorités). `deploy/DEPLOY_VERSION` = 3. La surveillance (§ 7 : alertes 30 / 14 / 7
jours, bandeau, cloche) est le lot 3, pas encore fait.

## Décisions (validation humaine du 2026-11-30)
Les 8 recommandations de sécurité sont acceptées :
1. **C1** : encodeur DER minimal en Node dans le composant root (aucun fichier de configuration openssl). La CI relit
   chaque demande produite par les tests avec `openssl req -verify` quand openssl est présent (Linux ; aussi sous Windows
   si openssl est installé), et un lecteur ASN.1 indépendant la relit octet par octet partout.
2. **V2** : l'application convertit DER et PKCS#7 ; root ne lit que des blocs PEM `CERTIFICATE` et vérifie chaque
   certificat X.509 un par un avec `node:crypto`.
3. **RSA 3072 par défaut**, RSA 2048 en repli ; ECDSA P-256 **caché** (accepté par root, non proposé par l'application).
4. **Demande en attente : 30 jours**, expiration appliquée par root au démarrage et chaque jour (`vaeom-certs.timer`) ;
   annulable depuis l'interface.
5. **A2** : autorité de l'entreprise enregistrée une fois, aux conditions M2 : action explicite de l'administrateur,
   confirmation propre (empreinte SHA-256 complète, comparée hors bande), audit ; root revérifie `CA:TRUE`,
   `keyCertSign`, 5 au plus ; jamais dans le magasin de confiance du système.
6. **Toujours un clic explicite « Installer »** (champ `confirmeInstallation: true` exigé par le serveur).
7. **Un nom est exigé** pour le parcours AD ; une IP seulement comme nom supplémentaire dans le SAN.
8. Notifications d'expiration aux administrateurs seulement (lot 3).

Décisions d'interface du même jour :
- **Choix du mode** (proposition A) : *Administration → Certificat → Nouveau certificat* propose (1) **Local, généré
  automatiquement** (autorité interne de Caddy), (2) **Demander à l'AD de l'entreprise** (l'assistant), (3) **Importer
  un certificat existant** (dépôt PEM de l'ADR-008). Le passage au mode local passe par le composant root : nouveau type
  fermé `interne` (`confirmeBascule: true` exigé), même sauvegarde, `caddy validate`, contrôles et retour arrière que
  l'ADR-008 ; seules les lignes `VAEOM_TLS="internal"` et `VAEOM_TLS_KEY=""` changent ; le certificat fourni et sa clé
  sont effacés de `/etc/caddy/certs` après un passage réussi. Correctif d'affichage du mode local livré avec (§ 7).
- **Noms modifiables, contrôlés** (proposition B, **change le § 2** qui prévoyait des noms construits par root seul
  depuis `caddy.env`) : CN et SAN sont pré-remplis avec l'adresse officielle et les autres adresses, **modifiables** par
  l'administrateur. Le serveur PUIS root valident la syntaxe stricte (nom RFC 1123 en ASCII, nom accentué en forme
  `xn--` ; IPv4 ou IPv6 seulement dans le SAN), CN = nom de 64 caractères au plus et présent dans le SAN, l'adresse
  officielle doit figurer dans le SAN (sinon le certificat serait refusé à l'installation), 20 noms au plus, **aucun
  joker** (aucune raison de délivrer un joker à un seul serveur ; un joker élargirait l'usage de la clé), doublons
  retirés. Les noms voyagent dans une liste JSON fermée (`cn`, `san`), revalidée par root, **jamais interpolée** dans un
  shell ou un fichier de configuration (seulement encodée en DER). Chaque demande est journalisée avec ses noms. Un nom
  qui n'est ni l'adresse officielle ni une autre adresse de l'installation donne un avertissement non bloquant (« ce nom
  ne mène peut-être pas à ce serveur »).
- **Boîte de confirmation avant l'installation** (proposition C) : CN, SAN, émetteur, dates, type de clé, empreinte
  SHA-256, « correspond à la demande en attente » ✓/✗, « chaîne complète et vérifiée » ✓/✗, autorité et son empreinte ;
  boutons *Installer* / *Annuler*.
- **Textes plus simples** partout (phrases courtes, pour un débutant) ; **types de fichier sans ambiguïté** : badge icône
  + texte du type seul, avec ses extensions : « Demande (.csr) », « Certificat (.cer, .crt) », « Chaîne (.p7b) »,
  « Clé privée (.key) », « PFX (.pfx, .p12) » (décision du 2026-12-01 : aucun tiret cadratin, le rôle est dit à côté).

Précisions d'implémentation :
- `keyCertSign` d'une autorité : lu dans l'extension `keyUsage` du DER **déjà accepté** par `X509Certificate`
  (lecteur borné de `verif.mjs`, sans récursion) ; `node:crypto` n'expose pas ce bit. Seul cas où root lit du DER, sur un
  certificat validé par OpenSSL.
- Un certificat `.p7b` rendu par `/certsrv` en « Base 64 » sous l'en-tête `CERTIFICATE` (PKCS#7 à l'intérieur) ou
  `PKCS #7 SIGNED DATA` est reconnu ; un PKCS#7 avec signataire est refusé (seule une chaîne « certificats seuls » est
  acceptée).
- Le certificat de l'autorité à ajouter transite par le nom fixe `fullchain.pem` de la zone d'attente (aucun nom
  nouveau) ; les types sans fichier refusent tout fichier présent.
- `etat.json` porte `composantVersion: 3` ; absent = 2 : l'application grise « Local » et « Demander à l'AD » avec
  « relancez sudo bash install.sh », et ne revient jamais d'elle-même au flux ADR-008.
- Limites de débit : création et annulation de demande 5 par heure (chacune), dépôt 10 par heure, autorités 10 par
  heure, mode local 5 par heure, aperçus 30 par 10 minutes, vérification des noms 120 par 10 minutes.

Prolonge l'[ADR-008](008-certificats-administration.md) (zone d'attente, composant root `vaeom-certs`, validation
`verif.mjs`, installation et retour arrière automatique) : tout ce qui n'est pas redit ici en reste inchangé.

## Contexte
- Aujourd'hui, un certificat signé par l'autorité de l'AD se fait **à la main** ([INSTALLATION](../INSTALLATION.md),
  § 6 ter) : `sudo openssl req …` en SSH, `certreq` ou la page `/certsrv` côté Windows, conversion du `.p7b` avec
  `openssl pkcs7 | grep | sed`, puis `install.sh` ou dépôt dans *Administration → Certificat* avec la clé.
- Demande de l'utilisateur : **tout faire depuis l'interface**, pour quelqu'un qui n'y connaît rien. Générer la demande,
  savoir quel fichier transmettre et lequel rapporter, déposer le fichier rendu par l'AD CS, et **surveiller** les
  fichiers et leur validité. Il faut afficher le **type** de chaque fichier pour ne rien confondre.
- Erreurs fréquentes constatées : modèle « Utilisateur » au lieu de « Serveur Web » ; dépôt de la demande (`.csr`) à la
  place du certificat ; clé privée envoyée par courriel à l'administrateur de l'AD ; certificat seul sans la chaîne ;
  certificat qui correspond à une **autre** demande (ancienne, ou faite sur un poste).
- Défaut d'affichage relevé en mode « certificat interne (autorité de Caddy) » : la page montre la feuille de 12 heures
  « Valable … (0 jours restants) » en rouge, et un « Sujet » vide. C'est normal pour Caddy (feuille renouvelée seule,
  sujet vide, nom dans le SAN), mais alarmant et incompréhensible.
- Contraintes : application sous `vaeom` sans privilège ; root ne lit rien à travers un chemin de `vaeom` (ADR-006) ;
  **aucune dépendance npm nouvelle** : `node:crypto` et, au besoin, `openssl` déjà installé par `install.sh`.

## Décisions à prendre et options comparées

### 1. Où naît et où vit la clé privée

| | Option | La clé est lisible par | Avis |
|---|---|---|---|
| K1 | Générée par l'**application** (`vaeom`), déposée ensuite avec le certificat (flux ADR-008) | `vaeom`, sa mémoire, la zone d'attente | **Écartée** : une faille de l'application permet de voler la clé, donc d'usurper le serveur pendant toute la validité du certificat |
| K2 | Générée sur le **poste** de l'administrateur (`openssl` ou `certreq -new`), déposée avec le certificat | Le poste, le transport, l'application | **Écartée** pour le parcours guidé : c'est le flux actuel, source des erreurs ; reste possible par ADR-008 |
| K3 | Générée par le **composant root**, dans une zone root seule `/var/lib/vaeom-certs/demande-ad/` (`root:root` 0700, `key.pem` 0600) | root seul | **Proposée** |
| K4 | Générée par root directement dans `/etc/caddy/certs/` (sous-dossier) | root, et Caddy si les droits glissent | Écartée : mélange la clé en service et la clé en attente ; une erreur de droits l'exposerait à `caddy` |

Décision proposée : **K3**.
- `vaeom.service` reçoit `InaccessiblePaths=-/var/lib/vaeom-certs/demande-ad` (comme `travail/`). Le dossier parent
  reste `root:vaeom` 0750 : `vaeom` ne peut ni le renommer ni le remplacer.
- **`install.sh` crée `demande-ad/` (`root:root` 0700) avant de (re)démarrer `vaeom.service`** : avec le préfixe `-`,
  systemd ignore **en silence** un chemin absent, et la protection `InaccessiblePaths` ne s'appliquerait pas si le
  dossier était créé plus tard. Le composant root refuse de créer une demande si le dossier n'existe pas déjà avec ces
  droits (il ne le crée jamais lui-même). La désinstallation efface `demande-ad/`, `demande-ad.csr` et `autorites.pem`.
- Génération par `node:crypto` `generateKeyPairSync` (pas d'appel à openssl pour la clé), écriture `O_CREAT|O_EXCL`,
  mode 0600, `fsync`. La clé **ne sort jamais** de cette zone sauf pour être installée dans `/etc/caddy/certs/key.pem`
  par le même composant.
- **Une nouvelle clé à chaque demande** (pas de réutilisation de la clé en service pour un renouvellement).
- La clé n'apparaît dans aucun journal, aucun `etat.json`, aucune réponse d'API. Seule son **empreinte de clé publique**
  (SHA-256 du SPKI) est publiée, pour l'appariement et l'affichage.

### 2. Comment fabriquer la demande (CSR, PKCS#10)

`node:crypto` crée la clé et signe, mais ne sait pas assembler une demande PKCS#10.

| | Option | Pour | Contre |
|---|---|---|---|
| C1 | **Encodeur DER minimal en Node** dans `deploy/certs/` (une centaine de lignes : `SEQUENCE`, `SET`, `OID`, `UTF8String`, `BIT STRING`, `[0]`), signature par `crypto.sign` | Aucun programme externe (comme ADR-008) ; testable sous Windows et en CI ; seul code d'**écriture** (pas d'analyse d'entrée hostile) | Code à auditer ; une erreur d'encodage ferait refuser la demande par l'AD CS (couvert par tests et `openssl req -verify` en CI Linux) |
| C2 | `openssl req -new -key … -config <fichier>` lancé par root, fichier de configuration écrit par root depuis des valeurs validées | Implémentation de référence | Nouveau programme externe pour root, fichier temporaire, syntaxe de configuration openssl à échapper (nom de domaine injecté dans un fichier interprété) |

Recommandation : **C1**, avec un test qui relit la demande (`openssl req -verify -noout -text` en CI Linux, relecture DER
en Node partout). C2 reste le repli si l'encodeur pose problème.

**Contenu de la demande** (proposé ici : construit **par root** depuis `/etc/vaeom/caddy/caddy.env` ; **décision du 2026-11-30** : noms pré-remplis et modifiables, validés par le serveur puis par root, voir « Décisions ») :
- Sujet : `CN=<VAEOM_DOMAIN>` seulement (pas d'`O`, `OU`, `C` : le modèle « Serveur Web » de l'AD CS prend le sujet de
  la demande ; un champ libre serait une entrée de plus).
- SAN : `DNS:<VAEOM_DOMAIN>` puis chaque `VAEOM_ALIASES` (`DNS:` pour un nom, `IP:` pour une adresse IPv4 ou IPv6),
  dans cet ordre, sans doublon, 20 noms au plus, chaque nom revalidé (syntaxe de nom d'hôte stricte, pas de `*`).
- Extensions demandées : `keyUsage` critique (`digitalSignature, keyEncipherment` pour RSA ; `digitalSignature` pour
  ECDSA), `extendedKeyUsage = serverAuth`, `basicConstraints CA:FALSE`. L'AD CS peut les remplacer par celles du modèle :
  c'est le certificat rendu qui est vérifié (ADR-008, point 9), pas la demande.
- Signature SHA-256.
- **Type de clé** : la requête ne peut choisir que dans une liste fermée, revalidée par root.
- **Détails d'encodage (C1)** : demande PKCS#10 version 0 ; sujet `CN` en `UTF8String`, **64 caractères au plus**
  (limite X.520 : root refuse de créer la demande si `VAEOM_DOMAIN` est plus long, avec un message clair) ; extensions
  portées par l'attribut `extensionRequest` (OID 1.2.840.113549.1.9.14) ; SAN `dNSName` en `IA5String` (ASCII seul :
  un nom internationalisé doit être en forme `xn--`), `iPAddress` en `OCTET STRING` de **4 octets** (IPv4) ou **16 octets**
  (IPv6) ; longueurs DER en forme définie minimale. La CI (Linux) relit chaque demande produite par les tests avec
  `openssl req -verify -noout -text` (signature valide, CN, SAN et extensions attendus) ; sous Windows, relecture DER en
  Node.

| Type | Compatibilité AD CS | Avis |
|---|---|---|
| **RSA 3072** | Accepté par le modèle « Serveur Web » (v1, taille minimale 2048) et par les modèles v2+ | **Par défaut** (c'est déjà la valeur du § 6 ter) |
| RSA 2048 | Partout, y compris des autorités anciennes | Proposé seulement si l'AD CS refuse 3072 (rare) |
| ECDSA P-256 | Demande un modèle v2+ avec fournisseur KSP autorisant ECDSA_P256 ; le « Serveur Web » d'origine est souvent RSA seul | Option avancée, désactivée par défaut, **à vérifier** sur l'AD CS cible |

### 3. Une seule demande en attente, expiration, annulation
- **Une seule** demande AD en attente à la fois. En créer une autre demande d'abord d'**annuler** la précédente
  (confirmation explicite : « l'AD CS a peut-être déjà signé l'ancienne ; son certificat ne pourra plus être installé »).
- **Expiration** : 30 jours après la création (signature humaine parfois lente). Au premier passage de root après ce
  délai (relevé quotidien, voir § 7), la clé est effacée et l'état passe à `demande_expiree`.
- **Annulation** depuis l'interface : la demande `annuler_demande_ad` fait effacer la clé par root.
- **Effacement** : clé et demande effacées aussi après une installation réussie, mais **seulement après le dernier
  contrôle de santé** (certificat présenté et `/healthz` en 200) **et l'effacement de la sauvegarde `precedent/`** : un
  arrêt brutal entre deux étapes laisse au pire deux copies de la clé, toutes deux lisibles par root seul (dans
  `demande-ad/` et `/etc/caddy/certs/key.pem`), ce qui est acceptable ; la reprise au démarrage (ADR-008) termine
  l'effacement. Clé et demande gardées après un refus (on peut redéposer le bon fichier) ou un retour arrière.
- **Expiration appliquée par root**, au démarrage de la machine et à chaque relevé quotidien (§ 7), jamais seulement
  par l'application.
- La demande (CSR) elle-même n'est pas secrète : root la publie dans `/var/lib/vaeom-certs/demande-ad.csr`
  (`root:vaeom` 0640) avec son résumé dans `etat.json`.

### 4. Formats acceptés au retour de l'AD CS, et qui les convertit

Ce que l'AD CS rend, selon le choix fait dans `/certsrv` ou `certreq` :

| Fichier reçu | Reconnu par | Accepté |
|---|---|---|
| `certnew.cer` « Codé en Base 64 » (PEM `-----BEGIN CERTIFICATE-----`) | En-tête PEM | Oui |
| `certnew.cer` « Codé DER » (binaire, commence par `0x30 0x82`) | Structure DER `Certificate` | Oui, converti en PEM |
| `certnew.p7b` « chaîne de certificats » (DER, ou PEM `-----BEGIN PKCS7-----`) | OID `signedData` 1.2.840.113549.1.7.2 | Oui, certificats extraits ; **recommandé** (contient l'autorité) |
| Demande `.csr` / `.req` (`-----BEGIN CERTIFICATE REQUEST-----` / `NEW CERTIFICATE REQUEST`) | En-tête | Non : « Ceci est votre demande, pas le certificat » |
| Clé privée (`PRIVATE KEY`) | En-tête | Non, et **non transmise au serveur** : « Ceci est une clé privée : ne l'envoyez jamais » |
| `.pfx` / `.p12` | Structure PKCS#12 : `SEQUENCE { INTEGER 3, SEQUENCE { OID data 1.2.840.113549.1.7.1 …` | Non : « Fichier PFX : il contient une clé privée. Ne l'envoyez pas ; déposez le fichier .p7b ou .cer rendu par l'AD CS » |

| | Qui convertit DER et PKCS#7 en PEM | Avis |
|---|---|---|
| V1 | **Root** (`openssl pkcs7 -print_certs`, ou lecteur DER en Node dans le composant) | Plus d'analyse de données hostiles **dans root** : surface d'attaque du composant privilégié agrandie |
| V2 | **L'application** (sans privilège) : lecteur DER minimal en Node, limité à `SignedData` dégénéré (certificats seuls, profondeur ≤ 8, longueurs bornées, 10 certificats) ; root ne reçoit que des blocs PEM `CERTIFICATE` et revalide tout comme dans l'ADR-008 | Un défaut du lecteur ne touche que l'application ; root garde son analyseur actuel (PEM strict + `X509Certificate`) |

Recommandation : **V2** (même principe que le PFX de l'ADR-008 : « converti par l'application, jamais par root »).
Le cahier initial évoquait une conversion par root : **à trancher** (question ouverte 2).

Limites : 64 Kio par fichier, 10 certificats, un seul fichier par dépôt (plus un éventuel certificat d'autorité, § 6).
Reconnaissance **au contenu**, jamais au nom ni à l'extension (un `.cer` peut être PEM ou DER). Texte hors blocs ignoré et
signalé (ADR-008). Toute autre structure : refus « fichier non reconnu ».

Notes d'implémentation (revue de sécurité) :
- Recherche d'une clé privée (`PRIVATE KEY`, y compris `ENCRYPTED PRIVATE KEY`) sur **tout** le fichier (64 Kio au
  plus), pas seulement son début : un bloc de clé placé après des certificats doit être détecté.
- Le **serveur** refuse lui aussi tout bloc `PRIVATE KEY` et toute structure PKCS#12 sur les routes du parcours AD (le
  navigateur n'est qu'une aide) ; un tel fichier n'est **jamais** écrit sur disque ni journalisé (le journal note
  seulement « clé privée refusée », sans contenu ni empreinte).
- Lecteur DER de l'application : refus des longueurs indéfinies (`0x80`, interdites en DER), des longueurs qui dépassent
  le tampon ou l'élément parent, d'une profondeur supérieure à 8, de plus de 10 certificats, et de tout octet restant
  après la structure ; aucune récursion non bornée.

### 5. Appariement avec la demande en attente
- Le dépôt AD ne contient **aucune clé** : la demande `installer_ad` ne porte que l'empreinte de la feuille ; root prend la
  clé dans `demande-ad/`.
- Root vérifie que la clé publique de la feuille (SPKI) est **exactement** celle de la clé en attente. Sinon, refus avec
  un message qui aide : « ce certificat correspond au certificat actuellement en service » (SPKI de la clé en place),
  « à une autre demande » (inconnue), ou « aucune demande en attente ».
- L'application fait le même contrôle en aperçu (elle connaît l'empreinte SPKI publiée), pour répondre tout de suite
  « c'est bien le certificat attendu ». Root refait tout.
- Les autres contrôles de l'ADR-008 s'appliquent tels quels (noms, dates, algorithmes, usage `serverAuth`, non-CA),
  plus un message dédié au **modèle « Utilisateur »** : EKU sans `serverAuth` ou SAN contenant une adresse e-mail ou un
  UPN : « Certificat émis avec le mauvais modèle : redemandez avec le modèle Serveur Web, et faites révoquer celui-ci ».

### 6. Chaîne et autorité de l'entreprise
- Caddy doit présenter la feuille **et** les intermédiaires ; la racine est facultative (les postes du domaine l'ont
  par GPO).

| | Option | Avis |
|---|---|---|
| A1 | Exiger le `.p7b` (chaîne complète) à chaque fois | Simple, mais erreur fréquente (« Télécharger le certificat » au lieu de « la chaîne ») |
| A2 | **Autorité de l'entreprise enregistrée une fois** : l'administrateur dépose la racine (et les intermédiaires) de l'AD une fois ; ensuite un certificat seul suffit, la chaîne est complétée par root | **Proposée**, en plus de l'acceptation du `.p7b` |
| A3 | Compléter la chaîne en téléchargeant l'AIA indiqué dans le certificat | **Écartée** : root sortirait sur le réseau (`IPAddressAllow=localhost`) vers une adresse choisie par le certificat |

Recommandation : **A2, sous conditions** (revue de sécurité) :
- **Action explicite de l'administrateur**, séparée de l'installation d'un certificat, avec sa **propre confirmation**
  (l'empreinte SHA-256 de l'autorité est affichée en entier avant validation, à comparer hors bande avec celle que donne
  l'administrateur de l'AD) et une **ligne d'audit** (`certificat.autorite_ajoutee`, empreinte, sujet, auteur).
- Root revérifie à chaque ajout et à chaque lecture : `basicConstraints CA:TRUE`, `keyUsage` contenant `keyCertSign`,
  algorithmes de l'ADR-008, 5 autorités au plus ; root **journalise** (journald) chaque autorité ajoutée avec son
  empreinte.
- Root **reconstruit la chaîne depuis le DER** (feuille, puis chaque autorité trouvée par lien de signature vérifié),
  jamais à partir du texte déposé.
- **Jamais** dans le magasin de confiance du système (ci-dessous).
- Autorités enregistrées : certificats publics seulement, stockées par root dans `/var/lib/vaeom-certs/autorites.pem`
  (`root:vaeom` 0640) ; retrait journalisé (`certificat.autorite_retiree`).
- Le `.p7b` d'un dépôt peut aussi alimenter ce magasin, mais **jamais automatiquement** : l'écran propose « enregistrer
  cette autorité pour les prochaines fois », qui déclenche l'action explicite ci-dessus (confirmation et audit compris).
- L'interface affiche en permanence l'**empreinte** de chaque autorité enregistrée (panneau de suivi), pour une
  comparaison hors bande.
- **Root n'ajoute jamais l'autorité au magasin de confiance d'Ubuntu** (`/usr/local/share/ca-certificates`) : le serveur
  n'en a pas besoin pour présenter son certificat, et ce serait un droit de plus (faire confiance à tout ce que l'AD
  signe, pour toutes les connexions sortantes du serveur).
- L'interface propose le **téléchargement de la racine** (`autorite-entreprise.crt`) pour les appareils hors domaine,
  avec son empreinte à comparer.
- Chaîne incomplète (émetteur de la feuille ni dans le fichier, ni dans le magasin) : **refus** dans le parcours AD, avec
  « Téléchargez la chaîne de certificats (.p7b) en Base 64, ou enregistrez l'autorité de l'entreprise ».

### 7. Surveillance (monitoring) et alertes
- `etat.json` (écrit par root) s'enrichit : `actuel` (inchangé), `demandeAd` (`creee`, `expire`, `cn`, `san`, `algo`,
  `empreinteSpki`, `etat`), `autorites` (résumés), `composantVersion` (fonctions offertes par le composant installé).
- **Relevé quotidien** : `vaeom-certs.timer` (1 fois par jour, `RandomizedDelaySec`) lance le relevé sans demande
  (comme au démarrage) : certificat en place, expiration de la demande en attente.
- **Alertes calculées par le serveur** (pas par le navigateur) sur le certificat en service, en mode `fichiers` :
  30, 14 et 7 jours restants, puis expiré. Affichées dans *Administration → Certificat* et en bandeau du **tableau de
  bord des administrateurs** (jamais des autres), avec le lien « Renouveler » qui ouvre l'assistant. Une ligne au journal
  par seuil franchi (`certificat.alerte_30j` …), une seule fois par certificat.
- **Répartition des écritures** : root n'écrit que `etat.json` (relevé, état de la demande, y compris
  `demande_expiree`) ; c'est **l'application** qui écrit le journal d'audit, en recopiant une seule fois chaque
  événement constaté dans `etat.json` (même mécanisme que `certificat_audite` dans l'ADR-008). Ainsi
  `certificat.demande_expiree` est écrit par l'application, au nom du système, quand elle voit l'état posé par root.
- **Mémoire « une fois par seuil »** : réglage de l'application (table `settings`, clé `certificat_alertes`), valeur
  `{empreinte de la feuille, seuils déjà journalisés}` ; un nouveau certificat (autre empreinte) remet la liste à zéro.
  Rien n'est stocké côté root pour les alertes.
- Modes `internal` et Let's Encrypt : **aucun compte à rebours**. L'interface affiche « Renouvelé automatiquement par
  Caddy », le dernier renouvellement relevé, l'émetteur, et pour `internal` la validité de l'**autorité locale de Caddy**
  (racine, 10 ans) au lieu de celle de la feuille de 12 h. Alerte seulement si le certificat présenté est **expiré** (le
  renouvellement automatique a échoué).
- **Correctif d'affichage** (indépendant, livrable seul) : en mode `internal`, ligne « Sujet » masquée quand elle est
  vide (ou « (vide : le nom est dans les noms couverts) »), durée affichée en heures sous 2 jours, aucune couleur
  d'alerte, mention « Renouvelé automatiquement ». La couleur rouge est réservée au mode `fichiers` sous 30 jours, et
  toujours accompagnée d'une icône et d'un mot (« Expire bientôt »).
- Liste des **fichiers** avec badge de type (icône + texte, jamais la couleur seule) : demande (CSR), certificat en
  service, chaîne, autorité de l'entreprise, clé privée (présente sur le serveur, **jamais téléchargeable**), chacun avec
  sa barre de validité.

### 8. Parcours de l'interface (assistant en 4 étapes)
1. **Créer la demande** : l'interface montre ce que le serveur va mettre dans la demande (nom, noms couverts, type de
   clé) ; noms modifiables et contrôlés (décision du 2026-11-30), type de clé dans une liste fermée. « Créer la demande » dépose
   `{"type":"creer_demande_ad","id","at","algo","cn","san"}` ; root génère clé et demande.
2. **Transmettre à l'AD CS** : bouton « Télécharger la demande » (`demande-<nom>.csr`, texte qui commence par
   `-----BEGIN CERTIFICATE REQUEST-----`), bouton « Copier le texte ». Deux chemins expliqués pas à pas : page web
   `/certsrv` (« Demander un certificat » → « demande de certificat avancée » → coller → modèle **Serveur Web** →
   « Codé en Base 64 » → « Télécharger la chaîne de certificats ») ; ou `certreq -submit -attrib
   "CertificateTemplate:WebServer" demande-<nom>.csr certificat.cer` ; ou transmission à l'administrateur de l'AD (texte de
   message prêt à copier : quoi signer, quel modèle, quel format rendre). Rappel : **ne jamais envoyer de clé**.
3. **Déposer le certificat reçu** : zone de dépôt qui reconnaît le fichier et le dit en clair (tableau § 4).
4. **Vérifier et installer** : aperçu (vérifications listées une à une), confirmations de l'ADR-008 (changement
   d'émetteur, passage de `internal` à `fichiers`), installation, résultat, retour arrière automatique.

### 9. Nouvelles demandes au composant root
`demande.json` garde le principe de l'ADR-008 (champs exacts, aucun chemin, aucun nom de domaine, aucune commande), avec un
discriminant `type` :

| `type` | Champs en plus de `id`, `at` | Effet |
|---|---|---|
| `installer` (absent = ce type, compatibilité) | `empreinte`, `confirmeEmetteur`, `confirmeBascule` + fichiers `fullchain.pem`, `key.pem` | ADR-008 inchangé |
| `creer_demande_ad` | `algo` ∈ {`rsa3072`, `rsa2048`, `p256`}, `cn`, `san` (liste de 20 noms au plus, revalidée) | Refus si une demande existe déjà |
| `interne` | `confirmeBascule` (= `true`) | Passage au mode local, sauvegarde et retour arrière de l'ADR-008 |
| `annuler_demande_ad` | `empreinteSpki` de la demande visée | Efface clé et demande |
| `installer_ad` | `empreinte`, `confirmeEmetteur`, `confirmeBascule` + fichier `fullchain.pem` (aucune clé) | Appariement § 5, puis installation et retour arrière ADR-008 |
| `autorite` | `action` ∈ {`ajouter`, `retirer`}, `empreinte`, `confirmeAutorite` + fichier `autorite.pem` pour l'ajout | Magasin § 6 |

Une `key.pem` présente dans la zone d'attente avec `installer_ad` : **refus** (la clé ne doit jamais venir de
l'application dans ce parcours).

Avec `installer_ad`, **`confirmeEmetteur` est exigé dès que l'émetteur de la feuille diffère de celui du certificat en
service** (même règle que l'ADR-008, revérifiée par root) : un certificat signé par une autorité nouvellement
enregistrée ne passe pas sans que l'administrateur l'ait vu et confirmé.

`vaeom-certs.path` : envisager `StartLimitIntervalSec` / `StartLimitBurst` (par exemple 5 démarrages en 10 minutes)
pour qu'une application compromise qui déposerait des demandes en boucle ne fasse pas tourner root sans fin ; à
vérifier sur un vrai serveur avec l'unité `.path`.

### 10. Routes de l'application
Toutes `config.role: "admin"` (pas sous-administrateur), CSRF et Origin, entrées Zod `.strict()`, limitées, couvertes
par `access.test.ts` et `certs-ad.test.ts` (telles qu'implémentées, `apps/server/src/certs.ts`) :
- `POST /api/admin/certificat/demande-ad/verifier` (noms normalisés, erreur, avertissements ; rien n'est écrit) ;
- `POST /api/admin/certificat/demande-ad` (créer : `cn`, `san`, `algo`) ;
- `DELETE /api/admin/certificat/demande-ad` (annuler : `{"confirmeAnnulation": true}` exigé) ;
- `GET /api/admin/certificat/demande-ad.csr` (téléchargement, `Content-Disposition: attachment`, `text/plain`) ;
- `POST /api/admin/certificat/ad/analyse` (aperçu, fichier en base64, 64 Kio ; rien n'est écrit) ;
- `POST /api/admin/certificat/ad` (dépôt, `{"confirmeInstallation": true}` exigé) ;
- `POST /api/admin/certificat/interne` (passage au mode local, `{"confirmeBascule": true}` exigé) ;
- `POST /api/admin/certificat/autorites` (ajout : fichier, empreinte, `{"confirmeAutorite": true}`) ;
- `DELETE /api/admin/certificat/autorites/:empreinte` (retrait, empreinte en 64 caractères hexadécimaux sans « : »,
  `{"confirmeAutorite": true}`) ;
- `GET /api/admin/certificat/autorites/:empreinte/fichier` (téléchargement `autorite-entreprise.crt`).

Limites de débit : création et annulation de demande **5 par heure** chacune (chaque création fait générer une clé par
root), mode local 5 par heure, dépôt 10 par heure comme l'ADR-008, autorités 10 par heure, aperçus 30 par 10 minutes,
vérification des noms 120 par 10 minutes.

### 11. Journal d'audit
Écrit par l'application au moment de la demande (au nom de l'administrateur) :
`certificat.demande_ad` (CN, SAN, type de clé, avertissements), `certificat.demande_telechargee`,
`certificat.demande_annulation`, `certificat.ad_depose` (empreinte, sujet, émetteur, dates, empreinte de la clé de la
demande), `certificat.mode_local_demande`, `certificat.autorite_demande` (ajout ou retrait, empreinte, sujet),
`certificat.cle_refusee` (le fait seulement, jamais le contenu).

Résultats du composant root, recopiés une seule fois par l'application depuis `etat.json` (au nom de l'administrateur
qui a déposé la demande) : `certificat.demande_creee` (CN, SAN, type de clé, empreinte SPKI), `certificat.demande_annulee`,
`certificat.installe`, `certificat.refuse`, `certificat.retour_arriere`, `certificat.echec_critique`,
`certificat.autorite_ajoutee`, `certificat.autorite_retiree` ; et, au nom du système, `certificat.demande_expiree`.
Prévus avec la surveillance (lot 3) : `certificat.alerte_30j` / `_14j` / `_7j` / `_expire`.
Jamais la clé ; jamais le contenu complet d'un fichier déposé.

### 12. Déploiement
- Le composant root, ses unités (`.path`, `.service`, nouveau `.timer`) et `vaeom.service` (`InaccessiblePaths`)
  changent : **`deploy/DEPLOY_VERSION` passe à 3**, entrée CHANGELOG et page *Mises à jour* « `sudo bash install.sh`
  requis ».
- Tant que `install.sh` n'est pas relancé, l'ancien composant **refuse** une demande à `type` inconnu (champs exacts) et
  vide la zone d'attente : sans danger. L'application lit `composantVersion` et affiche l'assistant **désactivé** avec
  « Relancez `sudo bash install.sh` pour activer la demande à l'AD » ; le dépôt ADR-008 reste disponible.
- **`composantVersion` absent de `etat.json`** : l'application le tient pour la version 2 (celle de l'ADR-008) et
  désactive l'assistant. Elle ne **revient jamais** d'elle-même au flux ADR-008 en envoyant une clé à la place d'une
  demande AD : le parcours AD n'a pas de clé côté application, et n'en aura jamais.
- **Composant root rétrogradé avec une demande en attente** (réinstallation d'une version plus ancienne) : l'ancien
  composant ignore `demande-ad/`, la clé y reste. Nettoyage manuel documenté dans le dépannage d'INSTALLATION :
  `sudo rm -rf /var/lib/vaeom-certs/demande-ad/* /var/lib/vaeom-certs/demande-ad.csr`, puis relancer `install.sh` de la
  version voulue.
- Documentation : § 6 ter d'INSTALLATION devient « depuis l'interface » (le parcours manuel reste en secours), tutoriel
  d'administration, wiki embarqué.

## Menaces (OWASP Top 10 2025)
- **A01 Contrôle d'accès** : administrateur seul ; le sous-administrateur ne voit ni la demande ni le magasin d'autorités.
  Téléchargement de la CSR et de la racine : administrateur seul (non secrets, mais inutiles à d'autres).
- **A04 Conception** : le gain de K3 est la **confidentialité de la clé** : elle ne passe jamais par l'application
  (gain net sur l'ADR-008, où elle transite), donc une application compromise ne peut pas la voler. Ce n'est **pas** une
  garantie qu'une application compromise « ne peut que créer ou annuler une demande ». Elle peut aussi :
  - lire la clé publique de la demande (publique par nature), fabriquer **sa propre autorité**, signer un certificat pour
    cette clé, enregistrer son autorité par `type: "autorite"` puis envoyer `installer_ad` : le serveur présenterait un
    certificat que les postes ne reconnaissent pas (**déni de service**, avertissement dans les navigateurs ; pas
    d'interception, puisque la clé reste celle de root) ;
  - utiliser le flux `installer` de l'ADR-008, qui reste ouvert, avec une clé et un certificat à elle (risque déjà décrit
    dans l'ADR-008).
  Atténuations : root journalise chaque autorité ajoutée avec son empreinte ; l'interface affiche l'empreinte de
  l'autorité de l'entreprise pour une comparaison hors bande ; `confirmeEmetteur` exigé quand l'émetteur de la feuille
  diffère de celui en service ; ajout d'autorité = action explicite, confirmée et auditée (§ 6) ; retour arrière et
  journal permettent de constater et corriger. Le reste : contenu de la demande fixé par root depuis `caddy.env`, une
  seule demande, expirée en 30 jours, appariement SPKI obligatoire, signature par l'AD CS toujours humaine.
- **A05 Injection** : noms de la CSR venus du client (décision du 2026-11-30) mais validés par le serveur puis par root
  (syntaxe stricte, liste fermée) et seulement encodés en DER ; aucun argument de commande issu de la requête ; fichiers reconnus
  au contenu, lecteur DER borné (profondeur, longueurs, nombre), dans l'application sans privilège. Root n'analyse ni
  PKCS#7 ni DER arbitraire : il analyse des **certificats X.509 un par un** avec `node:crypto` (`X509Certificate`, donc
  OpenSSL en interne), extraits de blocs PEM `CERTIFICATE`, comme dans l'ADR-008.
- **A08 Intégrité** : root revalide tout (ADR-008) ; magasin d'autorités revalidé à chaque lecture ; fichiers installés
  reconstruits depuis le DER.
- **A09 Journalisation** : événements § 11, journald pour root ; alertes d'expiration journalisées une fois par seuil.
- **Risque résiduel** :
  - déni de service par un certificat d'une autorité non reconnue (ci-dessus, A04), visible, journalisé, réversible ;
  - une application compromise disposant d'identifiants AD pourrait faire signer la demande par la vraie AD CS : elle
    n'en a pas, et le serveur ne contacte jamais l'AD CS ; même alors, la clé resterait chez root (pas d'interception) ;
  - une fausse « autorité » enregistrée n'entre dans aucun magasin de confiance : elle ne sert qu'à compléter une chaîne,
    qui doit encore se vérifier par signature, et son empreinte est affichée et journalisée.

## Ce que root ne fait JAMAIS (en plus de l'ADR-008)
- Lire une clé privée venue de l'application dans le parcours AD, ou laisser lire la clé en attente par un autre compte.
- Prendre un nom qui n'a pas passé sa propre validation (syntaxe stricte, adresse officielle dans le SAN), un sujet
  autre que `CN`, une extension ou un type de clé hors liste fermée dans la demande de l'application.
- Contacter l'AD CS, une adresse AIA ou CRL, ou tout autre hôte (`IPAddressAllow=localhost` reste).
- Signer quoi que ce soit lui-même, ou ajouter une autorité au magasin de confiance du système.
- Garder plus d'une clé en attente, réutiliser une clé annulée ou expirée, ou une clé en service pour une nouvelle demande.
- Analyser du PKCS#7 ou du DER arbitraire (si V2 est retenue) : il ne lit que des blocs PEM `CERTIFICATE`, et analyse
  chaque certificat X.509 un par un avec `node:crypto` (OpenSSL en interne), comme dans l'ADR-008.
- Effacer la clé en attente avant le dernier contrôle de santé, ou créer lui-même le dossier `demande-ad/`.

## Conséquences
- **[+]** Parcours complet sans SSH ni openssl côté administrateur ; la clé ne quitte jamais le serveur ni root.
- **[+]** Les confusions de fichiers sont détectées et expliquées avant tout envoi au serveur.
- **[+]** Surveillance et alertes avant expiration, sans fausse alarme pour les modes renouvelés seuls.
- **[-]** Composant root plus gros (création de clé, encodeur DER, appariement, magasin d'autorités, minuterie) : plus de
  code privilégié à auditer et à tester sur un vrai serveur.
- **[-]** `install.sh` à relancer (DEPLOY_VERSION 3).
- **[-]** L'AD CS reste hors d'atteinte : la soumission et le téléchargement sont des gestes humains (voulu).

## Alternatives écartées
- Soumission automatique à l'AD CS par le serveur (HTTP `/certsrv` en NTLM, RPC `ICertRequest`, protocole CEP/CES) :
  identifiants AD à stocker, flux réseau sortants vers les contrôleurs, compte de service à droits d'inscription ; hors
  du modèle « serveur sans privilège ». À reconsidérer seulement avec CEP/CES et un compte dédié, dans un ADR séparé.
- Clé générée par l'application (K1), sur le poste (K2), ou dans `/etc/caddy/certs` (K4) : § 1.
- Complétion de chaîne par AIA (A3) : § 6.

## Questions ouvertes (à trancher par l'humain)
Chaque question porte la **recommandation sécurité** de la revue indépendante ; la décision reste celle de l'humain.

1. Fabrication de la CSR : encodeur DER en Node (C1) ou `openssl req` par root (C2) ?
   *Recommandation sécurité : C1* (aucun programme externe, encodage vérifié en CI par `openssl req -verify`).
2. Conversion DER / PKCS#7 : par l'application (V2) ou par root (V1, demandé au départ) ?
   *Recommandation sécurité : V2* (l'analyse de données hostiles reste hors de root).
3. Type de clé par défaut RSA 3072 ; proposer ECDSA P-256 (modèle v2+ à vérifier sur votre AD CS) ou le cacher ?
   *Recommandation sécurité : RSA 3072 par défaut ; ECDSA P-256 caché ou en option avancée seulement.*
4. Durée de vie d'une demande en attente : 30 jours ?
   *Recommandation sécurité : 30 jours, appliqués par root au démarrage et à chaque relevé quotidien.*
5. Magasin « autorité de l'entreprise » (A2) : oui, ou exiger le `.p7b` à chaque fois (A1) ?
   *Recommandation sécurité : A2 avec les conditions du § 6* (action explicite, confirmation propre, audit, contrôles
   `CA:TRUE` et `keyCertSign`, 5 au plus, chaîne reconstruite depuis le DER, jamais dans le magasin du système).
6. Installation directe sans aperçu intermédiaire quand tout est vert, ou toujours un clic « Installer » ?
   *Recommandation sécurité : toujours un clic explicite « Installer ».*
7. Adresse officielle en IP seule (`CN=192.0.2.20`) : accepter (SAN `IP:`), ou exiger un nom pour le parcours AD ?
   *Recommandation sécurité : exiger un nom pour le parcours AD ; une IP seulement comme alias supplémentaire dans le SAN.*
8. Notifications aux administrateurs pour les alertes 30/14/7 jours (cloche) en plus du bandeau et du journal ?
   *Recommandation sécurité : oui si souhaité, aux administrateurs seulement.*

## Vérifié sur un vrai serveur et une vraie AD CS (recette du 2026-12-01, v0.20.1)
- Demande RSA 3072 acceptée par le modèle « Serveur Web » ; noms couverts (DNS et IP) conservés.
- Certificat seul rendu par `/certsrv` en DER (`.cer`) accepté, chaîne complétée par l'autorité enregistrée.
- `vaeom-certs.timer` actif après `install.sh` ; installation par le composant root et rechargement de Caddy réussis.
- **Écart corrigé** : `caddy validate` restait bloqué 30 s sur le répondeur OCSP annoncé par le certificat (composant sans réseau). `ocsp_stapling off` dans le Caddyfile (v0.20.1) ; voir le [registre des incidents](../exploitation/INCIDENTS.md).

## Encore à vérifier sur un vrai serveur et une vraie AD CS (non testable en CI)
- Acceptation de la CSR par le modèle « Serveur Web » (RSA 3072, puis P-256 sur un modèle v2+) ; extensions conservées.
- Formats rendus par `/certsrv` (Base 64 et DER, certificat seul et `.p7b`) et par `certreq -retrieve`.
- `vaeom-certs.timer` sous le durcissement de l'ADR-008 ; `InaccessiblePaths` effectif pour `vaeom` (dossier créé par
  `install.sh` avant le démarrage du service) ; `StartLimitBurst` avec l'unité `.path`.
