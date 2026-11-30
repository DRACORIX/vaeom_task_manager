import { ArrowLeft, ArrowRight, FlaskConical } from "lucide-react";
import { type ComponentType, type ReactNode, Suspense, lazy } from "react";
import { Link, Route, Routes, useParams } from "react-router";
import { PageHeader } from "../components/Form";
import { Brand } from "../components/Halftone";
import { Skeleton } from "../components/Skeleton";

/**
 * Pages de propositions : maquettes interactives pour valider un design avant de le développer.
 * DÉVELOPPEMENT UNIQUEMENT : main.tsx ne déclare la route /propositions/* que si import.meta.env.DEV,
 * par un import dynamique ; le build de production ne contient donc aucun de ces fichiers (test : propositions.test.tsx).
 * Ajouter une page : un fichier `<slug>.tsx` exportant `default`, puis une entrée dans REGISTRY.
 */
export type Entry = { slug: string; title: string; summary: string; date: string; Page: ComponentType };

export const REGISTRY: Entry[] = [
  {
    slug: "centaines-de-taches",
    title: "Centaines de tâches",
    summary: "Recherche, filtres et pagination côté serveur, vue Liste, vues enregistrées, « Ma journée », palette Ctrl+K, actions groupées.",
    date: "2026-11-30",
    Page: lazy(() => import("./centaines-de-taches")),
  },
  {
    slug: "certificats-ad-cs",
    title: "Certificats : demande à l'AD CS",
    summary: "Assistant pas à pas (demande, transmission à l'AD CS, dépôt reconnu, installation), surveillance et alertes, correctif du mode interne. ADR-010.",
    date: "2026-11-30",
    Page: lazy(() => import("./certificats-ad-cs")),
  },
];

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b hairline bg-surface/75 px-6 py-4 md:px-10">
        <Brand />
        <p className="inline-flex items-center gap-2 rounded-md bg-surface-2 px-2.5 py-1 text-sm text-ink-2">
          <FlaskConical aria-hidden className="size-4" strokeWidth={1.5} />Propositions · développement uniquement, absent de la version installée
        </p>
      </header>
      <main className="enter mx-auto w-full max-w-[90rem] px-6 py-8 md:px-10">{children}</main>
    </div>
  );
}

function List() {
  return (
    <>
      <PageHeader title="Propositions" intro="Maquettes à valider avant tout développement. Chaque page présente les options, une maquette avec des données fictives et un choix à donner." />
      <ul className="grid gap-4 md:grid-cols-2">
        {REGISTRY.map((e) => (
          <li key={e.slug} className="card space-y-2">
            <p className="meta">{new Date(`${e.date}T12:00:00Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}</p>
            <h2>{e.title}</h2>
            <p className="text-ink-2">{e.summary}</p>
            <Link to={e.slug} className="btn-secondary mt-2"><ArrowRight aria-hidden />Ouvrir les propositions</Link>
          </li>
        ))}
      </ul>
    </>
  );
}

function One() {
  const { slug } = useParams();
  const e = REGISTRY.find((x) => x.slug === slug);
  return (
    <>
      <Link to="/propositions" className="btn-ghost mb-4 -ml-3"><ArrowLeft aria-hidden />Toutes les propositions</Link>
      {e ? (
        <Suspense fallback={<Skeleton variant="page" />}><e.Page /></Suspense>
      ) : (
        <p role="alert" className="text-ink-2">Aucune proposition à cette adresse.</p>
      )}
    </>
  );
}

export default function Propositions() {
  return (
    <Shell>
      <Routes>
        <Route index element={<List />} />
        <Route path=":slug" element={<One />} />
      </Routes>
    </Shell>
  );
}
