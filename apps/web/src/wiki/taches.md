<!-- titre: Les tâches | public: tous | ordre: 5 -->
# Les tâches

**Personnel → Mes tâches** présente vos tâches **personnelles** en quatre colonnes : **À faire**, **En cours**, **Fait** et **Annulée**. Les tâches d'une équipe sont dans son espace (menu **Équipe**, onglet Tâches), avec les mêmes colonnes.

## Créer une tâche
Bouton **Nouvelle tâche**, tout à droite de la ligne de recherche. La fenêtre s'ouvre sur le **titre** et les **notes** ; le reste s'ajoute à la demande, voir « La fenêtre d'une tâche » ci-dessous. Une tâche sans date est « à planifier » : donnez-lui une date dans la fenêtre ou depuis l'agenda.

## Rechercher, trier, filtrer
Au-dessus des colonnes, une seule barre :
- **Rechercher** : cherche dans le titre, les notes et le nom des étiquettes, sans tenir compte des accents ni des majuscules (« ete » trouve « Été »). Avec plusieurs mots, chacun doit apparaître quelque part. `Échap` ou la croix efface la recherche ;
- **Afficher chaque occurrence** : voir « Une ligne par série » ;
- vos **filtres enregistrés** en puces, et **Ajouter un filtre** ;
- **Trier par**, avec le bouton de sens à côté.

Pendant une recherche, le nombre de lignes trouvées s'affiche (« 3 tâches sur 12 »), avec **Effacer la recherche**. Il n'y a plus de menu « Catégorie » : une étiquette, ou « Sans étiquette », se choisit dans un filtre. Le tableau de bord garde sa recherche, son tri et sa catégorie propres.

### Trier
Par défaut, le tri est **Automatique (selon la colonne)** : chaque colonne est rangée selon sa propre date, la plus récente en haut :

| Colonne | Rangée par |
|---|---|
| **À faire** | date d'ajout |
| **En cours** | date de **prise en charge** (le passage en « En cours ») |
| **Fait** | date de réalisation |
| **Annulée** | date d'annulation |

La date de prise en charge est notée par le serveur quand la tâche passe en « En cours » ; elle est effacée si la tâche revient « À faire », et gardée une fois la tâche faite : rouvrir une tâche faite (ou annuler son passage à « Fait ») la remet à sa place dans « En cours ». Pour les tâches déjà en cours avant cette version, c'est leur dernière modification qui sert.

**Trier par** propose aussi : **date d'ajout**, **date de prise en charge**, **date de réalisation** (la dernière faite en haut, les tâches pas encore faites ensuite), **échéance** (la plus proche en haut, les tâches sans échéance à la fin), **jour prévu**, **date de modification**, **titre**, **importance**, **durée** et **étiquette**. Le bouton à côté (flèches) **inverse le sens**. Une valeur absente (pas d'échéance, pas encore faite) reste toujours en fin de liste.

Votre choix est **mémorisé sur votre compte** : il vous suit d'un appareil à l'autre. Le tri est fait par le serveur, sur toute la liste, avant de la découper en pages : la première page contient bien les premières tâches du tri choisi. Dans chaque colonne, les cartes suivent cet ordre.

### Filtres enregistrés
**Ajouter un filtre** ouvre une fenêtre où vous composez un filtre et lui donnez un **nom** (60 caractères au plus). Sur grand écran, elle tient sur deux colonnes ; les boutons **Enregistrer** et **Annuler** restent toujours visibles en bas. Les critères se **cumulent** (une tâche doit les remplir tous) :
- **Période** : aujourd'hui, cette semaine (du lundi au dimanche), ce mois-ci, échéance avant la fin du mois (en retard compris), en retard (ni faite ni annulée, échéance ou à défaut jour prévu passé), sans date (ni jour prévu ni échéance). Une tâche compte pour une période si son **jour prévu ou son échéance** y tombe ;
- **État** : à faire, en cours, faite, annulée (aucun coché : tous) ;
- **Étiquettes** : tapez quelques lettres dans **Choisir une étiquette** (20 suggestions au plus, affinées par la saisie ; flèches `↑` `↓` puis `Entrée`, ou un clic). Pour chaque étiquette choisie : **Exclure** (ex. cacher les « Réunion ») ou **Garder uniquement** (ne garder que les tâches portant l'une d'elles) ; la croix la retire du filtre ;
- **Sans étiquette** : seulement les tâches qui n'ont aucune étiquette (ne se combine pas avec « Garder uniquement ») ;
- **Importantes seulement**, **Trier les tâches de ce filtre par** (quand le filtre est actif, la liste prend ce tri ; « Ne pas changer le tri de la liste » garde celui de **Trier par**), **Afficher chaque occurrence des séries** ;
- **Appliquer ce filtre à l'ouverture de la liste** : votre filtre **par défaut** (un par environnement ; marqué d'une étoile).

