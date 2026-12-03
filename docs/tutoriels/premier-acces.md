# Tutoriel : premier accès administrateur et récupération

## Ce qui se passe à l'installation
Au premier démarrage, l'application crée seule le compte **administrateur local**. Il n'y a ni écran d'installation ni jeton à saisir. Elle génère :

| Élément | Format | Exemple |
|---|---|---|
| Identifiant | 20 lettres minuscules, sans `i`, `l`, `o` | `xxxxxxxxxxxxxxxxxxxx` (fictif) |
| Mot de passe | 20 caractères en groupes de 5, sans caractères ambigus | `XXXXX-XXXXX-XXXXX-XXXXX` |
| Clé de récupération | 30 caractères en groupes de 5 | `XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX` |

Ces trois éléments ne sont affichés **qu'une seule fois**. Le serveur ne garde que des empreintes irréversibles (argon2id). Personne, pas même l'hébergeur, ne peut les relire.

## 1. Récupérer les identifiants
**Avec le script d'installation** : `install.sh` les affiche automatiquement à la fin. Il n'y a rien d'autre à faire.

**Sinon** (installation manuelle, ou affichage manqué), sur le serveur :
```bash
sudo vaeom premier-acces
```
- La première exécution affiche les identifiants et les détruit.
- Les suivantes répondent « déjà récupérés ».

**Ranger les trois éléments dans un gestionnaire de mots de passe** (KeePass, Bitwarden…). La clé de récupération se range à part : c'est la clé de secours.

## 2. Se connecter
1. Ouvrir `https://<votre-domaine>` : la page de connexion est à l'adresse d'accueil (toute autre adresse y redirige sans session). Elle rappelle la commande `premier-acces` **tant que l'administrateur créé à l'installation ne s'est jamais connecté** ; la phrase disparaît ensuite.
2. Saisir l'identifiant et le mot de passe.
3. Recommandé : **Compte → Changer le mot de passe**.

Ce compte n'a ni prénom ni nom : partout où un nom est affiché (invitations, notifications, attributions, partages, journal), il apparaît comme « Administrateur », jamais par son identifiant technique. Pour un autre nom : **Compte → Profil**.

## 3. Accès perdu (mot de passe oublié, double authentification perdue, compte désactivé)
Sur le serveur :
```bash
sudo vaeom reset-admin
```
1. Coller la clé de récupération (rien ne s'affiche), puis appuyer sur Entrée. Les tirets et la casse sont ignorés.
2. Le serveur affiche un **nouveau mot de passe** et une **nouvelle clé de récupération**. L'ancienne clé ne fonctionne plus.
3. Les sessions ouvertes de l'administrateur sont fermées ; le compte est réactivé et sa double authentification retirée (à réactiver ensuite dans **Mon compte**).
4. Ranger la nouvelle clé à la place de l'ancienne.

Chaque tentative, réussie ou non, est inscrite au journal d'audit (Admin → Audit).

Autres comptes (utilisateur, sous-admin) : `sudo vaeom reset-mdp <identifiant>`, voir [`administration-systeme.md`](administration-systeme.md) §3.2.

## 4. Clé de récupération perdue aussi
Il faut un accès root au serveur et une restauration de sauvegarde. Aucune porte dérobée n'existe, par conception.

## En développement (poste local)
```bash
npm run premier-acces   # affiche les identifiants (une seule fois)
npm run reset-admin     # demande la clé de récupération
npm run reset-mdp -- <identifiant>   # mot de passe temporaire pour un autre compte
```
