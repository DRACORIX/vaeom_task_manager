import { PageHeader } from "../components/Form";
import { fakeTasks } from "./donnees-fictives";
import { type Proposal, ProposalSection, Summary, useAnswers } from "./kit";
import { MockFondations, MockRecherche, MockServeur, MockVueListe, MockVues } from "./maquettes-liste";
import { MockDensite, MockGroupees, MockMaJournee, MockPalette } from "./maquettes-usages";

/** Proposition « Centaines de tâches » (étude du 2026-11-27, partie A). Développement uniquement. */
export const SLUG = "centaines-de-taches";
export const TITLE = "Centaines de tâches";

const SHORT: Record<string, string> = { A: "Fondations", B: "Liste serveur", C: "Recherche", D: "Vue Liste", E: "Vues enregistrées", F: "Ma journée", G: "Ctrl+K", H: "Actions groupées", I: "Densité et priorité" };

export const PROPOSALS: Proposal[] = [
  {
    id: "A", code: "A3", order: 1, recommended: true, cost: "S", lot: "v0.20.0 · fondations",
    title: "Fondations : plus de liste coupée en silence",
    problem: "Au-delà de 2 000 tâches (500 pour les seules ouvertes), le serveur coupe la liste sans le dire ; un lien vers une tâche hors de la liste ne s'ouvre pas.",
    what: [
      "Bandeau « Liste tronquée : N affichées sur M » quand la limite est atteinte (en-tête renvoyé par le serveur).",
      "GET /api/tasks/:id : une tâche s'ouvre seule depuis un rappel, une notification ou un lien.",
      "Étiquettes et rappels rattachés aux tâches par table d'index (Map) au lieu d'un parcours tâche par tâche : réponse plus rapide.",
    ],
    deps: "Aucune.",
    risks: "Faibles : pas de migration, comportement inchangé sous la limite.",
    Mock: MockFondations,
  },
  {
    id: "B", code: "A1", order: 2, recommended: true, cost: "L", lot: "v0.21.0 · liste et recherche serveur",
    title: "Liste filtrée, triée et paginée par le serveur",
    problem: "Aujourd'hui tout est chargé puis filtré dans le navigateur : lent au-delà de quelques centaines de tâches, et la limite cache des tâches.",
    what: [
      "GET /api/tasks/liste : statut, échéance, personne, calendrier, étiquettes, importantes, archives, tri sur liste blanche, 100 au plus par page.",
      "Pagination par curseur (« Afficher plus »), total compté jusqu'à un plafond ; droits de lecture appliqués dans la requête SQL.",
      "Le tableau de bord et les pages de tâches ne chargent plus « tout ».",
    ],
    deps: "A (même code de lecture des tâches).",
    risks: "Moyens : réécriture de la lecture des tâches ; tests de droits à reprendre ligne à ligne (aucune fuite entre équipes).",
    Mock: MockServeur,
  },
  {
    id: "C", code: "A2 + A13", order: 3, recommended: true, cost: "M", lot: "v0.21.0 · liste et recherche serveur",
    title: "Recherche plein texte (FTS5), archives comprises",
    problem: "La recherche ne voit que les tâches chargées dans la page, pas les archives, et compare des morceaux de texte sans classement.",
    what: [
      "Index SQLite FTS5 (titre, notes, étiquettes), insensible aux accents, recherche par début de mot (« fact » trouve « facture »).",
      "La saisie est découpée en mots par le serveur, jamais injectée telle quelle dans la requête ; résultats classés par pertinence.",
      "Même recherche pour « Caler une tâche » (agenda) et les Archives.",
    ],
    deps: "B (même route de liste) ; migration additive (table et déclencheurs).",
    risks: "Moyens : index à construire à la mise à jour sur les grosses bases (quelques secondes) ; droits sur les étiquettes à garder dans la requête.",
    Mock: MockRecherche,
  },
  {
    id: "D", code: "A5 + A4 + A6", order: 4, cost: "M", lot: "v0.22.0 · vue Liste",
    title: "Vue Liste dense, filtres en puces dans l'adresse",
    problem: "Le tableau en colonnes est lisible jusqu'à quelques dizaines de cartes ; au-delà, il faut une liste qu'on trie et regroupe.",
    what: [
      "Bascule Tableau / Liste ; tri par en-tête de colonne ; regroupement par statut, échéance, étiquette ou calendrier.",
      "Filtres en puces retirables, gardés dans l'adresse (lien partageable, retour arrière du navigateur).",
      "Portée « Toutes mes tâches » (personnelles et équipes) en plus de chaque calendrier. Pas de défilement virtualisé : 100 lignes par page suffisent.",
    ],
    deps: "B.",
    risks: "Faibles : affichage seulement ; attention à l'accessibilité du tableau (en-têtes, aria-sort).",
    Mock: MockVueListe,
  },
  {
    id: "E", code: "A8", order: 5, cost: "M", lot: "v0.23.0 · vues et Ma journée",
    title: "Vues enregistrées",
    problem: "Les mêmes combinaisons de filtres reviennent chaque jour (« mes urgences », « compta en retard ») et se refont à la main.",
    what: [
      "Enregistrer les filtres courants sous un nom, 20 vues au plus par personne, rangées dans le menu.",
      "Vues stockées par le serveur (JSON revalidé à chaque lecture : un filtre devenu invalide est ignoré, pas exécuté).",
      "Suppression avec « Annuler l'action ».",
    ],
    deps: "B et D (filtres décrits dans l'adresse).",
    risks: "Faibles : nouvelle table, migration additive.",
    Mock: MockVues,
  },
  {
    id: "F", code: "A9", order: 6, cost: "S-M", lot: "v0.23.0 · vues et Ma journée",
    title: "« Ma journée » : la liste du jour",
    problem: "Avec des centaines de tâches, il manque une courte liste de ce qu'on fait aujourd'hui, choisie par soi.",
    what: [
      "Épingler des tâches pour aujourd'hui ; suggestions : en retard, échéance proche, prévues aujourd'hui, en cours.",
      "Progression et temps restant estimé ; la liste repart à zéro chaque nuit, les tâches non faites sont reproposées.",
      "Rien ne change pour les autres personnes (épingle personnelle).",
    ],
    deps: "A (ouvrir une tâche seule). Indépendant de B, mais profite de la recherche serveur.",
    risks: "Faibles : une table d'épingles par jour ; fuseau horaire à traiter côté serveur.",
    Mock: MockMaJournee,
  },
  {
    id: "G", code: "A10", order: 7, cost: "M", lot: "v0.24.0 · clavier",
    title: "Palette Ctrl+K et raccourcis clavier",
    problem: "Atteindre une tâche ou une page demande plusieurs clics ; les habitués du clavier n'ont que « ? ».",
    what: [
      "Ctrl+K : chercher une commande ou une tâche, flèches et Entrée.",
      "Raccourcis d'une touche (N, J, K, /) désactivables dans Compte, comme l'exige le critère WCAG 2.1.4.",
      "Aucun raccourci actif pendant la saisie dans un champ.",
    ],
    deps: "C pour chercher dans les tâches (les commandes seules n'en dépendent pas).",
    risks: "Faibles : conflits possibles avec des raccourcis du navigateur ou de lecteurs d'écran, d'où le réglage.",
    Mock: MockPalette,
  },
  {
    id: "H", code: "A11", order: 8, cost: "L", lot: "v0.25.0 · actions groupées",
    title: "Actions groupées",
    problem: "Ranger ou archiver cinquante tâches se fait une par une.",
    what: [
      "Cases à cocher, Maj+clic pour une plage, « Tout sélectionner » sur la page affichée.",
      "Déplacer, archiver, supprimer (avec confirmation) ; droits revérifiés tâche par tâche, refus comptés et expliqués.",
      "« Annuler l'action » remet chaque tâche dans son état précédent ; une seule entrée au journal par action.",
    ],
    deps: "B et D.",
    risks: "Élevés : erreurs de masse, annulation partielle si des droits ont changé entre-temps, temps réel à émettre une fois par lot.",
    Mock: MockGroupees,
  },
  {
    id: "I", code: "A12 + A14 à A16", order: 9, cost: "S-M", lot: "v0.26.0 · densité et priorités",
    title: "Densité compacte et priorité à 4 niveaux",
    problem: "Les cartes prennent de la place ; « Importante » (oui ou non) ne suffit pas pour trier des centaines de tâches.",
    what: [
      "Réglage « Compact » dans Compte : cartes resserrées, notes et pastilles masquées.",
      "Priorité de 1 (urgente) à 4 (basse) ; les tâches « Importante » existantes deviennent P1, les autres P3.",
      "Tableau de bord limité aux prochains jours ; temps réel qui ne relit que la première page.",
    ],
    deps: "Aucune pour la densité ; migration additive pour la priorité (le champ « Importante » reste lu par les anciennes versions).",
    risks: "Moyens pour la priorité : export, filtres, tri et agenda à adapter ensemble.",
    Mock: MockDensite,
  },
];

