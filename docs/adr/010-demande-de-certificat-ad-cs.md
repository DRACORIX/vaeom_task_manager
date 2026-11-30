# ADR-010 : demande de certificat à l'autorité de l'AD (AD CS) depuis l'administration

## Statut
**Proposée (à valider)** le 2026-11-30. Rien n'est implémenté. Maquette interactive (développement uniquement) :
`/propositions/certificats-ad-cs` (`apps/web/src/propositions/certificats-ad-cs.tsx`).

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

**Contenu de la demande** (construit **par root** depuis `/etc/vaeom/caddy.env`, jamais depuis la requête) :
- Sujet : `CN=<VAEOM_DOMAIN>` seulement (pas d'`O`, `OU`, `C` : le modèle « Serveur Web » de l'AD CS prend le sujet de
  la demande ; un champ libre serait une entrée de plus).
- SAN : `DNS:<VAEOM_DOMAIN>` puis chaque `VAEOM_ALIASES` (`DNS:` pour un nom, `IP:` pour une adresse IPv4 ou IPv6),
  dans cet ordre, sans doublon, 20 noms au plus, chaque nom revalidé (syntaxe de nom d'hôte stricte, pas de `*`).
- Extensions demandées : `keyUsage` critique (`digitalSignature, keyEncipherment` pour RSA ; `digitalSignature` pour
  ECDSA), `extendedKeyUsage = serverAuth`, `basicConstraints CA:FALSE`. L'AD CS peut les remplacer par celles du modèle :
  c'est le certificat rendu qui est vérifié (ADR-008, point 9), pas la demande.
- Signature SHA-256.
- **Type de clé** : la requête ne peut choisir que dans une liste fermée, revalidée par root.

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
- **Effacement** : clé et demande effacées aussi après une installation réussie (la clé est alors dans
  `/etc/caddy/certs/key.pem`) ; gardées après un refus (on peut redéposer le bon fichier) ou un retour arrière.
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
| `.pfx` / `.p12` | Structure PKCS#12 | Non dans ce parcours (la clé est déjà sur le serveur) |

| | Qui convertit DER et PKCS#7 en PEM | Avis |
|---|---|---|
| V1 | **Root** (`openssl pkcs7 -print_certs`, ou lecteur DER en Node dans le composant) | Plus d'analyse de données hostiles **dans root** : surface d'attaque du composant privilégié agrandie |
| V2 | **L'application** (sans privilège) : lecteur DER minimal en Node, limité à `SignedData` dégénéré (certificats seuls, profondeur ≤ 8, longueurs bornées, 10 certificats) ; root ne reçoit que des blocs PEM `CERTIFICATE` et revalide tout comme dans l'ADR-008 | Un défaut du lecteur ne touche que l'application ; root garde son analyseur actuel (PEM strict + `X509Certificate`) |

Recommandation : **V2** (même principe que le PFX de l'ADR-008 : « converti par l'application, jamais par root »).
Le cahier initial évoquait une conversion par root : **à trancher** (question ouverte 2).

Limites : 64 Kio par fichier, 10 certificats, un seul fichier par dépôt (plus un éventuel certificat d'autorité, § 6).
Reconnaissance **au contenu**, jamais au nom ni à l'extension (un `.cer` peut être PEM ou DER). Texte hors blocs ignoré et
signalé (ADR-008). Toute autre structure : refus « fichier non reconnu ».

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

- Autorités enregistrées : certificats publics seulement, `CA:TRUE`, 5 au plus, stockés par root dans
  `/var/lib/vaeom-certs/autorites.pem` (`root:vaeom` 0640) après revalidation ; ajout et retrait journalisés.
- Le `.p7b` d'un dépôt peut aussi alimenter ce magasin (proposition à l'écran : « enregistrer cette autorité pour les
  prochaines fois »).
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
1. **Créer la demande** : l'interface montre, en lecture seule, ce que le serveur va mettre dans la demande (nom,
   noms couverts, type de clé) ; un seul choix (type de clé, liste fermée). « Créer la demande » dépose
   `{"type":"creer_demande_ad","id","at","algo"}` ; root génère clé et demande.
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
| `creer_demande_ad` | `algo` ∈ {`rsa3072`, `rsa2048`, `p256`} | Refus si une demande existe déjà |
| `annuler_demande_ad` | `empreinteSpki` de la demande visée | Efface clé et demande |
| `installer_ad` | `empreinte`, `confirmeEmetteur`, `confirmeBascule` + fichier `fullchain.pem` (aucune clé) | Appariement § 5, puis installation et retour arrière ADR-008 |
| `autorite` | `action` ∈ {`ajouter`, `retirer`}, `empreinte` + fichier `autorite.pem` pour l'ajout | Magasin § 6 |

Une `key.pem` présente dans la zone d'attente avec `installer_ad` : **refus** (la clé ne doit jamais venir de
l'application dans ce parcours).

### 10. Routes de l'application
Toutes `config.role: "admin"` (pas sous-administrateur), CSRF et Origin, entrées Zod `.strict()`, limitées, couvertes
par `access.test.ts` : `POST /api/admin/certificat/demande-ad` (créer), `DELETE …/demande-ad` (annuler),
`GET …/demande-ad.csr` (téléchargement, `Content-Disposition: attachment`, `text/plain`), `POST …/ad/analyse` (aperçu,
fichier en base64, 64 Kio), `POST …/ad` (dépôt), `POST|DELETE …/autorites`, `GET …/autorites/:empreinte.crt`.

