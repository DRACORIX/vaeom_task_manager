import { PageHeader } from "../components/Form";
import { type Proposal, ProposalSection, Summary, useAnswers } from "./kit";
import { MockAutorite, MockDemande, MockDepot, MockInterne, MockSuivi } from "./maquettes-certificats";

/** Proposition « Certificats : demande à l'AD CS » (ADR-010, proposée le 2026-11-30). Développement uniquement. */
export const SLUG = "certificats-ad-cs";
export const TITLE = "Certificats : demande à l'AD CS";

const SHORT: Record<string, string> = { A: "Mode interne", B: "Créer et transmettre", C: "Déposer et installer", D: "Surveillance", E: "Autorité de l'entreprise" };

export const PROPOSALS: Proposal[] = [
  {
    id: "A", code: "ADR-010 § 7", order: 1, recommended: true, cost: "S", lot: "certificats 1 · correctif d'affichage",
    title: "Mode interne : plus de fausse alerte",
    problem: "En mode « certificat interne (autorité de Caddy) », la page affiche « 0 jours restants » en rouge et un « Sujet » vide, alors que Caddy renouvelle ce certificat de 12 heures tout seul.",
    what: [
      "Mention « Renouvelé automatiquement » et « Aucune action nécessaire » ; aucun compte à rebours ni couleur d'alerte dans ce mode (ni pour Let's Encrypt).",
      "Ligne « Sujet » masquée quand elle est vide ; durée en heures sous 2 jours ; validité de l'autorité racine de Caddy affichée (c'est elle qu'on installe sur les postes).",
      "Le rouge reste réservé au certificat fourni sous 30 jours, toujours avec une icône et un mot.",
    ],
    deps: "Aucune : affichage seulement, livrable seul.",
    risks: "Faibles. Une alerte reste prévue si le certificat présenté est réellement expiré (renouvellement en échec).",
    Mock: MockInterne,
  },
  {
    id: "B", code: "ADR-010 § 1 à 3, 8", order: 2, recommended: true, cost: "L", lot: "certificats 2 · demande à l'AD CS",
    title: "Assistant, étapes 1 et 2 : créer la demande et la transmettre",
    problem: "Aujourd'hui la demande se fait en SSH avec openssl (INSTALLATION § 6 ter) ; on ne sait pas quel fichier envoyer, quel modèle choisir, ni quel format rapporter.",
    what: [
      "Le serveur (composant root) crée la clé et la demande : nom et noms couverts tirés de l'installation, jamais saisis ; seul choix : le type de clé (RSA 3072 par défaut).",
      "La clé reste dans une zone root que l'application ne peut pas lire ; une seule demande à la fois, expirée après 30 jours, annulable.",
      "Étape 2 très guidée : fichier .csr à télécharger ou texte à copier, trois façons de le transmettre (page /certsrv pas à pas, commande certreq avec le modèle imposé, message prêt pour l'administrateur de l'AD), et ce qu'il faut rapporter.",
    ],
    deps: "ADR-010 validée ; composant root étendu (DEPLOY_VERSION 3 : « sudo bash install.sh » à relancer une fois).",
    risks: "Moyens : plus de code root (création de clé, encodeur DER de la demande) ; acceptation par le modèle « Serveur Web » à vérifier sur une vraie AD CS.",
    Mock: MockDemande,
  },
  {
    id: "C", code: "ADR-010 § 4 à 6, 9", order: 3, recommended: true, cost: "M", lot: "certificats 2 · demande à l'AD CS",
    title: "Assistant, étapes 3 et 4 : déposer le certificat reçu, vérifier, installer",
    problem: "On confond facilement la demande, le certificat, la chaîne et la clé, ou on dépose un certificat émis avec le mauvais modèle ou pour une autre demande.",
    what: [
      "Le fichier déposé est reconnu à son contenu et le verdict est écrit en clair : certificat attendu, chaîne .p7b acceptée, « ceci est votre demande », « ceci est une clé privée : ne l'envoyez jamais », mauvaise clé, mauvais modèle.",
      "Formats acceptés : Base 64 (.cer, .crt), DER binaire (.cer), chaîne PKCS#7 (.p7b), convertis automatiquement ; 64 Kio au plus. Aucune clé à fournir : le serveur a déjà la sienne.",
      "Vérifications listées une à une, puis installation et retour arrière automatique de l'ADR-008 (confirmation si on quitte le mode interne).",
    ],
    deps: "B (demande en attente, clé côté root).",
    risks: "Moyens : lecteur DER / PKCS#7 à écrire sans dépendance (dans l'application sans privilège, recommandé) ; messages d'erreur à garder exacts.",
    Mock: MockDepot,
  },
  {
    id: "D", code: "ADR-010 § 7, 11", order: 4, cost: "M", lot: "certificats 3 · surveillance",
    title: "Surveillance : fichiers, validité, alertes à 30, 14 et 7 jours",
    problem: "Rien ne prévient avant l'expiration d'un certificat fourni ; on ne voit pas quels fichiers existent sur le serveur ni s'il reste une demande en attente.",
    what: [
      "Panneau de suivi : certificat en service, demande en attente (âge, expiration), fichiers avec badge de type et barre de validité ; la clé n'est jamais téléchargeable.",
      "Relevé quotidien par le serveur ; alertes calculées par le serveur à 30, 14 et 7 jours, inscrites au journal une seule fois par seuil.",
      "Bandeau sur le tableau de bord des administrateurs seulement, avec « Renouveler » qui ouvre l'assistant.",
    ],
    deps: "A (mêmes règles d'affichage) ; minuterie root quotidienne (même relance d'install.sh que B).",
    risks: "Faibles : un relevé en retard (serveur éteint) décale une alerte ; jamais d'alerte pour les modes renouvelés seuls.",
    Mock: MockSuivi,
  },
  {
    id: "E", code: "ADR-010 § 6", order: 5, cost: "S-M", lot: "certificats 2 · demande à l'AD CS",
    title: "Autorité de l'entreprise enregistrée une fois",
    problem: "Si l'AD CS ne rend que le certificat (.cer), la chaîne est incomplète ; les appareils hors domaine n'ont pas l'autorité.",
    what: [
      "Déposer une fois l'autorité racine (ou la reprendre d'un .p7b) : un certificat seul suffit ensuite, la chaîne est reconstruite par le serveur depuis les certificats.",
      "Action à part, avec sa propre confirmation : l'empreinte complète est affichée, à comparer avec celle de l'administrateur de l'AD ; ajout inscrit au journal ; 5 autorités au plus, CA:TRUE et keyCertSign revérifiés par le serveur.",
      "Téléchargement de l'autorité (.crt) avec son empreinte, pour les postes hors domaine. Jamais ajoutée au magasin de confiance d'Ubuntu ; jamais de téléchargement réseau (AIA) par le serveur.",
    ],
    deps: "C.",
    risks: "Moyens : une application compromise pourrait enregistrer sa propre autorité et faire installer un certificat non reconnu (déni de service, sans vol de clé) ; d'où la confirmation, le journal, l'empreinte affichée et la confirmation d'un changement d'émetteur.",
    Mock: MockAutorite,
  },
];

