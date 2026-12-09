import {
  type IgnoreToken, type Label, TASK_FILTER_NAME_MAX, TASK_PERIODS, TASK_SORTS, TASK_STATES, type Task, type TaskFilter, type TaskFilterCriteria, type TaskSort, naturalDir,
} from "@vaeom/shared";
import { useInfiniteQuery } from "@tanstack/react-query";
import { ArrowDownWideNarrow, ArrowUpNarrowWide, Check, ChevronDown, Filter, Pencil, Plus, RotateCcw, Search, Star, Trash2, TriangleAlert, X } from "lucide-react";
import { type FormEvent, type KeyboardEvent, type MouseEvent, useEffect, useId, useRef, useState } from "react";
import { api } from "../api";
import { ErrorText } from "./Form";
import { LabelBadge } from "./LabelBadge";
import { fold } from "./TaskFilters";

/*
 * Liste des tâches : tri (calculé par le serveur, mémorisé par compte), filtres enregistrés (puces), critères du filtre
 * actif en pastilles retirables et dépliage d'une série compactée. Chaque filtre appartient à un environnement (« Mes
 * tâches » ou une équipe) et ne cite que ses étiquettes. Le serveur revérifie tout : ces contrôles ne font que choisir
 * ce qu'on lui demande.
 */

