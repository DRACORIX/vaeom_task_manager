<!-- titre: Serveur : secours et sauvegardes | public: admin | ordre: 14 -->
# Serveur : secours et sauvegardes

Ces opérations se font **sur le serveur** (Ubuntu), en SSH avec un compte `sudo`, par la personne qui l'administre. Le guide complet, avec l'installation, le dépannage et toutes les commandes, est dans le dépôt : `docs/tutoriels/administration-systeme.md`.

Toutes les commandes passent par `vaeom` (installée avec l'application) : `vaeom aide` les liste.

## Commandes de secours
| Besoin | Commande |
|---|---|
| Revoir les identifiants de l'installation (une seule fois) | `sudo vaeom premier-acces` |
| Admin local : mot de passe ou double authentification perdus, compte désactivé | `sudo vaeom reset-admin`, puis coller la clé de récupération |
| Autre compte : mot de passe ou double authentification perdus | `sudo vaeom reset-mdp <identifiant>` |
| Confirmer un changement de certificat en attente | `sudo vaeom certificat-confirmer` |
| Abandonner ce changement | `sudo vaeom certificat-annuler` |
| Remettre en route le certificat après trop de demandes | `sudo vaeom certificat-relancer` |
| État des services (dont la surveillance du certificat), version, santé | `sudo vaeom statut` |
| Journaux (application, mises à jour, HTTPS, certificat) | `sudo vaeom journaux app` (ou `maj`, `caddy`, `certs`) |
| Journaux : suivre en direct, plus de lignes, depuis une date | `sudo vaeom journaux app -f`, `-n 500`, `--since -1h` ou `--since "2026-11-24 08:00"` |

- `reset-admin` donne un nouveau mot de passe **et** une nouvelle clé de récupération : l'ancienne clé ne fonctionne plus. Il **réactive** le compte s'il était désactivé et retire sa **double authentification**. L'administrateur local ne peut plus être désactivé depuis l'interface.
- `reset-mdp` donne un mot de passe temporaire (à changer à la connexion), ferme ses sessions et retire sa double authentification. Un administrateur peut aussi le faire depuis **Utilisateurs** (bouton clé).

Tout est inscrit au journal.

`vaeom journaux` n'accepte que ces options : `app`, `maj`, `caddy` ou `certs` (sinon tous les services), `-f` (suivre), `-n N` (nombre de lignes, 200 par défaut) et `--since` (date, durée comme `-1h`, ou `today`). Toute autre option est refusée.

## Certificat HTTPS
Un **administrateur** change le certificat depuis **Administration → Certificat**, sans accès au serveur. Bouton **Nouveau certificat**, puis un des trois choix :

| Choix | Pour qui | Ce qui se passe |
|---|---|---|
| **Local, généré automatiquement** | Test, petit réseau | Le serveur fabrique le certificat et le renouvelle seul. Le navigateur avertit tant que l'autorité du serveur n'est pas installée sur les postes. |
| **Demander à l'AD de l'entreprise** | Réseau Windows avec AD | Le serveur prépare une demande. Vous la faites signer par l'AD. Vous déposez le fichier reçu. Les postes du domaine l'acceptent sans avertissement. |
| **Importer un certificat existant** | Vous avez déjà le certificat et sa clé | Vous déposez les fichiers PEM. |

### Demander à l'AD, en 4 étapes
1. **Créer la demande.** Les noms sont repris de l'installation. Corrigez-les si besoin (un nom peut ne pas mener au serveur : la page vous prévient). Laissez « RSA 3072 ».
2. **Transmettre.** Téléchargez le fichier `.csr` (ou copiez son texte) et donnez-le à l'AD : page `/certsrv`, modèle **Serveur Web**, « Codé en Base 64 », « Télécharger la chaîne de certificats ».
3. **Déposer** le fichier rendu par l'AD (`certnew.p7b` de préférence, ou `certnew.cer`). La page dit tout de suite si c'est le bon.
4. **Vérifier et installer.** Une fenêtre résume le certificat. Vérifiez, puis cliquez **Installer**.

La clé privée est créée **par le serveur** et y reste. Personne ne la voit, pas même cette page. Une demande non utilisée s'efface après 30 jours ; on peut aussi l'annuler.

### Quel fichier va où
| Badge | Fichier | Que faire |
|---|---|---|
| Demande (.csr) | `demande-….csr` | À donner à l'AD |
| Chaîne (.p7b) | `certnew.p7b` | À déposer à l'étape 3 (conseillé) |
| Certificat (.cer, .crt) | `certnew.cer` | À déposer à l'étape 3 |
| Clé privée (.key) | `….key` | Ne jamais l'envoyer ni la déposer dans ce parcours |
| PFX (.pfx, .p12) | `….pfx`, `….p12` | Refusé : il contient une clé privée |

**Autorité de l'entreprise** : enregistrez-la une fois (depuis le `.p7b`, ou son fichier) pour qu'un simple `.cer` suffise ensuite. Avant d'enregistrer, comparez son **empreinte** avec celle que donne l'administrateur de l'AD (téléphone, en personne). Elle se télécharge aussi pour les appareils hors domaine.

### Importer un certificat existant
1. Glissez le certificat, la clé privée (non chiffrée) et la chaîne, au format PEM (ou une chaîne complète), ou **Choisir des fichiers…**. Le rôle de chaque fichier est reconnu à son contenu.
2. Lisez l'aperçu. Les **erreurs** bloquent (clé qui ne correspond pas, adresse officielle non couverte, moins de 7 jours de validité, algorithme faible, certificat qui n'est pas prévu pour un serveur). Les **avertissements** informent.
3. Confirmez si l'**autorité change** ou si l'installation **quitte le certificat local ou Let's Encrypt**. Le bouton *Installer* s'active après 5 secondes.