export default function CertificatsAdCs() {
  const { answers, set } = useAnswers(SLUG);
  return (
    <>
      <PageHeader title={TITLE}
        intro="Tout faire depuis l'interface, même sans rien connaître aux certificats : créer la demande, la faire signer par l'autorité de l'AD, déposer le fichier rendu, puis surveiller la validité. Les maquettes utilisent des données fictives (adresse taches.exemple.local). Donnez votre décision sur chaque proposition, puis copiez votre réponse en bas de page." />
      <nav aria-label="Propositions" className="mb-6 flex flex-wrap gap-2">
        {PROPOSALS.map((p) => (
          <a key={p.id} href={`#proposition-${p.id}`} className="btn-secondary h-8 px-3 text-sm">{p.id} · {SHORT[p.id]}{p.recommended ? " (recommandée)" : ""}</a>
        ))}
      </nav>
      <p className="mb-6 max-w-3xl text-ink-2">
        Décisions techniques détaillées et questions ouvertes : ADR-010 (docs/adr/010-demande-de-certificat-ad-cs.md), acceptée le 2026-11-30 ; A, B, C et E sont implémentées (page Administration → Certificat), D viendra au lot suivant.
        Ordre conseillé : A seul tout de suite, puis B, C et E ensemble, puis D.
      </p>
      <div className="space-y-6">
        {PROPOSALS.map((p) => <ProposalSection key={p.id} p={p} answer={answers[p.id]} onAnswer={(patch) => set(p.id, patch)} />)}
        <Summary title={TITLE} proposals={PROPOSALS} answers={answers} note="Lots indicatifs, numérotés dans l'ordre conseillé ; versions à fixer au moment du développement." />
      </div>
    </>
  );
}
