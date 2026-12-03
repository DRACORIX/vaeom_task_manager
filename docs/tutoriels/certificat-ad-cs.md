# Certificat de l'AD : pas à pas

Ce tutoriel explique comment obtenir un certificat HTTPS signé par l'autorité de votre AD (Active Directory Certificate Services, « AD CS »), **depuis l'interface**, sans SSH et sans openssl. Aucune connaissance des certificats n'est nécessaire.

Résultat : les postes du domaine ouvrent l'application **sans avertissement**. Les appareils hors domaine avertiront, sauf si on leur installe l'autorité de l'entreprise (étape 6).

> Exemple utilisé : l'adresse de l'application est `taches.exemple.local`, et la page de l'autorité est `https://ac.exemple.local/certsrv`. Remplacez par les vôtres.

## Avant de commencer

- Vous êtes **administrateur** de l'application (un sous-administrateur ne voit pas cette page).
- L'adresse officielle est un **nom** (`taches.exemple.local`), pas une adresse IP : sinon la demande est refusée (« L'adresse officielle est une adresse IP »). Pour passer d'une IP à un nom :
  1. Créez dans le DNS de l'AD un enregistrement A, par exemple `taches.exemple.local` → `192.0.2.20`, et vérifiez depuis un poste : `nslookup taches.exemple.local`.
  2. Relancez l'installation avec ce nom ; l'IP reste utilisable et redirige vers le nom :
     ```bash
     sudo VAEOM_DOMAIN=taches.exemple.local VAEOM_ALIASES="192.0.2.20" bash install.sh
     ```
  3. Rechargez la page *Certificat* : le nom principal et les noms couverts sont pré-remplis avec le nom et l'IP.
- L'heure du serveur est synchronisée (`chronyc sources` : une ligne `^*`), sinon le certificat signé peut être refusé comme « pas encore valide ».
- Le serveur a été mis à jour, puis **`sudo bash install.sh` a été relancé une fois** (sinon les choix sont grisés).
- Vous savez qui administre l'AD, ou vous avez accès à la page `/certsrv`.

## Les fichiers : lequel va où

C'est la source d'erreur n° 1. La page affiche un **badge** (icône + texte) sur chaque fichier :

| Badge dans la page | Nom du fichier | Ce que c'est | Que faire |
|---|---|---|---|
| **Demande (.csr)** | `demande-taches.exemple.local.csr` | Votre demande. Commence par `-----BEGIN CERTIFICATE REQUEST-----` | À **envoyer** à l'AD |
| **Chaîne (.p7b)** | `certnew.p7b` | Le certificat **et** l'autorité de l'entreprise | À **déposer** dans la page (conseillé) |
| **Certificat (.cer, .crt)** | `certnew.cer` | Le certificat seul | À **déposer** dans la page |
| **Clé privée (.key)** | `….key` | Le secret du serveur | **Jamais** envoyé. Ici, elle n'existe que sur le serveur |
| **PFX (.pfx, .p12)** | `….pfx`, `….p12` | Certificat **avec** sa clé privée | Refusé. Ce n'est pas ce que rend l'AD pour une demande |

Le type est reconnu **au contenu**, pas au nom : un `.cer` peut être en texte (Base 64) ou en binaire (DER), les deux sont acceptés.

## Étape 1 : créer la demande

1. Ouvrez **Administration → Certificat**.
2. Sous **Nouveau certificat**, cliquez **Demander à l'AD de l'entreprise**.
3. Vérifiez les **noms** :
   - *Nom principal (CN)* : l'adresse officielle, par exemple `taches.exemple.local`.
   - *Noms couverts (SAN)* : l'adresse officielle et les autres adresses de l'installation (nom court `taches`, IP `192.168.1.20`…).
   - Vous pouvez **ajouter** ou **retirer** un nom. Le serveur vérifie chaque nom. Si un nom n'est ni l'adresse officielle ni une autre adresse de l'installation, la page prévient : « ce nom ne mène peut-être pas à ce serveur ». Ce n'est pas bloquant.
   - Refusés : les noms génériques (`*.exemple.local`), les caractères spéciaux, une IP comme nom principal. Un nom accentué s'écrit en forme `xn--…` (la page donne la bonne forme).
4. **Type de clé** : laissez **RSA 3072 bits**. Choisissez RSA 2048 seulement si l'AD refuse 3072.
5. Cliquez **Créer la demande**. Après quelques secondes, l'étape 2 s'affiche.

La **clé privée** vient d'être créée **par le serveur**. Elle reste dans une zone que personne ne peut lire, pas même la page. Vous n'avez rien à garder.

## Étape 2 : transmettre la demande à l'AD

Cliquez **Télécharger la demande (.csr)**, ou **Copier le texte de la demande**. Puis, au choix :