/** Menu « Trier par » et bouton de sens. Changer de critère reprend son sens naturel (la plus récente en haut…). */
export function SortMenu({ value, onChange, className = "" }: { value: TaskSort; onChange: (s: TaskSort) => void; className?: string }) {
  const asc = value.dir === "asc";
  const label = TASK_SORTS.find((s) => s.id === value.by)?.label ?? "";
  return (
    <span className={`flex items-center gap-1 ${className}`}>
      <label className="flex items-center gap-1.5">Trier par
        <select className="input h-9 w-auto py-0 text-sm" value={value.by} onChange={(e) => {
          const by = e.target.value as TaskSort["by"];
          onChange({ by, dir: naturalDir(by) });
        }}>
          {TASK_SORTS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select>
      </label>
      <button type="button" className="btn-icon h-9 w-9" aria-label={`Inverser le sens du tri (${label}, ${asc ? "croissant" : "décroissant"})`}
        title={asc ? "Ordre croissant : cliquer pour inverser" : "Ordre décroissant : cliquer pour inverser"} onClick={() => onChange({ ...value, dir: asc ? "desc" : "asc" })}>
        {asc ? <ArrowUpNarrowWide aria-hidden /> : <ArrowDownWideNarrow aria-hidden />}
      </button>
    </span>
  );
}

/** Le filtre appartient à cet environnement : « Mes tâches » (sans équipe) ou l'équipe de la page. Jamais ailleurs. */
export const inEnvironment = (f: TaskFilter, teamId?: number) => (f.teamId ?? null) === (teamId ?? null);

const labelName = (labels: Label[], id: number) => labels.find((l) => l.id === id)?.name ?? "étiquette";
const labelOf = (labels: Label[], id: number) => labels.find((l) => l.id === id);

/** Critère du filtre actif, retirable pour cette fois (jeton envoyé au serveur dans « ignorer »). */
export type Pill = { token: IgnoreToken; label: string };
export function pillsOf(c: TaskFilterCriteria, labels: Label[]): Pill[] {
  const out: Pill[] = [];
  if (c.period) out.push({ token: "periode", label: TASK_PERIODS.find((p) => p.id === c.period)!.label });
  if (c.states.length) out.push({ token: "etats", label: c.states.map((s) => TASK_STATES.find((x) => x.id === s)!.label).join(" ou ") });
  if (c.importantOnly) out.push({ token: "importantes", label: "Importantes seulement" });
  if (c.noLabel) out.push({ token: "sans_etiquette", label: "Sans étiquette" });
  for (const l of c.onlyLabels) out.push({ token: `e${l}`, label: `Seulement « ${labelName(labels, l)} »` });
  for (const l of c.hideLabels) out.push({ token: `e${l}`, label: `Sans « ${labelName(labels, l)} »` });
  return out;
}

/** Résumé lisible d'un filtre (infobulle, lecteur d'écran). */
export function describeFilter(f: TaskFilter, labels: Label[]): string {
  const c = f.criteria;
  const parts = pillsOf(c, labels).map((p) => p.label);
  if (c.sort) parts.push(`tri : ${TASK_SORTS.find((s) => s.id === c.sort!.by)!.label}`);
  if (c.everyOccurrence) parts.push("chaque occurrence");
  const warn = [f.ignored.labels ? `${f.ignored.labels} étiquette(s) supprimée(s) ou invisible(s), ignorée(s)` : "", f.ignored.team ? "équipe quittée, ignorée" : ""].filter(Boolean);
  return [parts.join(", ") || "aucun critère", ...warn].join(" · ");
}

/**
 * Filtres enregistrés en puces : un clic l'applique (ou le retire) ; sur la puce active : modifier, supprimer, retirer.
 * Puis les critères du filtre actif en pastilles : la croix retire ce critère pour cette fois, sans toucher au filtre.
 */
export function SavedFilters({ filters, active, labels, pills, onPick, onAdd, onEdit, onDelete, onDropPill, onRestorePills, dropped }: {
  filters: TaskFilter[]; active: number | null; labels: Label[]; pills: Pill[]; dropped: number;
  onPick: (id: number | null) => void; onAdd: () => void; onEdit: (f: TaskFilter) => void; onDelete: (f: TaskFilter) => void;
  onDropPill: (t: IgnoreToken) => void; onRestorePills: () => void;
}) {
  return (
    <div className="mb-3 space-y-2 text-sm">
      <div role="group" aria-label="Filtres enregistrés" className="flex flex-wrap items-center gap-2">
        <Filter aria-hidden className="size-4 text-ink-3" strokeWidth={1.75} />
        {filters.map((f) => {
          const on = f.id === active;
          const warn = f.ignored.labels > 0 || f.ignored.team;
          return (
            <span key={f.id} className={`flex items-center rounded-full border ${on ? "border-accent bg-accent-soft/40 text-ink" : "hairline bg-surface text-ink-2"}`}>
              <button type="button" className="flex h-8 items-center gap-1.5 rounded-full px-3" aria-pressed={on} title={describeFilter(f, labels)} onClick={() => onPick(on ? null : f.id)}>
                {f.isDefault && <Star aria-label="Filtre par défaut" className="size-3.5" strokeWidth={1.75} />}
                {warn && <TriangleAlert aria-label="Une partie du filtre est ignorée" className="size-3.5 text-danger" strokeWidth={1.75} />}
                {f.name}
              </button>
              {on && (
                <>
                  <button type="button" className="btn-icon h-7 w-7" aria-label={`Modifier le filtre « ${f.name} »`} title="Modifier le filtre" onClick={() => onEdit(f)}><Pencil aria-hidden /></button>
                  <button type="button" className="btn-icon h-7 w-7 hover:text-danger" aria-label={`Supprimer le filtre « ${f.name} »`} title="Supprimer le filtre" onClick={() => onDelete(f)}><Trash2 aria-hidden /></button>
                  <button type="button" className="btn-icon mr-1 h-7 w-7" aria-label={`Retirer le filtre « ${f.name} »`} title="Retirer ce filtre (il reste enregistré)" onClick={() => onPick(null)}><X aria-hidden /></button>
                </>
              )}
            </span>
          );
        })}
        <button type="button" className="btn-ghost h-8 px-2.5 text-sm" onClick={onAdd}><Plus aria-hidden />Ajouter un filtre</button>
      </div>
      {(pills.length > 0 || dropped > 0) && (
        <ul aria-label="Critères du filtre actif" className="flex flex-wrap items-center gap-1.5 pl-6">
          {pills.map((p) => (
            <li key={p.token} className="flex h-7 items-center gap-0.5 rounded-full border hairline bg-surface-2/60 pr-0.5 pl-2.5 text-xs text-ink-2">
              {p.label}
              <button type="button" className="btn-icon h-6 w-6" aria-label={`Retirer « ${p.label} » pour cette fois`} title="Retirer ce critère pour cette fois (le filtre enregistré ne change pas)" onClick={() => onDropPill(p.token)}>
                <X aria-hidden />
              </button>
            </li>
          ))}
          {dropped > 0 && (
            <li><button type="button" className="btn-ghost h-7 px-2 text-xs" onClick={onRestorePills}><RotateCcw aria-hidden />Rétablir le filtre complet</button></li>
          )}
        </ul>
      )}
    </div>
  );
}

const EMPTY: TaskFilterCriteria = { hideLabels: [], onlyLabels: [], noLabel: false, period: null, states: [], teamId: null, importantOnly: false, sort: null, everyOccurrence: false };
/** Saisie du formulaire, gardée comme brouillon si la fenêtre est fermée sans enregistrer (clic à côté, Échap). */
export type FilterDraft = { name: string; criteria: TaskFilterCriteria; isDefault: boolean };
/** Suggestions affichées au plus : la saisie précise la recherche (utilisable avec des centaines d'étiquettes). */
export const LABEL_SUGGESTIONS = 20;

/**
 * Choisir une étiquette : champ de recherche avec suggestions (combobox ARIA, flèches, Entrée, Échap), au plus
 * LABEL_SUGGESTIONS, filtrées par la saisie (sans accents ni majuscules). `labels` : celles de l'environnement seulement.
 */
export function LabelCombobox({ labels, exclude, onPick }: { labels: Label[]; exclude: number[]; onPick: (l: Label) => void }) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const q = fold(query.trim());
  const matches = labels.filter((l) => !exclude.includes(l.id) && (!q || fold(l.name).includes(q)));
  const shown = matches.slice(0, LABEL_SUGGESTIONS);
  const at = Math.min(cursor, shown.length - 1);
  // Choisie : la liste se ferme (on voit tout de suite l'étiquette ajoutée en dessous), le focus reste dans le champ.
  const [picked, setPicked] = useState("");
  const choose = (l: Label) => { onPick(l); setQuery(""); setCursor(0); setOpen(false); setPicked(l.name); };
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return setOpen(true);
      const n = shown.length;
      if (n) setCursor((at + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
    } else if (e.key === "Enter") {
      // Jamais d'envoi du formulaire depuis ce champ : Entrée choisit la suggestion en surbrillance.
      e.preventDefault();
      if (open && at >= 0 && shown[at]) choose(shown[at]);
    } else if (e.key === "Escape" && open) {
      // Échap ferme d'abord les suggestions, pas la fenêtre.
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    }
  };
  const listId = `${id}-list`;
  const optId = (i: number) => `${id}-o${i}`;
  return (
    <div className="relative">
      <label htmlFor={`${id}-q`} className="mb-1 block">Choisir une étiquette</label>
      <div className="relative">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-ink-3" strokeWidth={1.75} />
        <input id={`${id}-q`} className="input h-9 pl-8" role="combobox" aria-autocomplete="list" aria-expanded={open && shown.length > 0} aria-controls={listId}
          aria-activedescendant={open && at >= 0 && shown[at] ? optId(at) : undefined} autoComplete="off" maxLength={60}
          placeholder={labels.length ? "Tapez pour chercher" : "Aucune étiquette ici"} disabled={!labels.length}
          value={query} onChange={(e) => { setQuery(e.target.value); setOpen(true); setCursor(0); }} onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onBlur={() => setOpen(false)} onKeyDown={key} />
      </div>
      <ul id={listId} role="listbox" aria-label="Étiquettes proposées" hidden={!open || !shown.length}
        className="mt-1 max-h-60 w-full overflow-y-auto rounded-lg border hairline bg-surface py-1 shadow-sm">
        {shown.map((l, i) => (
          <li key={l.id} id={optId(i)} role="option" aria-selected={i === at} className={`cursor-pointer px-3 py-1.5 ${i === at ? "bg-accent-soft/50" : ""}`}
            onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setCursor(i)} onClick={() => choose(l)}>
            <LabelBadge label={l} />
          </li>
        ))}
      </ul>
      {open && matches.length > shown.length && (
        <p className="mt-1 text-xs text-ink-3" aria-live="polite">{matches.length - shown.length} autre(s) : précisez la saisie</p>
      )}
      <p className="sr-only" aria-live="polite">{picked ? `Étiquette « ${picked} » ajoutée au filtre` : ""}</p>
      {open && q && !matches.length && <p className="mt-1 text-xs text-ink-3" aria-live="polite">Aucune étiquette ne correspond</p>}
    </div>
  );
}