### 11. Journal d'audit
`certificat.demande_creee` (CN, SAN, algo, empreinte SPKI), `certificat.demande_telechargee`,
`certificat.demande_annulee`, `certificat.demande_expiree` (par le système), `certificat.ad_depose` (empreinte, sujet,
émetteur, dates), puis les résultats de root comme dans l'ADR-008 (`installe`, `refuse`, `retour_arriere`,
`echec_critique`), `certificat.autorite_ajoutee` / `_retiree`, `certificat.alerte_30j` / `_14j` / `_7j` / `_expire`.
Jamais la clé ; jamais le contenu complet d'un fichier déposé.

### 12. Déploiement
- Le composant root, ses unités (`.path`, `.service`, nouveau `.timer`) et `vaeom.service` (`InaccessiblePaths`)
  changent : **`deploy/DEPLOY_VERSION` passe à 3**, entrée CHANGELOG et page *Mises à jour* « `sudo bash install.sh`
  requis ».
- Tant que `install.sh` n'est pas relancé, l'ancien composant **refuse** une demande à `type` inconnu (champs exacts) et
  vide la zone d'attente : sans danger. L'application lit `composantVersion` et affiche l'assistant **désactivé** avec
  « Relancez `sudo bash install.sh` pour activer la demande à l'AD » ; le dépôt ADR-008 reste disponible.
- Documentation : § 6 ter d'INSTALLATION devient « depuis l'interface » (le parcours manuel reste en secours), tutoriel
  d'administration, wiki embarqué.

## Menaces (OWASP Top 10 2025)
- **A01 Contrôle d'accès** : administrateur seul ; le sous-administrateur ne voit ni la demande ni le magasin d'autorités.
  Téléchargement de la CSR et de la racine : administrateur seul (non secrets, mais inutiles à d'autres).
- **A04 Conception** : la clé ne passe jamais par l'application (gain net sur l'ADR-008, où elle transite) ; contenu de la
  demande fixé par root depuis `caddy.env` ; une seule demande, expirée en 30 jours ; appariement SPKI obligatoire ;
  une application compromise peut au pire **créer** ou **annuler** une demande (déni de service mineur, journalisé),
  pas obtenir un certificat : la signature reste un geste humain à l'AD CS.
- **A05 Injection** : aucun texte du client dans la CSR, aucun argument de commande issu de la requête ; fichiers reconnus
  au contenu, lecteur DER borné (profondeur, longueurs, nombre), dans l'application sans privilège ; root ne lit que des
  blocs PEM `CERTIFICATE`.
- **A08 Intégrité** : root revalide tout (ADR-008) ; magasin d'autorités revalidé à chaque lecture ; fichiers installés
  reconstruits depuis le DER.
- **A09 Journalisation** : événements § 11, journald pour root ; alertes d'expiration journalisées une fois par seuil.
- **Risque résiduel** : une application compromise pourrait faire créer une demande et la soumettre elle-même à l'AD CS si
  elle disposait d'identifiants AD (elle n'en a pas, et le serveur ne contacte jamais l'AD CS) ; elle pourrait aussi
  enregistrer une fausse « autorité » : sans effet sur la confiance (root ne l'ajoute à aucun magasin), elle ne sert qu'à
  compléter une chaîne qui doit encore se vérifier par signature.

## Ce que root ne fait JAMAIS (en plus de l'ADR-008)
- Lire une clé privée venue de l'application dans le parcours AD, ou laisser lire la clé en attente par un autre compte.
- Prendre un nom, un sujet, une extension ou un type de clé hors liste fermée dans la demande de l'application.
- Contacter l'AD CS, une adresse AIA ou CRL, ou tout autre hôte (`IPAddressAllow=localhost` reste).
- Signer quoi que ce soit lui-même, ou ajouter une autorité au magasin de confiance du système.
- Garder plus d'une clé en attente, réutiliser une clé annulée ou expirée, ou une clé en service pour une nouvelle demande.
- Analyser du DER ou du PKCS#7 (si V2 est retenue) : seulement des blocs PEM `CERTIFICATE`.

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
1. Fabrication de la CSR : encodeur DER en Node (C1, recommandé) ou `openssl req` par root (C2) ?
2. Conversion DER / PKCS#7 : par l'application (V2, recommandé) ou par root (V1, demandé au départ) ?
3. Type de clé par défaut RSA 3072 ; proposer ECDSA P-256 (modèle v2+ à vérifier sur votre AD CS) ou le cacher ?
4. Durée de vie d'une demande en attente : 30 jours ?
5. Magasin « autorité de l'entreprise » (A2) : oui, ou exiger le `.p7b` à chaque fois (A1) ?
6. Installation directe sans aperçu intermédiaire quand tout est vert, ou toujours un clic « Installer » (recommandé) ?
7. Adresse officielle en IP seule (`CN=192.0.2.20`) : accepter (SAN `IP:`), ou exiger un nom pour le parcours AD ?
8. Notifications aux administrateurs pour les alertes 30/14/7 jours (cloche) en plus du bandeau et du journal ?

## À vérifier sur un vrai serveur et une vraie AD CS (non testable en CI)
- Acceptation de la CSR par le modèle « Serveur Web » (RSA 3072, puis P-256 sur un modèle v2+) ; extensions conservées.
- Formats rendus par `/certsrv` (Base 64 et DER, certificat seul et `.p7b`) et par `certreq -retrieve`.
- `vaeom-certs.timer` sous le durcissement de l'ADR-008 ; `InaccessiblePaths` effectif pour `vaeom`.