### Changement d'autorité : confirmation sur le serveur
Un certificat d'une **autre autorité** que celle en service, un **changement de mode** (premier certificat de l'AD sur un serveur en certificat local, par exemple) ou le **passage au certificat local** ne s'appliquent pas tout de suite : la page affiche « **En attente de confirmation sur le serveur** ». Ainsi, un compte administrateur volé ne suffit pas à remplacer le certificat. Sur le serveur, en SSH :
- `sudo vaeom certificat-confirmer` affiche l'ancien et le nouveau certificat (émetteur, empreinte, dates) et demande « oui ». Comparez l'empreinte avec celle de l'aperçu ;
- `sudo vaeom certificat-annuler` abandonne le changement.

Sans confirmation sous **24 heures**, le changement est abandonné. Le **renouvellement** par la même autorité s'installe directement. L'ancienne clé est gardée sur le serveur, lisible par root seulement. Au plus 3 dépôts en 10 minutes ; si le composant s'arrête après trop de demandes, `sudo vaeom certificat-relancer`.

### Après l'installation
Le serveur revérifie tout, installe le certificat, recharge HTTPS et contrôle le résultat. En cas de problème, **l'ancien certificat revient seul** (« retour arrière »). La page suit l'avancement en direct. Le journal garde l'empreinte et les dates, jamais la clé. Le rechargement coupe le temps réel quelques secondes ; les navigateurs se reconnectent seuls.

En mode local ou Let's Encrypt, la page affiche « **Renouvelé automatiquement** » : pas de compte à rebours (le certificat local ne vit que 12 heures, c'est normal). Elle donne la validité de l'autorité du serveur, celle à installer sur les postes.

