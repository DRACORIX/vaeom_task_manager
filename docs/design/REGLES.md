# Règles de design

Sources :
- CDC §6-7 ;
- `github.com/heydamir/unslop` (relu le 2026-11-19), adapté au produit ;
- références « halftone » et « papier » fournies le 2026-11-19.

Les jetons sont dans `apps/web/src/styles.css`, et `apps/web/test/contrast.test.ts` vérifie leurs contrastes.

## Direction
| | |
|---|---|
| Produit | Outil de travail quotidien, auto-hébergé, pour 30 à 800 personnes |
| Caractère | Calme, net, sérieux, avec une touche artisanale |
| Univers | Papier imprimé : fond sable, encre brune, trame d'imprimerie orange |
| Moment | Un seul par écran : le panneau tramé de la connexion ; ailleurs, une trame discrète dans les états vides |
| Signature | La trame (« halftone ») : des points dont la taille varie, sur une grille décalée de 45° |

## Thème « Sable » (clair, par défaut)
| Jeton | Valeur | Usage |
|---|---|---|
| `paper` | `#F3ECDF` | Fond de page |
| `surface` | `#FBF8F2` | Cartes, panneaux |
| `surface-2` | `#EAE0CF` | Survol, élément actif |
| `field` | `#FFFDF9` | Champs de saisie |
| `ink` | `#1F1A15` | Texte principal (14,7:1 sur le fond) |
| `ink-2` | `#584E44` | Texte secondaire (6,9:1) |
| `ink-3` | `#665B50` | Texte discret (≥ 4,5:1 sur toutes les surfaces) |
| `control` | `#8A7D6E` | Bord des champs (≥ 3:1) |
| `accent` | `#A8410E` | Actions principales, marques, focus. Texte blanc dessus : 6,1:1 |
| `accent-soft` | `#F6D3B3` | Surlignage façon « marqueur », décor |
| `dot` | `#E0773A` | La trame uniquement, **jamais du texte** |
| `danger` / `ok` | `#A3261D` / `#2E6538` | Sens uniquement (erreur / réussite), toujours avec une icône ou un mot |

**Proportions** : environ 70 % de papier et de surfaces, 25 % d'encre et 5 % d'orange. L'orange marque l'action principale de l'écran, l'élément actif de la navigation et la trame, rien d'autre.

**Papier** : un bruit très léger (5 % d'opacité, fixe) donne la fibre. Pas de dégradé de teinte, pas de lueur, pas d'ombre colorée. Ombre des cartes : un trait clair et une ombre longue et douce, brun à faible opacité.

## Typographie
Les polices sont auto-hébergées (`@fontsource-variable`), sans appel externe.
- **Interface** : *Atkinson Hyperlegible Next*, une police dessinée pour la lisibilité (malvoyance, chiffres et lettres distincts). Elle est rare dans les interfaces générées, ce qui évite l'effet « déjà vu » d'Inter ou de Roboto.
- **Titres** : *Newsreader*, une serif éditoriale à taille optique, pour l'esprit « page imprimée ». Elle sert aux titres H1 et H2 et au nom du produit uniquement.
- Graisses 400 et 500 uniquement, pas de gras lourd. Majuscules en début de phrase seulement, pas de libellés en capitales espacées. Pas d'italique d'emphase.
- `tabular-nums` pour les dates, heures, versions et compteurs.
- Taille de base 15 px, rien sous 12 px.

## Mise en page
- **Espacements** sur une grille de 4 px : 16 px dans les panneaux compacts, 20 px dans les cartes, 24 à 40 px aux bords de page.
- **Application** : barre latérale de 248 px ; contenu calé à gauche, au plus 1 440 px ; pas de colonne étroite centrée.
- **Écrans hors session** : panneau tramé à gauche (≤ 560 px) et formulaire de 380 px à droite.
- **Rayons** : 8 px pour les contrôles, 12 px pour les cartes. Le rayon intérieur vaut le rayon extérieur moins la marge.
- **Élément actif** : fond `surface-2` et trait orange de 2 px. Focus : contour orange de 2 px, toujours visible.

## Icônes
- Lucide uniquement, 18 px (16 px dans les boutons-icônes), trait de 1,5.
- Chaque bouton d'action a une icône **et** un libellé, ou un `aria-label` et un `title` s'il n'a que l'icône (CDC §6).
- Les icônes prennent la couleur du texte. Pas d'émoji.

## Texte
- Phrases courtes, sans point d'exclamation, sans mot creux (« magique », « révolutionnaire », « boostez »…).
- Les libellés disent ce qui se passe : « Créer mon compte », « Mettre à jour vers 1.4.0 ».
- Les erreurs disent quoi faire : « Inscription fermée : demandez un compte à un administrateur ».

## Mouvement
- Une seule entrée animée par écran : un fondu avec une montée de 6 px en 520 ms.
- Transitions de 240 ms sur des propriétés nommées (couleur, fond, bord, opacité, transform), avec une seule courbe (`--ease-paper`). Jamais `transition-all`, pas de mise à l'échelle au survol, pas de boucle.
- Un indicateur de progression tourne lentement (2 s) seulement pendant une opération réelle.
- `prefers-reduced-motion` coupe toutes les animations.

## Interdits (tirés d'unslop)
Dégradés violets ou de teinte, texte en dégradé, lueurs, blobs et orbes, bordures néon, glassmorphisme, émojis-icônes, badges « New ✨ », capitales espacées, `animate-pulse` et `animate-ping`, compteurs en pastilles lumineuses, données fictives du type `123 456`.

## À venir
**v0.10.0** : thèmes Océan, Pastel et Marine sombre déclinés sur ces mêmes jetons (`:root[data-theme=…]` dans `styles.css`) ; jetons ajoutés : `on-accent`, `on-danger`, `danger-soft`, `danger-hover`, `ok-soft`, `alert`, `shadow`. Aucune couleur d'interface codée en dur dans les composants (sauf couleurs choisies par l'utilisateur pour ses étiquettes) ; ombres et trames en `color-mix` sur les jetons. `contrast.test.ts` vérifie chaque thème. Restent possibles (CDC) : Bordeaux, Soleil, Nature.
