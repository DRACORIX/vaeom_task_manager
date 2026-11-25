<!-- titre: Les tâches | public: tous | ordre: 5 -->
# Les tâches

**Personnel → Mes tâches** présente vos tâches **personnelles** en quatre colonnes : **À faire**, **En cours**, **Fait** et **Annulée**. Les tâches d'une équipe sont dans son espace (menu **Équipe**, onglet Tâches), avec les mêmes colonnes.

## Créer une tâche
Bouton **Nouvelle tâche**, en haut à droite. La fenêtre s'ouvre sur le **titre** et les **notes** ; le reste s'ajoute à la demande, voir « La fenêtre d'une tâche » ci-dessous. Une tâche sans date est « à planifier » : donnez-lui une date dans la fenêtre ou depuis l'agenda.

## Rechercher, trier, filtrer
Au-dessus des colonnes :
- **Rechercher** : cherche dans le titre, les notes et le nom des étiquettes, sans tenir compte des accents ni des majuscules (« ete » trouve « Été »). Avec plusieurs mots, chacun doit apparaître quelque part. `Échap` ou la croix efface la recherche ;
- **Trier par** : importance, date, durée ou étiquette (choix mémorisé dans ce navigateur) ;
- **Catégorie** : une étiquette, ou « Sans étiquette ».

Pendant une recherche ou un filtre, le nombre de tâches trouvées s'affiche (« 3 tâches sur 12 »), avec **Effacer les filtres**. Les mêmes tri et catégorie existent sur le tableau de bord.

## La fenêtre d'une tâche
En haut : le **titre**, puis les **notes** (facultatives) et, si vous pouvez choisir, le **calendrier** (le vôtre ou celui d'une équipe). Ensuite, des boutons ajoutent seulement ce dont vous avez besoin :

| Bouton | Ajoute |
|---|---|
| **+ Date** | le jour, le début, la fin et la durée estimée |
| **+ Échéance** | une date limite (heure facultative) |
| **+ Étiquettes** | le choix des étiquettes du calendrier |
| **+ Rappel** | un ou plusieurs rappels (voir [Étiquettes et rappels](etiquettes-rappels.md)) |
| **+ Attribuer** | les personnes de l'équipe à qui la tâche est confiée (tâche d'équipe) |
| **+ Liste** | une liste de contrôle |

La **croix** d'une section la retire et **vide ses valeurs** (par exemple, retirer la date rend la tâche « à planifier »). Un trait sépare chaque catégorie. Le petit **(i)** à côté d'un titre de section affiche une aide. Quand vous rouvrez une tâche, les sections déjà remplies sont ouvertes d'office. En bas : **Importante** et, pour une tâche existante, **Faite**.

Le lien **Gérer** (créer ou modifier les étiquettes) n'apparaît que si vous en avez le droit : pour une tâche d'équipe, le droit « Gérer les étiquettes ».

## Listes de contrôle
**+ Liste** ajoute une liste d'éléments à cocher (« Acheter le papier », « Envoyer la convocation »…), 50 éléments de 200 caractères au plus :
- tapez un élément puis **Entrée** (ou **Ajouter**) : le champ reste prêt pour le suivant ;
- les flèches **↑** / **↓** (ou `Alt` + `↑` / `↓` dans un élément) changent l'ordre ; la croix supprime un élément ;
- cochez ce qui est fait : l'élément est barré.

Une tâche **sans date** qui contient une liste est une **liste de tâches** à part entière (la fenêtre s'intitule « Nouvelle liste ») ; elle reste dans la colonne de son état, comme les autres.

Sur la carte, la progression s'affiche : **3/5** (trois éléments cochés sur cinq), en vert quand tout est coché.

**Qui peut quoi** : cocher ou décocher est permis à qui peut modifier la tâche, et à une **personne attribuée** ; chaque coche est alors enregistrée aussitôt. Changer les textes, ajouter, supprimer ou réordonner demande le droit « Modifier ». Sans droit, la liste est en lecture seule.

## Ce que montre une carte
- le titre, et le début des **notes** ;
- la date, les **horaires**, l'**échéance**, la **durée estimée**, le nombre de **rappels**, la progression de la **liste** (« 3/5 »), l'**équipe** ;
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

## Confirmations
Une notification (« Tâche déplacée… », « Tâche marquée faite ») ne s'affiche **qu'après la réponse du serveur**, et seulement si la tâche renvoyée porte bien le changement. Sinon, un message d'erreur l'indique : rien n'est annoncé comme fait sans l'être.

## Archives
**Archivage automatique** : une tâche **faite** ou **annulée** quitte les listes, l'agenda et le tableau de bord après un délai : **1 semaine** par défaut, réglable dans **Compte → Affichage** (immédiatement, 1 heure, 1 jour, 1 semaine, 1 mois). Le délai compte à partir du moment où elle est terminée ; pour une tâche d'équipe, c'est le réglage de **son auteur** qui s'applique. Le serveur fait ce rangement (environ une fois par minute).

**Archiver à la main** : le bouton **Archiver** (boîte) en bas de la carte range tout de suite la tâche, terminée ou non. Une notification le confirme, avec **Annuler l'action** pour la remettre aussitôt. Il faut le droit « Modifier » ; le bouton n'apparaît pas sinon. Si la tâche n'était pas terminée, les personnes qui y sont attribuées reçoivent une notification « Tâche archivée par … ».

Le bouton **Archives**, sur la ligne au-dessus des colonnes, les affiche, la plus récente d'abord. **Restaurer** remet la tâche dans les listes **sans changer son état**. Une tâche faite ou annulée repartira aux archives après un nouveau délai (au moins une heure) ; une tâche encore ouverte (archivée à la main) n'y retourne jamais d'elle-même. Il faut le droit « Modifier » sur le calendrier. Pour reprendre une tâche terminée, déplacez-la ensuite dans **À faire** : une tâche rouverte n'est plus archivée.

Une tâche archivée n'envoie plus de rappels et n'est plus proposée dans « C'est passé : qu'en faites-vous ? ». Les archives ne suppriment rien : la tâche reste dans l'export de vos données et compte dans le bilan de la semaine.

## Importance
Une tâche **importante** apparaît en rouge hachuré. Pour la marquer, ouvrez-la et cochez **Importante**.

## Confidentialité
Vos tâches personnelles ne sont visibles que de vous. Les administrateurs et les responsables d'équipe **ne les voient pas**. Seules les tâches placées dans le calendrier d'une équipe sont visibles par cette équipe, selon les droits de chacun.

La **poignée** (six points, en haut à droite de la carte) indique qu'on peut la glisser vers une autre colonne. Les tâches importantes sont en tête de colonne.
