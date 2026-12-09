import {
  type Label, type MyTeam, TASK_FILTER_NAME_MAX, TASK_PERIODS, TASK_SORTS, TASK_STATES, type Task, type TaskFilter, type TaskFilterCriteria, type TaskSort, naturalDir,
} from "@vaeom/shared";
import { useInfiniteQuery, useQueries } from "@tanstack/react-query";
import { ArrowDownWideNarrow, ArrowUpNarrowWide, Check, ChevronDown, Filter, Pencil, Plus, Star, Trash2, TriangleAlert, X } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { api } from "../api";
import { ErrorText } from "./Form";

/*
 * Liste des tâches : tri (calculé par le serveur, mémorisé par compte), filtres enregistrés (puces) et dépliage d'une
 * série compactée. Le serveur revérifie tout : ces contrôles ne font que choisir ce qu'on lui demande.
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

/** Un filtre s'applique à cette page : sans équipe, ou celle de la page (une équipe quittée est ignorée : il s'applique). */
export const appliesHere = (f: TaskFilter, teamId?: number) => f.criteria.teamId === null || f.ignored.team || f.criteria.teamId === teamId;

/** Résumé lisible d'un filtre (infobulle, lecteur d'écran). */
export function describeFilter(f: TaskFilter, teams: MyTeam[]): string {
  const c = f.criteria;
  const parts: string[] = [];
  if (c.period) parts.push(TASK_PERIODS.find((p) => p.id === c.period)!.label);
  if (c.states.length) parts.push(c.states.map((s) => TASK_STATES.find((x) => x.id === s)!.label).join(" ou "));
  if (c.importantOnly) parts.push("importantes");
  if (c.onlyLabels.length) parts.push(`${c.onlyLabels.length} étiquette(s) seulement`);
  if (c.hideLabels.length) parts.push(`${c.hideLabels.length} étiquette(s) masquée(s)`);
  if (c.teamId !== null) parts.push(`équipe ${teams.find((t) => t.id === c.teamId)?.name ?? "quittée"}`);
  if (c.sort) parts.push(`tri : ${TASK_SORTS.find((s) => s.id === c.sort!.by)!.label}`);
  if (c.everyOccurrence) parts.push("chaque occurrence");
  const warn = [f.ignored.labels ? `${f.ignored.labels} étiquette(s) supprimée(s) ou invisible(s), ignorée(s)` : "", f.ignored.team ? "équipe quittée, ignorée" : ""].filter(Boolean);
  return [parts.join(", ") || "aucun critère", ...warn].join(" · ");
}

/** Filtres enregistrés en puces : un clic l'applique (ou le retire) ; modifier et supprimer sur la puce active. */
export function SavedFilters({ filters, active, teams, onPick, onAdd, onEdit, onDelete }: {
  filters: TaskFilter[]; active: number | null; teams: MyTeam[];
  onPick: (id: number | null) => void; onAdd: () => void; onEdit: (f: TaskFilter) => void; onDelete: (f: TaskFilter) => void;
}) {
  return (
    <div role="group" aria-label="Filtres enregistrés" className="mb-3 flex flex-wrap items-center gap-2 text-sm">
      <Filter aria-hidden className="size-4 text-ink-3" strokeWidth={1.75} />
      {filters.map((f) => {
        const on = f.id === active;
        const warn = f.ignored.labels > 0 || f.ignored.team;
        return (
          <span key={f.id} className={`flex items-center rounded-full border ${on ? "border-accent bg-accent-soft/40 text-ink" : "hairline bg-surface text-ink-2"}`}>
            <button type="button" className="flex h-8 items-center gap-1.5 rounded-full px-3" aria-pressed={on} title={describeFilter(f, teams)} onClick={() => onPick(on ? null : f.id)}>
              {f.isDefault && <Star aria-label="Filtre par défaut" className="size-3.5" strokeWidth={1.75} />}
              {warn && <TriangleAlert aria-label="Une partie du filtre est ignorée" className="size-3.5 text-danger" strokeWidth={1.75} />}
              {f.name}
            </button>
            {on && (
              <>
                <button type="button" className="btn-icon h-7 w-7" aria-label={`Modifier le filtre « ${f.name} »`} title="Modifier le filtre" onClick={() => onEdit(f)}><Pencil aria-hidden /></button>
                <button type="button" className="btn-icon mr-1 h-7 w-7 hover:text-danger" aria-label={`Supprimer le filtre « ${f.name} »`} title="Supprimer le filtre" onClick={() => onDelete(f)}><Trash2 aria-hidden /></button>
              </>
            )}
          </span>
        );
      })}
      <button type="button" className="btn-ghost h-8 px-2.5 text-sm" onClick={onAdd}><Plus aria-hidden />Ajouter un filtre</button>
    </div>
  );
}

