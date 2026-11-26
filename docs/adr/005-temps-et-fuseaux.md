# ADR-005 : temps, dates et fuseaux horaires

## Statut
Acceptée (2026-11-19), validée par l'humain le 2026-11-19. Mise en œuvre : `apps/server/src/time.ts`, migration 4, tests `calendar.test.ts`.

**État au 2026-11-26 (v0.18.0)**, écarts avec la décision ci-dessous : le fuseau n'est pas demandé par `install.sh` (`Europe/Paris` par défaut, modifiable par l'administrateur dans *Paramètres*) ; aucun fuseau par utilisateur (pas de colonne `user_profile.timezone`) ; l'interface n'utilise ni `Temporal` ni polyfill (dates civiles et heures murales en texte, `Intl.DateTimeFormat`) ; pas d'export ICS.

## Contexte
CDC §3-5 : échéances, blocs de temps, récurrence, curseur « maintenant ». L'instance utilise le fuseau de son pays, avec les changements d'heure. Les erreurs classiques à éviter :
- une réunion de 9 h qui passe à 8 h après le changement d'heure ;
- une échéance « jeudi » qui devient « mercredi » une fois convertie en UTC ;
- une heure qui n'existe pas (2 h 30 le jour du passage à l'heure d'été).

## Décision
1. **Deux types de valeurs, jamais mélangés** :

   | Type | Exemple | Stockage |
   |---|---|---|
   | **Instant** | début d'un bloc, rappel, `created_at` | `TEXT` ISO 8601 UTC (`2027-03-29T07:00:00.000Z`) |
   | **Date civile** | échéance « jeudi », jour d'une journée type | `TEXT` `YYYY-MM-DD`, sans fuseau |
   | **Heure murale** | début de journée « 08:00 », pause « 12:30 » | `TEXT` `HH:MM`, sans fuseau |

   Une échéance est soit une date (`due_date`), soit un instant (`due_at`), jamais les deux.
2. **Fuseau de l'instance** :
   - stocké en zone IANA dans `settings.timezone` (ex. `Europe/Paris`) ;
   - demandé par `install.sh` (proposition : `timedatectl show -p Timezone`), modifiable par l'admin local ;
   - validé contre la liste de `Intl.supportedValuesOf("timeZone")`.

   Un fuseau par utilisateur est prévu dans le modèle (`user_profile.timezone`, vide = celui de l'instance) mais n'est pas exposé avant le besoin.
3. **Calculs avec `Temporal`**, natif dans Node 26 (vérifié). Dans le navigateur, on utilise la version native quand elle existe, sinon `temporal-polyfill`. On n'utilise jamais `Date` pour l'arithmétique calendaire.
4. **Heures inexistantes ou ambiguës** :
   - option `disambiguation: "compatible"` : 02:30 au passage à l'heure d'été devient 03:30 ; 02:30 au passage à l'heure d'hiver prend la première occurrence ;
   - l'interface affiche une note quand l'heure a été décalée.
5. **Récurrence** (remplacé pour les tâches par l'[ADR-009](009-taches-recurrentes.md) : occurrences matérialisées, règle fermée) :
   - règle RFC 5545 (`RRULE`) avec un `DTSTART` en heure murale et le fuseau ;
   - les occurrences sont **calculées dans le fuseau** (9 h reste 9 h toute l'année) et pas stockées ;
   - exceptions (`EXDATE`) et occurrences déplacées stockées à part ;
   - ce format est exportable tel quel en ICS (export, suppression de compte, future synchronisation).
6. **Données de fuseau** : celles de l'ICU embarquée dans Node (`process.versions.tz`), mises à jour avec le paquet Node.js du serveur (apt, NodeSource) depuis l'installation native (v0.15.0). Il n'y a pas de dépendance au fuseau de l'hôte : les calculs utilisent le fuseau explicite de l'instance ou UTC, jamais le fuseau du système.
7. **Tests obligatoires** :
   - passage à l'heure d'été (`2027-03-28`) et à l'heure d'hiver (`2027-10-31`) en `Europe/Paris` ;
   - un fuseau de l'hémisphère sud (`Australia/Sydney`) et un sans changement d'heure (`Asia/Tokyo`) ;
   - une échéance de date civile qui ne change pas de jour.

## Alternatives considérées
1. **Tout en UTC, y compris les échéances** : rejeté, une date civile changerait de jour selon le fuseau.
2. **Stocker en heure locale avec décalage (`+01:00`)** : rejeté, le décalage n'est plus valable après un changement d'heure pour les occurrences futures.
3. **Luxon / date-fns-tz / Day.js** : rejeté. `Temporal` est natif côté serveur, et une seule petite dépendance de repli suffit côté client.

## Conséquences
- **[+]** Pas de dérive au changement d'heure ; export ICS direct ; aucune dépendance de dates côté serveur.
- **[-]** Le polyfill côté client (environ 20 ko gzip) n'est chargé que si `Temporal` est absent.
- **[!]** Toute nouvelle colonne temporelle doit déclarer son type (instant, date civile ou heure murale) dans la migration, en commentaire.