export default function CentainesDeTaches() {
  const { answers, set } = useAnswers(SLUG);
  return (
    <>
      <PageHeader title={TITLE}
        intro={`Neuf propositions pour travailler confortablement avec des centaines de tâches. Chaque maquette utilise ${fakeTasks().length} tâches fictives générées dans le navigateur. Donnez votre décision sur chacune ; elle reste dans ce navigateur, puis copiez votre réponse en bas de page.`} />
      <nav aria-label="Propositions" className="mb-6 flex flex-wrap gap-2">
        {PROPOSALS.map((p) => (
          <a key={p.id} href={`#proposition-${p.id}`} className="btn-secondary h-8 px-3 text-sm">{p.id} · {SHORT[p.id]}{p.recommended ? " (recommandée)" : ""}</a>
        ))}
      </nav>
      <p className="mb-6 max-w-3xl text-ink-2">
        Ordre conseillé par l'étude : A, puis le lot notifications (autre page), puis B et C ensemble, puis le reste dans l'ordre des lettres.
        Les versions sont indicatives.
      </p>
      <div className="space-y-6">
        {PROPOSALS.map((p) => <ProposalSection key={p.id} p={p} answer={answers[p.id]} onAnswer={(patch) => set(p.id, patch)} />)}
        <Summary title={TITLE} proposals={PROPOSALS} answers={answers} />
      </div>
    </>
  );
}