const EMPTY: TaskFilterCriteria = { hideLabels: [], onlyLabels: [], period: null, states: [], teamId: null, importantOnly: false, sort: null, everyOccurrence: false };

/**
 * Composer ou modifier un filtre nommé. Étiquettes proposées : les miennes et celles de mes équipes (le serveur refuse
 * toute autre). Le serveur valide tout (nom, bornes, critères) et calcule les dates.
 */
export function FilterDialog({ initial, teams, defaultTeam, onClose, onSave, saving, error }: {
  initial?: TaskFilter; teams: MyTeam[]; defaultTeam?: number; onClose: () => void;
  onSave: (b: { name: string; criteria: TaskFilterCriteria; isDefault: boolean }) => void; saving: boolean; error: unknown;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => ref.current?.showModal(), []);
  const [name, setName] = useState(initial?.name ?? "");
  const [c, setC] = useState<TaskFilterCriteria>(initial?.criteria ?? { ...EMPTY, teamId: defaultTeam ?? null });
  const [isDefault, setDefault] = useState(initial?.isDefault ?? false);
  const set = (p: Partial<TaskFilterCriteria>) => setC((x) => ({ ...x, ...p }));
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  // Étiquettes par calendrier : personnel, puis chaque équipe.
  const groups = useQueries({
    queries: [{ id: 0, name: "Personnel" }, ...teams].map((t) => ({ queryKey: ["labels", t.id || "moi"], queryFn: () => api.labels(t.id || undefined) })),
  });
  const calendars = [{ id: 0, name: "Personnel" }, ...teams].map((t, i) => ({ ...t, labels: (Array.isArray(groups[i]?.data) ? groups[i]!.data : []) as Label[] })).filter((g) => g.labels.length);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSave({ name, criteria: c, isDefault });
  };
  const labelChoice = (l: Label) => (c.hideLabels.includes(l.id) ? "masquer" : c.onlyLabels.includes(l.id) ? "seulement" : "");
  const setLabel = (l: Label, v: string) =>
    set({ hideLabels: c.hideLabels.filter((x) => x !== l.id).concat(v === "masquer" ? [l.id] : []), onlyLabels: c.onlyLabels.filter((x) => x !== l.id).concat(v === "seulement" ? [l.id] : []) });
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby={`${id}-t`} className="m-auto max-h-[calc(100dvh-2rem)] w-[min(560px,calc(100vw-2rem))] overflow-y-auto rounded-xl border hairline bg-surface p-6 text-ink shadow-xl backdrop:bg-ink/25">
      <form onSubmit={submit} className="space-y-4">
        <h2 id={`${id}-t`}>{initial ? "Modifier le filtre" : "Ajouter un filtre"}</h2>
        <label className="block text-sm">Nom du filtre
          <input className="input mt-1" required maxLength={TASK_FILTER_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex. : Sans les réunions" autoFocus />
        </label>
        <fieldset className="text-sm">
          <legend className="mb-1 font-medium">Période</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <label className="flex items-center gap-1.5"><input type="radio" name={`${id}-p`} className="accent-accent" checked={c.period === null} onChange={() => set({ period: null })} />Toutes les dates</label>
            {TASK_PERIODS.map((p) => (
              <label key={p.id} className="flex items-center gap-1.5"><input type="radio" name={`${id}-p`} className="accent-accent" checked={c.period === p.id} onChange={() => set({ period: p.id })} />{p.label}</label>
            ))}
          </div>
        </fieldset>
        <fieldset className="text-sm">
          <legend className="mb-1 font-medium">État (aucun coché : tous)</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {TASK_STATES.map((s) => (
              <label key={s.id} className="flex items-center gap-1.5"><input type="checkbox" className="accent-accent" checked={c.states.includes(s.id)} onChange={() => set({ states: toggle(c.states, s.id) })} />{s.label}</label>
            ))}
          </div>
        </fieldset>
        {calendars.length > 0 && (
          <fieldset className="text-sm">
            <legend className="mb-1 font-medium">Étiquettes</legend>
            <p className="mb-2 text-xs text-ink-3">« Masquer » cache les tâches qui portent l'étiquette ; « Seulement » ne garde que celles qui portent l'une des étiquettes choisies.</p>
            {calendars.map((g) => (
              <div key={g.id} className="mb-2">
                <p className="meta mb-1">{g.name}</p>
                <ul className="space-y-1">
                  {g.labels.map((l) => (
                    <li key={l.id} className="flex items-center justify-between gap-2">
                      <span className="truncate">{l.name}</span>
                      <select className="input h-8 w-auto py-0 text-sm" aria-label={`Étiquette « ${l.name} » (${g.name})`} value={labelChoice(l)} onChange={(e) => setLabel(l, e.target.value)}>
                        <option value="">Indifférent</option>
                        <option value="masquer">Masquer</option>
                        <option value="seulement">Seulement</option>
                      </select>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </fieldset>
        )}
        <div className="grid gap-3 text-sm sm:grid-cols-2">
          <label className="block">Équipe
            <select className="input mt-1 h-9 py-0" value={c.teamId ?? ""} onChange={(e) => set({ teamId: e.target.value ? Number(e.target.value) : null })}>
              <option value="">Toutes (filtre utilisable partout)</option>
              {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <label className="block">Tri appliqué
            <select className="input mt-1 h-9 py-0" value={c.sort ? `${c.sort.by}:${c.sort.dir}` : ""} onChange={(e) => {
              const [by, dir] = e.target.value.split(":") as [TaskSort["by"], TaskSort["dir"]];
              set({ sort: e.target.value ? { by, dir } : null });
            }}>
              <option value="">Mon tri habituel</option>
              {TASK_SORTS.flatMap((s) => [
                <option key={`${s.id}:${s.dir}`} value={`${s.id}:${s.dir}`}>{s.label}</option>,
                <option key={`${s.id}:inv`} value={`${s.id}:${s.dir === "asc" ? "desc" : "asc"}`}>{s.label} (inversé)</option>,
              ])}
            </select>
          </label>
        </div>
        <div className="space-y-1 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" className="accent-accent" checked={c.importantOnly} onChange={(e) => set({ importantOnly: e.target.checked })} />Importantes seulement</label>
          <label className="flex items-center gap-2"><input type="checkbox" className="accent-accent" checked={c.everyOccurrence} onChange={(e) => set({ everyOccurrence: e.target.checked })} />Afficher chaque occurrence des séries</label>
          <label className="flex items-center gap-2"><input type="checkbox" className="accent-accent" checked={isDefault} onChange={(e) => setDefault(e.target.checked)} />Appliquer ce filtre à l'ouverture de la liste</label>
        </div>
        <ErrorText error={error} />
        <div className="flex gap-2">
          <button className="btn-primary" disabled={saving}><Check aria-hidden />Enregistrer</button>
          <button type="button" className="btn-ghost" onClick={onClose}><X aria-hidden />Annuler</button>
        </div>
      </form>
    </dialog>
  );
}

/** Occurrences d'une série dépliée : chargées par le serveur, page par page (mêmes droits et filtres que la liste). */
export function SeriesOccurrences({ range, seriesId, onOpen }: { range: { team?: number; owner?: number; filtre?: number }; seriesId: number; onOpen: (t: Task) => void }) {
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