**A. Par la page web de l'AD** (`/certsrv`)
1. Ouvrez `https://ac.exemple.local/certsrv`.
2. Cliquez **Demander un certificat**, puis **demande de certificat avancée**.
3. Collez **tout** le texte de la demande (lignes `BEGIN` et `END` comprises).
4. Modèle de certificat : **Serveur Web**. **Pas « Utilisateur »** : ce certificat serait refusé.
5. Cliquez **Envoyer**. Si la page dit « en attente », l'administrateur de l'AD doit approuver. Revenez ensuite par **Afficher le statut d'une requête de certificat en attente**.
6. Choisissez **Codé en Base 64**.
7. Cliquez **Télécharger la chaîne de certificats** : vous obtenez `certnew.p7b`.

**B. Par la commande certreq** (poste Windows du domaine)
```
certreq -submit -attrib "CertificateTemplate:WebServer" demande-taches.exemple.local.csr certificat.cer
```
Choisissez l'autorité dans la fenêtre. Le modèle est imposé par la commande.

**C. Par l'administrateur de l'AD**
La page propose un **message prêt à copier** (quoi signer, quel modèle, quel fichier renvoyer). Joignez le fichier `.csr`. **N'envoyez jamais de clé.**

La demande reste valable **30 jours**. Ensuite, le serveur l'efface ; il faudra en créer une nouvelle. Vous pouvez aussi **l'annuler** (bouton *Annuler cette demande*).

## Étape 3 : déposer le fichier reçu

1. Revenez sur **Administration → Certificat** : l'assistant s'ouvre de lui-même sur la demande en attente.
2. Cliquez **J'ai reçu le fichier : le déposer**.
3. Glissez `certnew.p7b` (ou `certnew.cer`) dans la zone, ou **Choisir le fichier…**.
4. Lisez le verdict :

| Verdict | Signification | Que faire |
|---|---|---|
| « C'est bien le certificat attendu » | Tout va bien | **Continuer : vérifier et installer** |
| « Ceci est votre demande, pas le certificat » | Vous avez déposé le `.csr` | Déposez le fichier rendu par l'AD |
| « Ceci est une clé privée : ne l'envoyez jamais » | Fichier de clé | Il n'a **pas** été envoyé. Supprimez ses copies |
| « Fichier PFX : il contient une clé privée » | Fichier `.pfx` | Il n'a **pas** été envoyé. Déposez le `.p7b` ou le `.cer` |
| « Ne correspond pas à la demande en attente » | Ancien certificat, ou autre demande | Faites signer la demande de l'étape 1 |
| « Mauvais modèle (Utilisateur) » | Modèle « Utilisateur » choisi dans `/certsrv` | Redemandez avec **Serveur Web** ; faites révoquer celui-ci |
| « Chaîne incomplète » | `.cer` seul, autorité inconnue | Déposez le `.p7b`, ou enregistrez l'autorité (étape 6) |

## Étape 4 : vérifier et installer

1. La page liste les contrôles : correspond à la demande, noms couverts, dates, chaîne complète, type de clé.
2. Si le serveur utilisait le certificat local, cochez la case **Changement de mode**. Le certificat de l'AD ne se renouvelle pas seul : il faudra recommencer avant sa date de fin.
3. Cliquez **Vérifier et installer…**. Une fenêtre résume le certificat :
   - nom principal (CN) et noms couverts (SAN) ;
   - émetteur, dates de validité, type de clé ;
   - empreinte SHA-256 ;
   - « correspond à la demande en attente » ✓ ;
   - « chaîne complète et vérifiée » ✓ ;
   - autorité de l'entreprise et son empreinte.
4. Vérifiez que c'est bien lui, puis cliquez **Installer** (ou **Annuler**).

## Étape 5 : le résultat