**Fermer sans perdre** : un clic à côté de la fenêtre ou `Échap` la ferme en gardant votre saisie comme **brouillon** ; à la prochaine ouverture, « Brouillon repris » s'affiche, avec **Repartir de zéro**. **Annuler** abandonne la saisie. Dans le champ des étiquettes, `Échap` ferme d'abord les suggestions.

Un clic sur une puce applique le filtre, un second le retire. Sur la puce active, le **crayon** le modifie, la **corbeille** le supprime (avec **Annuler l'action**) et la **croix** le retire de la liste (il reste enregistré).

**Critères du filtre actif** : sous les puces, chaque critère du filtre actif s'affiche en petite pastille (« Cette semaine », « Sans « Réunion » »…). Sa croix le retire **pour cette fois**, sans modifier le filtre enregistré ; **Rétablir le filtre complet** le remet. Changer de filtre oublie ces retraits.

### Un filtre par environnement
Chaque filtre appartient à **un environnement** : **Mes tâches** (personnel) ou **une équipe** précise. Il est créé dans la page où vous cliquez sur **Ajouter un filtre**, ne s'affiche que là et ne s'applique que là. Sur **Mes tâches**, la fenêtre ne propose que vos étiquettes personnelles ; dans l'espace d'une équipe, seulement celles de cette équipe : on ne mélange jamais les deux, et le serveur refuse une étiquette d'un autre environnement.

Vous avez **20 filtres** au plus par environnement ; deux filtres d'environnements différents peuvent porter le même nom. Ils sont rangés sur votre compte, personne d'autre ne les voit. À la mise à jour, un filtre existant est rangé dans l'équipe qu'il citait (sinon dans Mes tâches), et les étiquettes d'un autre environnement en sont retirées.

Les dates (aujourd'hui, la semaine, la fin du mois) sont calculées par le serveur, dans le **fuseau horaire de l'installation**, pas selon l'horloge de votre ordinateur. Un filtre ne fait que **réduire** la liste : il ne montre jamais une tâche que vous ne pourriez pas voir. Si une étiquette citée est supprimée, ou si vous quittez l'équipe, le filtre continue de fonctionner sans ce critère ; un **triangle** sur la puce le signale (le survol dit quoi). Modifiez le filtre pour le remettre à jour.

### Une ligne par série
Dans **Mes tâches** et les tâches d'une équipe, une **tâche récurrente** n'occupe qu'**une ligne** : sa **prochaine occurrence** non terminée (ou la dernière, si toutes sont faites), avec « Série : tous les jours » et le **nombre d'occurrences à venir**. **Voir les occurrences** déplie la liste des dates (par 50, **Afficher plus** pour la suite) ; un clic sur une date ouvre cette occurrence. Quand vous terminez l'occurrence affichée, la ligne passe à la suivante.

Les compteurs et le dépliage tiennent compte du filtre actif. Une occurrence **sortie de sa série** (passée dans un autre calendrier) redevient une tâche ordinaire, sur sa propre ligne. Cochez **Afficher chaque occurrence** pour revenir à une carte par occurrence. L'agenda, le planning et le tableau de bord montrent toujours chaque occurrence.

À droite de cette ligne : **Archives** (voir plus bas) puis **Nouvelle tâche**. Sur un écran étroit, les deux boutons passent ensemble à la ligne.

## La fenêtre d'une tâche
En haut : le **titre**, puis les **notes** (facultatives) et, si vous pouvez choisir, le **calendrier** (le vôtre ou celui d'une équipe). Ensuite, des boutons ajoutent seulement ce dont vous avez besoin :

| Bouton | Ajoute |
|---|---|
| **+ Date** | le jour, le début, la fin et la durée estimée ; **Ajouter un créneau** pour plusieurs plages le même jour |
| **+ Échéance** | une date limite (heure facultative) |
| **+ Étiquettes** | le choix des étiquettes du calendrier |
| **+ Rappel** | un ou plusieurs rappels (voir [Étiquettes et rappels](etiquettes-rappels.md)) |
| **+ Attribuer** | les personnes de l'équipe à qui la tâche est confiée (tâche d'équipe) |
| **+ Liste** | une liste de contrôle |
| **+ Répéter** | une répétition : tous les jours, certains jours de la semaine, tous les mois… (voir « Tâches récurrentes ») |

La **croix** d'une section la retire et **vide ses valeurs** (par exemple, retirer la date rend la tâche « à planifier »). Un trait sépare chaque catégorie. Le petit **(i)** à côté d'un titre de section affiche une aide. Quand vous rouvrez une tâche, les sections déjà remplies sont ouvertes d'office. En bas : **Importante** et, pour une tâche existante, **Faite**.

## Plusieurs créneaux le même jour
Une tâche peut occuper plusieurs plages d'une même journée, par exemple 11:00-12:00, 15:00-16:00 et 18:00-19:00. Dans la section **Date**, après le début et la fin, **Ajouter un créneau** ajoute une ligne début / fin (une heure après le dernier créneau, modifiable) ; la corbeille d'une ligne la retire.
- **8 créneaux** au plus, tous sur le jour de la tâche ; chacun a un début et une fin (la fin n'est facultative que pour un créneau seul).
- Les créneaux ne se chevauchent pas (« Les créneaux 1 et 2 se chevauchent ») ; deux créneaux qui se suivent (11:00-12:00 puis 12:00-13:00) sont permis. Vous pouvez les saisir dans n'importe quel ordre : ils sont rangés par heure à l'enregistrement.
- Partout, les heures s'affichent toutes : « mar. 9 déc. · 11:00–12:00, 15:00–16:00, 18:00–19:00 ». La **charge** d'une journée compte la somme des créneaux (3 h ici), pas la plage de 11 h à 19 h.
- Des plages sur **des jours différents** ne sont pas des créneaux : utilisez **+ Répéter** (voir « Tâches récurrentes »). Une tâche récurrente peut avoir plusieurs créneaux : chaque occurrence les reçoit sur sa date, et vous pouvez ensuite changer ceux d'une seule occurrence (jour 1 de 15 h à 16 h, jour 2 de 14 h à 15 h).
- Modifier les créneaux demande le même droit que modifier la date (« Replanifier » dans une équipe).

À côté du formulaire, un **planning** de 1 à 3 jours montre la journée où la tâche est posée (ou aujourd'hui) et sa charge ; un clic sur un créneau y pose la tâche. Voir [L'agenda](agenda.md).

Le lien **Gérer** (créer ou modifier les étiquettes) n'apparaît que si vous en avez le droit : pour une tâche d'équipe, le droit « Gérer les étiquettes ».

## Listes de contrôle
**+ Liste** ajoute une liste d'éléments à cocher (« Acheter le papier », « Envoyer la convocation »…), 50 éléments de 200 caractères au plus :
- tapez un élément puis **Entrée** (ou **Ajouter**) : le champ reste prêt pour le suivant ;
- les flèches **↑** / **↓** (ou `Alt` + `↑` / `↓` dans un élément) changent l'ordre ; la croix supprime un élément ;
- cochez ce qui est fait : l'élément est barré.

Une tâche **sans date** qui contient une liste est une **liste de tâches** à part entière (la fenêtre s'intitule « Nouvelle liste ») ; elle reste dans la colonne de son état, comme les autres.

Sur la carte, la progression s'affiche : **3/5** (trois éléments cochés sur cinq), en vert quand tout est coché.

**Qui peut quoi** : cocher ou décocher est permis à qui peut modifier la tâche, et à une **personne attribuée** ; chaque coche est alors enregistrée aussitôt. Changer les textes, ajouter, supprimer ou réordonner demande le droit « Modifier ». Sans droit, la liste est en lecture seule.

## Tâches récurrentes
**+ Répéter** (création d'une tâche) transforme la tâche en série. Une répétition demande une **date** : si la tâche n'en a pas, celle du jour est proposée. Choisissez :
- la **fréquence** : chaque jour, chaque semaine, chaque mois, chaque année, et l'**intervalle** (« tous les 2 jours », « toutes les 3 semaines » : 31 jours, 52 semaines, 12 mois ou 10 ans au plus) ;
- chaque semaine : les **jours**, avec les boutons **L M M J V S D** (« Du lundi au vendredi » en un clic) ;
- chaque mois : **le 15** (le 31 devient le dernier jour d'un mois plus court), **le 2e mardi**, **le dernier vendredi**, ou **le premier / dernier jour ouvré** ;
- chaque jour : **Jours ouvrés seulement** saute vos jours non travaillés (réglés dans **Compte → Affichage** ; lundi au vendredi pour une équipe) et les jours fériés ;
- la **fin** : jamais, jusqu'au … (« tous les jours du 1er au 15 »), ou après un nombre de fois (1 000 au plus).

Le résumé s'affiche en clair (« Toutes les semaines le mardi et le jeudi, jusqu'au 31/12/2026 »), avec les **5 prochaines dates**. Si la date de la tâche ne correspond pas à la règle, la tâche est placée à la première date qui correspond.

**Chaque occurrence est une vraie tâche** : son statut, sa liste, ses attributions et son archivage lui sont propres. Les occurrences sont créées **jusqu'à 90 jours à l'avance**, puis le serveur prolonge la série au fil du temps. Une série commence au plus 31 jours dans le passé.

En **modifiant une occurrence**, la fenêtre demande :
- **Cette occurrence seulement** : seule cette tâche change ;
- **Cette occurrence et les suivantes** : cette tâche et les suivantes **non commencées** (à faire, jamais modifiées, cochées ni acceptées) sont recréées avec les nouvelles valeurs et la nouvelle règle. Celles déjà commencées restent telles quelles. Changer la règle n'est possible qu'avec ce choix.

**Supprimer** une occurrence propose de même « cette occurrence seulement » (la date n'est jamais recréée) ou « et les suivantes » (sauf celles déjà faites ; la série s'arrête). **Arrêter la série**, dans la section Répéter, retire les occurrences à venir non commencées ; les occurrences passées et celles déjà commencées restent.

Une occurrence porte une petite icône de **répétition** (deux flèches en boucle), sur sa carte comme dans l'agenda ; le survol donne la règle (« Tous les jours ouvrés »).

**Qui peut quoi** : chaque occurrence suit les droits d'une tâche. Gérer la série d'une équipe demande « Modifier » et « Ajouter des tâches » (modifier les suivantes) ou « Supprimer, annuler » (supprimer les suivantes, arrêter) ; celle d'un calendrier personnel, son seul propriétaire. Une personne attribuée à une série n'est prévenue qu'une fois ; **accepter une occurrence accepte aussi les suivantes**.

Une tâche existante ne peut pas (encore) devenir récurrente : la répétition se choisit à la création.

## Ce que montre une carte
- le titre, et le début des **notes** ;
- la date, les **horaires**, l'**échéance**, la **durée estimée**, le nombre de **rappels**, la progression de la **liste** (« 3/5 »), l'**équipe**, l'icône de **répétition** d'une tâche récurrente (ligne de série : sa règle, le nombre d'occurrences à venir et **Voir les occurrences**) ;
- toutes les **étiquettes**, et un léger dégradé de la couleur de la première ;
- en bas : **qui a créé la tâche**, et les actions.

Cliquer sur la carte l'ouvre pour la modifier.

## Déplacer une tâche
- **Glisser-déposer** la carte dans une autre colonne (la poignée apparaît au survol) ;
- ou les flèches `←` `→` en bas de la carte ;
- ou le bouton **⊘** pour la ranger dans **Annulée**.

Une **confirmation** s'affiche (« Déplacer la tâche ? »). Cochez **Ne plus demander** pour la supprimer ; vous la rétablissez dans **Compte → Affichage**.

Après le déplacement, une notification apparaît en bas à droite : « Tâche déplacée dans « En cours » », avec **Annuler l'action** pendant 8 secondes.

Une carte que vous ne pouvez pas modifier (calendrier d'équipe sans le droit « Modifier ») ne se déplace pas : le curseur l'indique et le survol dit pourquoi.

## Faire le ménage : la colonne « Annulée »
Une tâche abandonnée n'a rien à faire dans « En cours ». Glissez-la dans **Annulée** (ou bouton **⊘**) : elle reste consultable, barrée, et **sort du temps prévu**. La flèche `←` la **rétablit** dans sa colonne d'origine.

## Supprimer
La corbeille demande une confirmation. Pour garder une trace, préférez la colonne **Annulée** (ou **Annuler la tâche** au survol dans l'agenda) : la tâche reste visible, barrée, hors statistiques, et se rétablit en un clic.

Dans une **équipe**, annuler ou supprimer la tâche **d'un autre** demande le droit « Supprimer, annuler » ; l'archiver ou la restaurer, le droit « Archiver, restaurer » ; pour **la vôtre**, « Ajouter des tâches » suffit. Sans ce droit, les boutons n'apparaissent pas. Détail : [Travailler en équipe](equipe.md).

## Confirmations
Une notification (« Tâche déplacée… », « Tâche marquée faite ») ne s'affiche **qu'après la réponse du serveur**, et seulement si la tâche renvoyée porte bien le changement. Sinon, un message d'erreur l'indique : rien n'est annoncé comme fait sans l'être.

## Archives
**Archivage automatique** : une tâche **faite** ou **annulée** quitte les listes, l'agenda et le tableau de bord après un délai : **1 semaine** par défaut, réglable dans **Compte → Affichage** (immédiatement, 1 heure, 1 jour, 1 semaine, 1 mois). Le délai compte à partir du moment où elle est terminée ; pour une tâche d'équipe, c'est le réglage de **son auteur** qui s'applique. Le serveur fait ce rangement (environ une fois par minute).

**Archiver à la main** : le bouton **Archiver** (boîte) en bas de la carte range tout de suite la tâche, terminée ou non. Une notification le confirme, avec **Annuler l'action** pour la remettre aussitôt. Le bouton n'apparaît que si vous pouvez archiver la tâche : la vôtre, ou celle d'un calendrier partagé avec « Modifier » ; dans une équipe, la vôtre avec « Ajouter des tâches », celle d'un autre avec « Archiver, restaurer ». Si la tâche n'était pas terminée, les personnes qui y sont attribuées reçoivent une notification « Tâche archivée par … » ; elle disparaît de leur cloche si la tâche est restaurée avant qu'elles l'aient lue.

Le bouton **Archives**, à droite de la ligne de recherche, les affiche, la plus récente d'abord ; le lien d'une notification « Tâche archivée » (adresse `/taches?vue=archives`) y mène directement. Une tâche archivée est en **lecture seule** : pour la modifier, la cocher ou y répondre, restaurez-la d'abord ; vous pouvez en revanche la supprimer. **Restaurer** remet la tâche dans les listes **sans changer son état**. Une tâche faite ou annulée repartira aux archives après un nouveau délai (au moins une heure) ; une tâche encore ouverte (archivée à la main) n'y retourne jamais d'elle-même. Il faut le même droit que pour l'archiver (ci-dessus) ; vous pouvez aussi toujours restaurer une tâche que **vous** avez archivée (bouton **Archiver**, ou tâche marquée faite ou annulée partie aussitôt aux archives), tant que vous voyez son calendrier. Sinon le bouton est grisé. Pour reprendre une tâche terminée, déplacez-la ensuite dans **À faire** : une tâche rouverte n'est plus archivée.

Une tâche archivée n'envoie plus de rappels et n'est plus proposée dans « C'est passé : qu'en faites-vous ? ». Les archives ne suppriment rien : la tâche reste dans l'export de vos données et compte dans le bilan de la semaine.

## Importance
Une tâche **importante** apparaît en rouge hachuré. Pour la marquer, ouvrez-la et cochez **Importante**.

## Confidentialité
Vos tâches personnelles ne sont visibles que de vous. Les administrateurs et les responsables d'équipe **ne les voient pas**. Seules les tâches placées dans le calendrier d'une équipe sont visibles par cette équipe, selon les droits de chacun.

La **poignée** (six points, en haut à droite de la carte) indique qu'on peut la glisser vers une autre colonne. L'ordre des cartes dans une colonne suit le tri choisi (**Trier par** : par défaut, la plus récente de la colonne en haut ; tri **Importance** pour avoir les tâches importantes en tête).