/**
 * Composer ou modifier un filtre nommé, dans un environnement (« Mes tâches » ou une équipe) : seules ses étiquettes sont
 * proposées (le serveur refuse toute autre). Le serveur valide tout (nom, bornes, critères) et calcule les dates.
 * Fermer en cliquant à côté ou avec Échap ne perd rien : la saisie est gardée comme brouillon (onDismiss) et reprise à la
 * prochaine ouverture. « Annuler » l'abandonne.
 */
export function FilterDialog({ initial, labels, envName, draft, onDismiss, onCancel, onSave, saving, error }: {
  initial?: TaskFilter; labels: Label[]; envName: string; draft?: FilterDraft;
  onDismiss: (draft: FilterDraft | null) => void; onCancel: () => void;
  onSave: (b: FilterDraft) => void; saving: boolean; error: unknown;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  // Ouverture modale (focus piégé dans la fenêtre) ; à la fermeture, quelle qu'en soit la voie (Échap, clic à côté,
  // Annuler, Enregistrer), le focus revient au bouton qui l'a ouverte (« Ajouter un filtre », crayon).
  // Lu au premier rendu : avant que le champ « Nom » (autoFocus) ne prenne le focus.
  const [origin] = useState(() => document.activeElement);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => {
      if (origin instanceof HTMLElement && origin.isConnected) origin.focus();
    };
  }, [origin]);
  const start: FilterDraft = { name: initial?.name ?? "", criteria: initial?.criteria ?? EMPTY, isDefault: initial?.isDefault ?? false };
  const [name, setName] = useState(draft?.name ?? start.name);
  const [c, setC] = useState<TaskFilterCriteria>(draft?.criteria ?? start.criteria);
  const [isDefault, setDefault] = useState(draft?.isDefault ?? start.isDefault);
  const [resumed, setResumed] = useState(!!draft);
  const set = (p: Partial<TaskFilterCriteria>) => setC((x) => ({ ...x, ...p }));
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const current: FilterDraft = { name, criteria: c, isDefault };
  const dirty = JSON.stringify(current) !== JSON.stringify(start);
  // Une seule sortie (Échap déclenche « cancel » puis, selon le navigateur, « close »).
  const done = useRef(false);
  const dismiss = () => {
    if (done.current) return;
    done.current = true;
    onDismiss(dirty ? current : null);
  };
  const pressed = useRef(false);
  const onDown = (e: MouseEvent<HTMLDialogElement>) => { pressed.current = e.target === e.currentTarget; };
  // Clic sur le fond (hors du contenu) : la cible est la fenêtre elle-même, le contenu la remplit entièrement.
  const onUp = (e: MouseEvent<HTMLDialogElement>) => { if (pressed.current && e.target === e.currentTarget) dismiss(); pressed.current = false; };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSave(current);
  };
  const chosen = [...c.onlyLabels.map((l) => ({ id: l, mode: "seulement" as const })), ...c.hideLabels.map((l) => ({ id: l, mode: "masquer" as const }))]
    .sort((a, b) => labelName(labels, a.id).localeCompare(labelName(labels, b.id), "fr"));
  const setMode = (l: number, mode: "masquer" | "seulement" | null) =>
    set({ hideLabels: c.hideLabels.filter((x) => x !== l).concat(mode === "masquer" ? [l] : []), onlyLabels: c.onlyLabels.filter((x) => x !== l).concat(mode === "seulement" ? [l] : []) });
  return (
    <dialog ref={ref} aria-labelledby={`${id}-t`} onCancel={(e) => { e.preventDefault(); dismiss(); }} onClose={dismiss} onMouseDown={onDown} onMouseUp={onUp}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(960px,calc(100vw-2rem))] overflow-hidden rounded-xl border hairline bg-surface p-0 text-ink shadow-xl backdrop:bg-ink/25 open:flex open:flex-col">
      <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
        <div className="border-b hairline px-6 pt-5 pb-3">
          <h2 id={`${id}-t`}>{initial ? "Modifier le filtre" : "Ajouter un filtre"}</h2>
          <p className="text-sm text-ink-3">Environnement : {envName}. Ce filtre ne s'applique qu'ici et ne propose que ses étiquettes.</p>
          {resumed && (
            <p role="status" className="mt-2 flex flex-wrap items-center gap-2 text-sm text-ink-2">
              Brouillon repris : votre saisie non enregistrée.
              <button type="button" className="btn-ghost h-7 px-2 text-sm" onClick={() => { setName(start.name); setC(start.criteria); setDefault(start.isDefault); setResumed(false); }}>
                <RotateCcw aria-hidden />Repartir de zéro
              </button>
            </p>
          )}
        </div>
        <div className="grid min-h-0 flex-1 gap-x-8 gap-y-4 overflow-y-auto px-6 py-4 text-sm lg:grid-cols-2">
          <div className="space-y-4">
            <label className="block">Nom du filtre
              <input className="input mt-1" required maxLength={TASK_FILTER_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex. : Sans les réunions" autoFocus />
            </label>
            <fieldset>
              <legend className="mb-1 font-medium">Période</legend>
              <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
                <label className="flex items-center gap-1.5"><input type="radio" name={`${id}-p`} className="accent-accent" checked={c.period === null} onChange={() => set({ period: null })} />Toutes les dates</label>
                {TASK_PERIODS.map((p) => (
                  <label key={p.id} className="flex items-center gap-1.5"><input type="radio" name={`${id}-p`} className="accent-accent" checked={c.period === p.id} onChange={() => set({ period: p.id })} />{p.label}</label>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend className="mb-1 font-medium">État (aucun coché : tous)</legend>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {TASK_STATES.map((s) => (
                  <label key={s.id} className="flex items-center gap-1.5"><input type="checkbox" className="accent-accent" checked={c.states.includes(s.id)} onChange={() => set({ states: toggle(c.states, s.id) })} />{s.label}</label>
                ))}
              </div>
            </fieldset>
            <div className="space-y-1">
              <label className="flex items-center gap-2"><input type="checkbox" className="accent-accent" checked={c.importantOnly} onChange={(e) => set({ importantOnly: e.target.checked })} />Importantes seulement</label>
              <label className="flex items-center gap-2"><input type="checkbox" className="accent-accent" checked={c.everyOccurrence} onChange={(e) => set({ everyOccurrence: e.target.checked })} />Afficher chaque occurrence des séries</label>
              <label className="flex items-center gap-2"><input type="checkbox" className="accent-accent" checked={isDefault} onChange={(e) => setDefault(e.target.checked)} />Appliquer ce filtre à l'ouverture de la liste</label>
            </div>
          </div>
          <div className="space-y-4">
            <fieldset>
              <legend className="mb-1 font-medium">Étiquettes</legend>
              <p className="mb-2 text-xs text-ink-3">« Exclure » cache les tâches qui portent l'étiquette ; « Garder uniquement » ne garde que celles qui portent l'une de ces étiquettes.</p>
              <LabelCombobox labels={labels} exclude={chosen.map((x) => x.id)} onPick={(l) => setMode(l.id, "masquer")} />
              {chosen.length > 0 && (
                <ul aria-label="Étiquettes choisies" className="mt-2 space-y-1.5">
                  {chosen.map(({ id: l, mode }) => {
                    const n = labelName(labels, l);
                    return (
                      <li key={l} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border hairline px-2.5 py-1.5">
                        <span className="min-w-0 flex-1">{labelOf(labels, l) ? <LabelBadge label={labelOf(labels, l)!} /> : <span className="font-medium">{n}</span>}</span>
                        <span role="radiogroup" aria-label={`Étiquette « ${n} »`} className="flex items-center gap-3">
                          <label className="flex items-center gap-1"><input type="radio" className="accent-accent" name={`${id}-l${l}`} checked={mode === "masquer"} onChange={() => setMode(l, "masquer")} />Exclure</label>
                          <label className="flex items-center gap-1" title={c.noLabel ? "Incompatible avec « Sans étiquette »" : undefined}>
                            <input type="radio" className="accent-accent" name={`${id}-l${l}`} checked={mode === "seulement"} disabled={c.noLabel} onChange={() => setMode(l, "seulement")} />Garder uniquement
                          </label>
                        </span>
                        <button type="button" className="btn-icon h-7 w-7" aria-label={`Retirer l'étiquette « ${n} » du filtre`} title="Retirer du filtre" onClick={() => setMode(l, null)}><X aria-hidden /></button>
                      </li>
                    );
                  })}
                </ul>
              )}
              <label className="mt-2 flex items-center gap-2" title={c.onlyLabels.length ? "Incompatible avec « Garder uniquement »" : undefined}>
                <input type="checkbox" className="accent-accent" checked={c.noLabel} disabled={c.onlyLabels.length > 0} onChange={(e) => set({ noLabel: e.target.checked })} />Sans étiquette (seulement les tâches sans aucune étiquette)
              </label>
            </fieldset>
            <label className="block">Trier les tâches de ce filtre par
              <span className="mt-0.5 block text-xs text-ink-3">Quand ce filtre est actif, la liste prend ce tri. Sinon, elle garde celui choisi dans « Trier par ».</span>
              <select className="input mt-1 h-9 py-0" value={c.sort ? `${c.sort.by}:${c.sort.dir}` : ""} onChange={(e) => {
                const [by, dir] = e.target.value.split(":") as [TaskSort["by"], TaskSort["dir"]];
                set({ sort: e.target.value ? { by, dir } : null });
              }}>
                <option value="">Ne pas changer le tri de la liste</option>
                {TASK_SORTS.flatMap((s) => [
                  <option key={`${s.id}:${s.dir}`} value={`${s.id}:${s.dir}`}>{s.label}</option>,
                  <option key={`${s.id}:inv`} value={`${s.id}:${s.dir === "asc" ? "desc" : "asc"}`}>{s.label} (inversé)</option>,
                ])}
              </select>
            </label>
          </div>
        </div>
        <div className="border-t hairline px-6 py-3">
          <ErrorText error={error} />
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-ghost" onClick={onCancel}><X aria-hidden />Annuler</button>
            <button className="btn-primary" disabled={saving}><Check aria-hidden />Enregistrer</button>
          </div>
        </div>
      </form>
    </dialog>
  );
}

/** Occurrences d'une série dépliée : chargées par le serveur, page par page (mêmes droits et filtres que la liste). */
export function SeriesOccurrences({ range, seriesId, onOpen }: { range: { team?: number; owner?: number; filtre?: number; ignorer?: string }; seriesId: number; onOpen: (t: Task) => void }) {
  const q = useInfiniteQuery({
    queryKey: ["tasks", "serie", seriesId, range],
    queryFn: ({ pageParam }) => api.seriesOccurrences(range, seriesId, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, all) => (last.more ? all.length : undefined),
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const when = (t: Task) => (t.date ? new Date(`${t.date}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }) : "sans date");
  return (
    <div className="mt-2 border-t hairline pt-2">
      <ErrorText error={q.error} />
      {q.isPending && <p className="text-xs text-ink-3">Chargement des occurrences…</p>}
      <ul className="max-h-64 space-y-0.5 overflow-y-auto text-sm" aria-label="Occurrences de la série">
        {items.map((t) => (
          <li key={t.id}>
            <button type="button" className="flex w-full items-center gap-2 rounded px-1 py-0.5 text-left hover:bg-surface-2" onClick={() => onOpen(t)}>
              <span className="w-24 shrink-0 text-xs text-ink-2 tabular-nums">{when(t)}</span>
              <span className={`min-w-0 flex-1 truncate ${t.status === "fait" || t.cancelled ? "text-ink-3 line-through" : ""}`}>{t.title}</span>
              <span className="text-xs text-ink-3">{t.cancelled ? "annulée" : TASK_STATES.find((s) => s.id === t.status)?.label ?? ""}</span>
            </button>
          </li>
        ))}
      </ul>
      {q.hasNextPage && (
        <button type="button" className="btn-ghost mt-1 h-7 px-2 text-xs" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
          <ChevronDown aria-hidden />Afficher plus
        </button>
      )}
    </div>
  );
}