- « **Composant d'installation absent** », ou choix « Local » et « Demander à l'AD » **grisés** : relancer `sudo bash install.sh` sur le serveur après la mise à jour. Vérifier ensuite avec `sudo vaeom statut`.
- Suivre ce que fait le serveur : `sudo vaeom journaux certs`.
- Installation du certificat de l'AD en échec, « **Caddy n'a pas répondu en 30 s** » : serveur pas à jour. Mettre à jour, **retélécharger** `install.sh` puis le relancer, et redéposer le même fichier (la demande et l'autorité sont gardées).
- « **chaîne incomplète : il manque l'autorité …** » : enregistrer cette autorité dans *Autorité de l'entreprise*, puis redéposer le certificat.
- Toujours **retélécharger** `install.sh` avant de le relancer : `curl -fsSLO https://raw.githubusercontent.com/DRACORIX/vaeom_task_manager/production/deploy/install.sh`.
- **Échec critique** (rare : même l'ancien certificat ne repart pas) : en console, `sudo bash install.sh` avec les fichiers du certificat, ou `sudo VAEOM_TLS=internal bash install.sh` (voir le guide d'administration système).

## Sauvegarder
À programmer chaque jour (cron) :
```bash
sudo systemctl stop vaeom-maj vaeom
sudo tar czf /var/backups/vaeom-$(date +%F).tar.gz -C /var/lib/vaeom .
sudo systemctl start vaeom vaeom-maj
sudo tar czf /var/backups/vaeom-config-$(date +%F).tar.gz -C /etc vaeom
```
`/var/lib/vaeom` contient les données, `/etc/vaeom` la configuration et des secrets : tout conserver **hors du serveur**, la configuration chiffrée.

## Restaurer
Voir §5.3 du guide d'administration système. Après une mise à jour ratée, rien à faire : la version précédente revient et l'application remet elle-même la base d'avant la migration (journal « base restaurée »). Une mise à jour **validée** ne revient plus en arrière : revenir à la base d'avant se fait à la main depuis les sauvegardes `pre-*.db` (procédure dans `docs/MISE-A-JOUR.md`, « Restauration manuelle »).

## Node.js et Caddy
Depuis la v0.21.0, Node.js et Caddy (le serveur HTTPS) se mettent à jour **automatiquement** avec les correctifs d'Ubuntu ; l'application ou Caddy redémarre seul après (coupure de quelques secondes). Vérifier : `apt list --upgradable` ne doit pas les lister longtemps. Si les dépôts sont bloqués par le pare-feu : `sudo apt update && sudo apt install --only-upgrade nodejs caddy` chaque mois.

## Relancer install.sh après une mise à jour
Le bouton **Mettre à jour** ne change pas les fichiers d'installation du serveur (services systemd, règles, configuration HTTPS). Quand une version en apporte de nouveaux, la page **Mises à jour** affiche « Cette version demande aussi de relancer install.sh » : sur le serveur, lancer `sudo bash install.sh` (données, réglages et jeton conservés). En attendant, l'application fonctionne, mais aucune mise à jour automatique ne s'applique. C'est le cas de la **v0.19.1** et de la **v0.19.2** (service de mise à jour corrigé : avant elle, le bouton pouvait échouer avec « Cannot open: Function not implemented ») sur un serveur déjà installé, et de la **v0.21.0** (signature des versions : sans cette relance, plus aucune mise à jour ne s'installe et la page demande « relancez sudo bash install.sh »).

Pour le récupérer : `curl -fsSLO https://raw.githubusercontent.com/DRACORIX/vaeom_task_manager/production/deploy/install.sh`. **Vérifiez sa signature avant de le lancer** (fichier `install.sh.sig`, empreinte de la clé de publication à comparer à celle reçue hors GitHub) : procédure dans `docs/MISE-A-JOUR.md`, « Vérifier install.sh ». Ensuite, vérifier : `sudo vaeom statut`, `sudo vaeom maj-etat`, et la page **Mises à jour** sans avertissement. Après validation, une mise à jour ne revient plus en arrière d'elle-même. Procédure complète : `docs/tutoriels/mise-a-jour.md`.
