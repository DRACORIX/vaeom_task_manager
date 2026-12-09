import type { Label, Task } from "@vaeom/shared";
import { Search, X } from "lucide-react";
import { type ReactNode, useId } from "react";
import { plannedMinutes } from "../lib/planning";

/** Durée d'une tâche : ses créneaux s'il en a (la somme, pas l'enveloppe : ADR-011), sinon sa durée estimée (0 si rien). */
export const durationOf = (t: Task) => plannedMinutes(t);

const SORTS = [
  { id: "importance", label: "Importance" },
  { id: "date", label: "Date" },
  { id: "duree", label: "Durée" },
  { id: "etiquette", label: "Étiquette" },
] as const;
export type Sort = (typeof SORTS)[number]["id"];
const when = (t: Task) => `${t.date ?? "9999"}${t.startTime ?? ""}`;
export const SORTERS: Record<Sort, (a: Task, b: Task) => number> = {
  importance: (a, b) => Number(b.important) - Number(a.important) || when(a).localeCompare(when(b)),
  date: (a, b) => when(a).localeCompare(when(b)),
  duree: (a, b) => durationOf(b) - durationOf(a) || when(a).localeCompare(when(b)),
  etiquette: (a, b) => (a.labels[0]?.name ?? "￿").localeCompare(b.labels[0]?.name ?? "￿", "fr") || when(a).localeCompare(when(b)),
};

/** Tri mémorisé dans ce navigateur (clé propre à chaque page) ; valeur inconnue ou stockage indisponible : importance. */
export function storedSort(key: string): Sort {
  try {
    const v = localStorage.getItem(key);
    return SORTS.some((x) => x.id === v) ? (v as Sort) : "importance";
  } catch {
    return "importance";
  }
}
export function keepSort(key: string, v: Sort) {
  try {
    localStorage.setItem(key, v);
  } catch {
    /* stockage indisponible : choix non mémorisé */
  }
}

/** Filtre « Catégorie » : "toutes", "sans" (aucune étiquette) ou l'identifiant d'une étiquette. */
export const matchesLabel = (t: Task, label: string) =>
  label === "toutes" || (label === "sans" ? t.labels.length === 0 : t.labels.some((l) => String(l.id) === label));

/** Minuscules sans accents : « Été » et « ete » se valent. */
export const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/**
 * Recherche en texte brut (jamais interprétée comme une expression régulière), insensible à la casse et aux accents,
 * dans le titre, les notes et le nom des étiquettes. Plusieurs mots : chacun doit apparaître quelque part.
 */
export function matchesSearch(t: Task, query: string) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const hay = fold([t.title, t.description, ...t.labels.map((l) => l.name)].join("\n"));
  return words.every((w) => hay.includes(w));
}

/**
 * Filtres rapides de liste de tâches, partagés par le tableau de bord et les pages de tâches : tri et catégorie
 * (étiquette) pour le tableau de bord ; si `onSearch` est fourni, une recherche, sur la liste déjà chargée. Les pages de
 * tâches n'ont pas de « Catégorie » (« Sans étiquette » et les étiquettes sont des critères de leurs filtres enregistrés)
 * et passent leur propre tri, calculé par le serveur, dans `children` (TaskListControls.tsx).
 */
export function TaskFilters({ sort, onSort, label, onLabel, labels = [], search, onSearch, searchLabel = "Rechercher une tâche", className = "", children }: {
  sort?: Sort; onSort?: (s: Sort) => void; label?: string; onLabel?: (l: string) => void; labels?: Label[];
  search?: string; onSearch?: (q: string) => void; searchLabel?: string; className?: string; children?: ReactNode;
}) {
  const id = useId();
  return (
    <div className={`flex flex-wrap items-center gap-2 text-sm text-ink-2 ${className}`}>
      {onSearch && (
        <div role="search" className="relative w-full sm:w-72">
          <label htmlFor={`${id}-q`} className="sr-only">{searchLabel}</label>
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-ink-3" strokeWidth={1.75} />
          <input id={`${id}-q`} type="search" className="input h-9 pr-8 pl-8" placeholder="Rechercher (titre, notes, étiquettes)" maxLength={200} autoComplete="off"
            value={search ?? ""} onChange={(e) => onSearch(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape" && search) { e.preventDefault(); onSearch(""); } }} />
          {search && (
            <button type="button" className="btn-icon absolute top-1/2 right-1 h-7 w-7 -translate-y-1/2" aria-label="Effacer la recherche" title="Effacer la recherche" onClick={() => onSearch("")}>
              <X aria-hidden />
            </button>
          )}
        </div>
      )}
      {sort && onSort && (
        <label className="flex items-center gap-1.5">Trier par
          <select className={`input w-auto py-0 text-sm ${onSearch ? "h-9" : "h-7"}`} value={sort} onChange={(e) => onSort(e.target.value as Sort)}>
            {SORTS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </select>
        </label>
      )}
      {onLabel && (
        <label className="flex items-center gap-1.5">Catégorie
          <select className={`input w-auto max-w-44 py-0 text-sm ${onSearch ? "h-9" : "h-7"}`} value={label ?? "toutes"} onChange={(e) => onLabel(e.target.value)}>
            <option value="toutes">Toutes</option>
            {labels.map((l) => <option key={l.id} value={String(l.id)}>{l.name}</option>)}
            <option value="sans">Sans étiquette</option>
          </select>
        </label>
      )}
      {children}
    </div>
  );
}