La colonne **Dernière demande** suit l'installation en direct :
- **Installé et contrôlé** : c'est fini. La demande et sa clé en attente sont effacées. Rechargez la page : le cadenas du navigateur montre le nouveau certificat.
- **En attente de confirmation sur le serveur** : le certificat est vérifié, mais rien n'a changé. C'est le cas d'un **changement d'émetteur** : premier certificat de l'AD sur un serveur en certificat local, autre autorité qu'avant, ou passage au certificat local. Un administrateur du serveur lance en SSH `sudo vaeom certificat-confirmer` : la commande affiche l'ancien et le nouveau certificat (émetteur, empreinte SHA-256, dates) et demande « oui ». Comparez l'empreinte avec celle de l'étape 4. Sans confirmation sous 24 heures, la demande est abandonnée ; `sudo vaeom certificat-annuler` l'abandonne tout de suite. Le renouvellement par la même autorité ne demande pas cette confirmation (même autorité prouvée par la signature : le nouveau certificat doit être signé par l'autorité de la chaîne en service, pas seulement porter le même nom). L'ancienne clé est gardée sur le serveur, lisible par root seulement (`/var/lib/vaeom-certs/sauvegardes`).
- **Refusé** : la raison est affichée. Rien n'a changé.
- **Retour arrière** : le serveur a remis l'ancien certificat, car le nouveau ne marchait pas. La demande reste en attente : corrigez et redéposez.

## Étape 6 (facultatif) : l'autorité de l'entreprise

Si l'AD ne rend parfois que le `.cer`, enregistrez **une fois** l'autorité de l'entreprise :
1. Au dépôt d'un `.p7b`, cliquez **Enregistrer … pour les prochaines fois**. Ou, dans **Autorité de l'entreprise**, déposez son fichier (`/certsrv` → « Télécharger un certificat d'autorité de certification » → Base 64).
2. Une fenêtre affiche l'**empreinte SHA-256**. Appelez l'administrateur de l'AD et **comparez-la** (par téléphone ou en personne). Cochez la case seulement si elles sont identiques.
3. Cliquez **Enregistrer cette autorité**.

L'autorité sert seulement à compléter la chaîne. Le serveur ne lui fait pas confiance pour autre chose. Le bouton **Télécharger pour les postes (.crt)** donne le fichier à installer sur les appareils hors domaine.

## Recommencer au propre, révoquer un certificat

- **Demande pas encore signée** : dans l'assistant, **Annuler la demande** ; la clé est effacée par le serveur. Recommencez à l'étape 1.
- **Certificat déjà signé par l'AD mais pas installé** (mauvais noms, mauvais modèle, test) : il ne sert à rien tant qu'il n'est pas déposé. Pour le rendre inutilisable, **faites-le révoquer sur l'AD** :
  1. Sur le serveur de l'autorité : console **Autorité de certification** (`certsrv.msc`) → **Certificats délivrés**.
  2. Repérez-le (colonnes *Nom commun*, *Date d'effet* ; ou son numéro de série) → clic droit → **Toutes les tâches** → **Révoquer le certificat** → motif **Cessation d'activité** ou **Remplacé**.
  3. Facultatif : **Certificats révoqués** → clic droit → **Toutes les tâches** → **Publier** (nouvelle liste de révocation tout de suite).
  En ligne de commande sur l'autorité : `certutil -revoke <numéro de série> 4` (4 = remplacé).
- **Certificat installé que l'on remplace** : refaites une demande (étape 1) puis installez le nouveau ; ensuite faites révoquer l'ancien comme ci-dessus. Son **numéro de série** est affiché dans *Certificat en service*.

## Renouveler

Avant la fin de validité, recommencez à l'étape 1 : une **nouvelle clé** est créée à chaque demande. Signé par la même autorité que le certificat en service, le nouveau certificat s'installe directement ; signé par une autre autorité, il attend `sudo vaeom certificat-confirmer` sur le serveur (étape 5).

## En cas de problème

Les messages les plus fréquents, dans l'ordre du parcours :

| Message | Que faire |
|---|---|
| « L'adresse officielle est une adresse IP » | Passer à un nom (section « Avant de commencer ») |
| « chaîne incomplète : il manque l'autorité « … » » | Enregistrer cette autorité dans **Autorité de l'entreprise** (étape 6), puis redéposer le `.cer` ; ou déposer la chaîne `.p7b` |
| « … est le certificat d'un serveur, pas celui de l'autorité » | Vous avez déposé `certnew.cer` dans *Autorité de l'entreprise* : déposez-le à l'étape 3 |
| « ne correspond pas à la demande en attente » | Le certificat vient d'une autre demande : faites signer la demande en cours, ou annulez et recommencez |
| « Caddy n'a pas répondu en 30 s… » ou « configuration Caddy refusée par « caddy validate » » sans détail | Serveur en v0.20.0 ou `install.sh` pas relancé : mettez à jour, **retéléchargez** puis relancez `install.sh`, et redéposez le même fichier |
| « En attente de confirmation sur le serveur » | Normal pour un changement d'émetteur : `sudo vaeom certificat-confirmer` sur le serveur (étape 5) |
| « Trop de demandes de certificat en peu de temps » | 3 demandes en 10 minutes au plus : patientez quelques minutes |
| « La demande n'est pas prise en charge » | Sur le serveur : `sudo vaeom certificat-relancer`, puis redéposez |
| Le navigateur avertit encore sur un poste du domaine | Regardez l'émetteur du certificat (cadenas) : un antivirus qui inspecte le HTTPS peut le remplacer ; faites exclure l'adresse |

Le tableau complet est dans [INSTALLATION.md](../INSTALLATION.md), section 12.

- Sur le serveur : `sudo vaeom journaux certs` (ce qu'a fait le composant).
- Journal de l'application : *Administration → Journal*, actions « Certificat : … ».
- Méthode manuelle de secours (SSH, openssl) : [INSTALLATION.md](../INSTALLATION.md), section 6 ter, « En console ».
- Choix détaillés et sécurité : [ADR-010](../adr/010-demande-de-certificat-ad-cs.md).
