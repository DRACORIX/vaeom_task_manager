import { DEFAULT_TASK_SORT, type IgnoreToken, type Label, type Me, type MyTeam, type Task, type TaskFilter, type TaskSort, formatDuration } from "@vaeom/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArrowLeft, ArrowRight, Ban, Bell, CalendarDays, Check, ChevronDown, ChevronUp, Clock, Flag, Flame, GripVertical, Hourglass, Plus, Repeat, SquareCheckBig, Trash2, UserRound, Users, X } from "lucide-react";
import { type DragEvent, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { api } from "../api";
import { Archives } from "../components/Archives";
import { ErrorText, PageHeader } from "../components/Form";
import { Halftone } from "../components/Halftone";
import { LabelBadge, cardGradient } from "../components/LabelBadge";
import { AvatarStack } from "../components/Avatar";
import { type Draft, TaskDialog } from "../components/TaskDialog";
import { TaskFilters, matchesSearch } from "../components/TaskFilters";
import { FilterDialog, type FilterDraft, SavedFilters, SeriesOccurrences, SortMenu, inEnvironment, pillsOf } from "../components/TaskListControls";
import { useToast } from "../components/Toast";
import { usePrefs } from "../lib/prefs";
import { timesText } from "../lib/planning";

const short = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** « annule » n'est pas un statut : c'est l'indicateur `cancelled` du serveur, rangé dans sa propre colonne pour faire le ménage. */
type Col = Task["status"] | "annule";
const COLS: { key: Col; label: string; empty: string }[] = [
  { key: "a_faire", label: "À faire", empty: "Rien en attente" },
  { key: "en_cours", label: "En cours", empty: "Rien en cours · glissez une carte ici" },
  { key: "fait", label: "Fait", empty: "Rien de terminé pour l'instant" },
  { key: "annule", label: "Annulée", empty: "Glissez ici une tâche abandonnée : elle sort de « En cours » et du temps prévu" },
];
const colLabel = (c: Col) => COLS.find((x) => x.key === c)!.label;
const colOf = (t: Pick<Task, "status" | "cancelled">): Col => (t.cancelled ? "annule" : t.status);
/** Ce qu'il faut envoyer au serveur pour ranger la tâche dans une colonne. */
const patchFor = (to: Col) => (to === "annule" ? { cancelled: true } : { status: to, cancelled: false });
type Move = { task: Task; to: Col };

/**
 * Tableau des tâches. Sans `teamId` : mes tâches personnelles uniquement (le perso est séparé de l'équipe).
 * Avec `teamId` : les tâches de l'équipe (espace d'équipe) ; `canAdd` = droit « Ajouter » (revérifié par le serveur).
 */
export function Tasks({ me, teamId, canAdd = true }: { me: Me; teamId?: number; canAdd?: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { prefs, save: savePrefs } = usePrefs();
  const teams = useQuery({ queryKey: ["my-teams"], queryFn: api.myTeams });
  // Filtres enregistrés (serveur, par compte) : ceux de cet environnement seulement (« Mes tâches » ou cette équipe, jamais
  // de mélange) ; « par défaut » choisi à l'ouverture. Étiquettes proposées et nommées : celles de l'environnement.
  const filtersQ = useQuery({ queryKey: ["task-filters"], queryFn: api.taskFilters });
  const filters = useMemo(() => (Array.isArray(filtersQ.data) ? filtersQ.data : []).filter((f) => f && typeof f.criteria === "object" && inEnvironment(f, teamId)), [filtersQ.data, teamId]);
  const labelsQ = useQuery({ queryKey: ["labels", teamId ?? "moi"], queryFn: () => api.labels(teamId) });
  const envLabels = useMemo(() => (Array.isArray(labelsQ.data) ? labelsQ.data : []) as Label[], [labelsQ.data]);
  const [picked, setPickedRaw] = useState<number | null | undefined>(undefined);
  const activeId = picked === undefined ? (filters.find((f) => f.isDefault)?.id ?? null) : picked;
  const active = filters.find((f) => f.id === activeId) ?? null;
  // Critères du filtre actif retirés pour cette fois (pastilles) : propres à ce filtre, oubliés quand on en change.
  const [dropped, setDropped] = useState<{ id: number | null; tokens: IgnoreToken[] }>({ id: null, tokens: [] });
  const ignore = active && dropped.id === active.id ? dropped.tokens : [];
  const setPicked = (id: number | null) => { setPickedRaw(id); setDropped({ id: null, tokens: [] }); };
  const pills = active ? pillsOf(active.criteria, envLabels).filter((p) => !ignore.includes(p.token)) : [];
  // Tri : choisi dans le menu (mémorisé sur le compte), sinon celui du filtre actif, sinon celui mémorisé. Calculé par le serveur.
  const [sortChoice, setSortChoice] = useState<TaskSort | null>(null);
  const sort: TaskSort = sortChoice ?? active?.criteria.sort ?? prefs.taskSort ?? DEFAULT_TASK_SORT;
  const [every, setEvery] = useState(false);
  const everyOn = every || !!active?.criteria.everyOccurrence;
  const range = teamId ? { team: teamId } : { owner: me.id };
  const filterParams = active ? { filtre: active.id, ...(ignore.length ? { ignorer: ignore.join(",") } : {}) } : {};
  const listParams = { vue: "liste" as const, tri: sort.by, sens: sort.dir, ...filterParams, ...(every ? { occurrences: 1 as const } : {}) };
  const q = useQuery({ queryKey: ["tasks", "liste", teamId ?? "moi", listParams], queryFn: () => api.tasks({ ...range, ...listParams }), enabled: filtersQ.isFetched });
  const [editing, setEditing] = useState<{ f?: TaskFilter } | null>(null);
  // Brouillons de la fenêtre de filtre fermée sans enregistrer (clic à côté, Échap), par filtre (ou « nouveau »).
  const [drafts, setDrafts] = useState<Record<string, FilterDraft>>({});
  const draftKey = (f?: TaskFilter) => (f ? String(f.id) : "nouveau");
  const keepDraft = (f: TaskFilter | undefined, d: FilterDraft | null) => setDrafts((all) => {
    const { [draftKey(f)]: _, ...rest } = all;
    return d ? { ...rest, [draftKey(f)]: d } : rest;
  });
  const refreshFilters = () => qc.invalidateQueries({ queryKey: ["task-filters"] });
  const saveFilter = useMutation({
    mutationFn: ({ f, b }: { f?: TaskFilter; b: FilterDraft }) => (f ? api.patchTaskFilter(f.id, b) : api.createTaskFilter({ ...b, teamId: teamId ?? null })),
    onSuccess: (saved, { f: before }) => {
      void refreshFilters();
      keepDraft(before, null);
      setEditing(null);
      setPicked(saved.id);
      setSortChoice(null);
      toast({
        message: <>Filtre « {saved.name} » enregistré</>,
        undo: () => (before ? api.patchTaskFilter(saved.id, { name: before.name, criteria: before.criteria, isDefault: before.isDefault }) : api.deleteTaskFilter(saved.id))
          .then(() => { void refreshFilters(); if (!before) setPicked(null); }, (e: Error) => toast({ message: `Retour arrière impossible : ${e.message}` })),
      });
    },
  });
  const removeFilter = (f: TaskFilter) => api.deleteTaskFilter(f.id).then(() => {
    void refreshFilters();
    if (activeId === f.id) setPicked(null);
    toast({
      message: <>Filtre « {f.name} » supprimé</>,
      undo: () => api.createTaskFilter({ name: f.name, teamId: f.teamId ?? null, criteria: f.criteria, isDefault: f.isDefault }).then((n) => { void refreshFilters(); setPicked(n.id); }, (e: Error) => toast({ message: `Retour arrière impossible : ${e.message}` })),
    });
  }, (e: Error) => toast({ message: `Suppression impossible : ${e.message}` }));
  const invalidate = () => qc.invalidateQueries({ queryKey: ["tasks"] });
  const patch = useMutation({ mutationFn: ({ id, to }: { id: number; to: Col }) => api.patchTask(id, patchFor(to)), onSuccess: invalidate });
  const del = useMutation({ mutationFn: api.deleteTask, onSuccess: invalidate });
  const [over, setOver] = useState<Col | null>(null);
  const [pending, setPending] = useState<Move | null>(null);
  const [dialog, setDialog] = useState<{ task?: Task; draft?: Draft } | null>(null);
  const [confirmDel, setConfirmDel] = useState<number | null>(null);
  // Vue « Archives » : tâches terminées archivées (délai réglé dans Compte), avec « Restaurer ».
  // ?vue=archives (lien des notifications « tâche archivée ») ouvre directement la vue.
  const [params] = useSearchParams();
  const [archives, setArchives] = useState(() => params.get("vue") === "archives");
  const vue = params.get("vue");
  const [seenVue, setSeenVue] = useState(vue);
  if (vue !== seenVue) { setSeenVue(vue); if (vue === "archives") setArchives(true); }
  // Recherche : côté client, sur la liste déjà chargée. Les étiquettes (dont « Sans étiquette ») sont des critères des
  // filtres enregistrés, appliqués par le serveur : plus de menu « Catégorie » ici.
  const [search, setSearch] = useState("");
  const all = useMemo(() => q.data ?? [], [q.data]);
  const shown = all.filter((t) => matchesSearch(t, search));
  const filtering = search.trim() !== "";
  const resetFilters = () => setSearch("");

  /**
   * Archivage manuel : seulement si le serveur l'autorise (`canArchive`) ; il revérifie. La tâche quitte la liste
   * tout de suite ; « Annuler l'action » la restaure (POST …/restaurer, même droit qu'archiver, revérifié).
   */
  const archive = useMutation({
    mutationFn: (t: Task) => api.archiveTask(t.id),
    onSuccess: (r, t) => {
      if (r.archivedAt) qc.setQueriesData<Task[]>({ queryKey: ["tasks", "liste", teamId ?? "moi"] }, (l) => l?.filter((x) => x.id !== t.id));
      void invalidate();
      void qc.invalidateQueries({ queryKey: ["archives"] });
      if (!r.archivedAt) return toast({ message: "Le serveur n'a pas archivé la tâche : rechargez la page" });
      toast({
        message: <>« {t.title} » est rangée dans les Archives</>,
        undo: () => api.restoreTask(t.id).then((b) => {
          void invalidate();
          void qc.invalidateQueries({ queryKey: ["archives"] });
          toast({ message: b.archivedAt ? "Retour arrière refusé par le serveur" : <>« {t.title} » est de retour dans les tâches</> });
        }, (e: Error) => toast({ message: `Retour arrière impossible : ${e.message}` })),
      });
    },
  });
  /**
   * Déplacement validé : appel serveur (qui revérifie le droit). La notification ne s'affiche que si la tâche
   * renvoyée par le serveur est bien dans la colonne demandée ; sinon, message d'erreur.
   */
  const move = ({ task, to }: Move) => {
    const from = colOf(task);
    const restore = from === "annule" ? { status: task.status, cancelled: true } : { status: task.status, cancelled: false };
    patch.mutate({ id: task.id, to }, {
      onSuccess: (r) => colOf(r) === to
        ? toast({
          message: <>Tâche déplacée dans « {colLabel(to)} »</>,
          undo: () => api.patchTask(task.id, restore).then((b) => { invalidate(); toast({ message: colOf(b) === from ? <>Retour dans « {colLabel(from)} »</> : "Retour arrière refusé par le serveur" }); },
            (e: Error) => toast({ message: `Retour arrière impossible : ${e.message}` })),
        })
        : toast({ message: "Le serveur n'a pas enregistré le déplacement : rechargez la page" }),
    });
  };
  const request = (m: Move) => {
    if (colOf(m.task) === m.to) return;
    if (prefs.confirmMoves) setPending(m);
    else move(m);
  };
  const onDrop = (e: DragEvent, to: Col) => {
    e.preventDefault();
    setOver(null);
    const t = q.data?.find((x) => x.id === Number(e.dataTransfer.getData("text/x-vaeom-task")));
    if (t?.canEdit) request({ task: t, to });
  };

  const archiveToggle = (
    <button className="btn-secondary h-9 shrink-0" aria-pressed={archives} onClick={() => setArchives((a) => !a)}>
      {archives ? <><ArrowLeft aria-hidden />Retour aux tâches</> : <><Archive aria-hidden />Archives</>}
    </button>
  );
  // Création : même fenêtre que l'agenda et le tableau de bord, calendrier imposé (perso ou cette équipe), sans date.
  const createButton = canAdd && (
    <button className="btn-primary h-9 shrink-0" onClick={() => setDialog({ draft: { date: null, teamId: teamId ?? null, lockTeam: true } })}
      title={teamId ? "Créer une tâche dans le calendrier de l'équipe" : "Créer une tâche personnelle"}>
      <Plus aria-hidden />Nouvelle tâche
    </button>
  );
  if (archives) {
    return (
      <>
        <PageHeader title={teamId ? "Archives de l'équipe" : "Mes archives"}
          intro="Tâches faites ou annulées, rangées à la main ou après le délai choisi par leur auteur (Compte → Affichage). Restaurer les remet dans les listes sans changer leur état." />
        <div className="mb-4 flex justify-end">{archiveToggle}</div>
        <Archives teamId={teamId} teamName={(id) => teams.data?.find((x) => x.id === id)?.name} />
      </>
    );
  }

  return (
    <>
      <PageHeader title={teamId ? "Tâches de l'équipe" : "Mes tâches"}
        intro={`${teamId ? "Les tâches du calendrier de l'équipe, visibles de ses membres." : "Vos tâches personnelles, privées. Les tâches d'équipe sont dans le menu Équipe."} Glissez une carte d'une colonne à l'autre, ou utilisez les flèches. Les tâches terminées passent ensuite dans les Archives.`} />
      <SavedFilters filters={filters} active={activeId} labels={envLabels} pills={pills} dropped={ignore.length} onPick={(id) => { setPicked(id); setSortChoice(null); }}
        onAdd={() => setEditing({})} onEdit={(f) => setEditing({ f })} onDelete={(f) => void removeFilter(f)}
        onDropPill={(t) => active && setDropped({ id: active.id, tokens: [...ignore, t] })} onRestorePills={() => setDropped({ id: null, tokens: [] })} />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <TaskFilters className="min-w-0 flex-1" search={search} onSearch={setSearch} searchLabel={teamId ? "Rechercher dans les tâches de l'équipe" : "Rechercher dans mes tâches"}>
          <SortMenu value={sort} onChange={(v) => { setSortChoice(v); savePrefs({ taskSort: v }); }} />
          <label className="flex items-center gap-1.5" title="Sans cette option, une tâche récurrente n'occupe qu'une ligne : sa prochaine occurrence">
            <input type="checkbox" className="size-4 accent-accent" checked={everyOn} disabled={!!active?.criteria.everyOccurrence} onChange={(e) => setEvery(e.target.checked)} />Afficher chaque occurrence
          </label>
        </TaskFilters>
        {/* À droite : « Archives » (secondaire) puis « Nouvelle tâche » (principal, tout à droite). Écran étroit : les deux
            boutons passent ensemble à la ligne, calés à droite. */}
        <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-2">
          {archiveToggle}
          {createButton}
        </div>
      </div>
      <p role="status" className={filtering && q.isSuccess ? "-mt-1 mb-3 flex items-center gap-2 text-sm text-ink-3" : ""}>
        {filtering && q.isSuccess && (
          <>
            {shown.length === 0 ? "Aucune tâche ne correspond" : `${shown.length} tâche${shown.length > 1 ? "s" : ""} sur ${all.length}`}
            <button type="button" className="btn-ghost h-7 px-2 text-sm" onClick={resetFilters}><X aria-hidden />Effacer la recherche</button>
          </>
        )}
      </p>
      <ErrorText error={q.error ?? patch.error ?? del.error ?? archive.error} />
      <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-4">
        {COLS.map((c, i) => {
          // Ordre du serveur (tri choisi) conservé dans chaque colonne.
          const items = shown.filter((t) => colOf(t) === c.key);
          return (
            <section key={c.key} aria-labelledby={`col-${c.key}`}
              onDragOver={(e) => { e.preventDefault(); setOver(c.key); }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null); }} onDrop={(e) => onDrop(e, c.key)}
              className={`min-h-48 rounded-xl border p-4 transition-colors duration-200 ${over === c.key ? "border-dashed border-accent bg-accent-soft/25" : c.key === "annule" ? "hairline bg-surface-2/40" : "hairline bg-surface/60"}`}>
              <h2 id={`col-${c.key}`} className="mb-3 flex items-baseline justify-between px-1 text-lg">
                <span className="flex items-center gap-1.5">{c.key === "annule" && <Ban aria-hidden className="size-4 text-ink-3" strokeWidth={1.75} />}{c.label}</span> <span className="meta font-sans">{items.length}</span>
              </h2>
              {items.length === 0 && q.isSuccess && (
                <div className="flex flex-col items-center gap-2 py-8 text-center text-sm text-ink-3">
                  <Halftone shape="disque" cols={11} rows={11} className="size-10 text-dot opacity-40" />
                  {filtering ? "Aucune tâche ne correspond" : c.empty}
                </div>
              )}
              <ul className="space-y-2.5">
                {items.map((t) => (
                  <Card key={t.id} t={t} meId={me.id} range={{ ...range, ...filterParams }} onOpenTask={(x) => setDialog({ task: x })} team={teams.data?.find((x) => x.id === t.teamId)?.name}
                    prev={c.key === "annule" ? { key: t.status, label: `Rétablir dans « ${colLabel(t.status)} »` } : COLS[i - 1]} next={c.key === "annule" || c.key === "fait" ? undefined : COLS[i + 1]} onMove={(to) => request({ task: t, to })} onOpen={() => setDialog({ task: t })}
                    onArchive={() => archive.mutate(t)} archiving={archive.isPending && archive.variables?.id === t.id}
                    confirmDel={confirmDel === t.id} onAskDelete={() => setConfirmDel(t.id)} onCancelDelete={() => setConfirmDel(null)}
                    onDelete={() => { del.mutate(t.id); setConfirmDel(null); }} />
                ))}
              </ul>
            </section>
          );
        })}
      </div>
      {pending && (
        <ConfirmMove m={pending} onCancel={() => setPending(null)}
          onConfirm={(dontAsk) => { if (dontAsk) savePrefs({ confirmMoves: false }); move(pending); setPending(null); }} />
      )}
      {editing && (
        <FilterDialog key={draftKey(editing.f)} initial={editing.f} labels={envLabels} draft={drafts[draftKey(editing.f)]}
          envName={teamId ? `équipe « ${teams.data?.find((x) => x.id === teamId)?.name ?? "?"} »` : "Mes tâches"}
          onDismiss={(d) => { keepDraft(editing.f, d); setEditing(null); saveFilter.reset(); }}
          onCancel={() => { keepDraft(editing.f, null); setEditing(null); saveFilter.reset(); }}
          onSave={(b) => saveFilter.mutate({ f: editing.f, b })} saving={saveFilter.isPending} error={saveFilter.error} />
      )}
      {dialog && <TaskDialog {...dialog} teams={(teams.data ?? []) as MyTeam[]} meId={me.id} onClose={() => setDialog(null)} />}
    </>
  );
}

function Card({ t, meId, team, range, onOpenTask, prev, next, onMove, onOpen, onArchive, archiving, confirmDel, onAskDelete, onCancelDelete, onDelete }: {
  t: Task; meId: number; team?: string; range: { team?: number; owner?: number; filtre?: number; ignorer?: string }; onOpenTask: (t: Task) => void; prev?: { key: Col; label: string }; next?: { key: Col; label: string }; onMove: (to: Col) => void; onOpen: () => void;
  onArchive: () => void; archiving: boolean;
  confirmDel: boolean; onAskDelete: () => void; onCancelDelete: () => void; onDelete: () => void;
}) {
  const [dragging, setDragging] = useState(false);
  const [unfolded, setUnfolded] = useState(false);
  const locked = !t.canEdit;
  const g = t.seriesId ? t.seriesGroup : null;
  const checked = t.checklist.filter((x) => x.done).length;
  return (
    <li draggable={!locked} aria-roledescription="carte déplaçable"
      onDragStart={(e) => { e.dataTransfer.setData("text/x-vaeom-task", String(t.id)); e.dataTransfer.effectAllowed = "move"; setDragging(true); }}
      onDragEnd={() => setDragging(false)}
      title={locked ? "Lecture seule : il faut le droit « Modifier » sur ce calendrier pour la déplacer" : undefined}
      className={`group card enter relative p-3 transition-[opacity,box-shadow] duration-200 hover:shadow-md ${dragging ? "opacity-50" : ""} ${t.cancelled || t.status === "fait" ? "opacity-75" : ""} ${t.important ? "important" : ""}`}
      style={t.important ? undefined : cardGradient(t.labels)}>
      <div className={`flex items-start gap-1.5 ${locked ? "" : "pr-6"}`}>
        {!locked && <GripVertical aria-hidden className="absolute top-2.5 right-2 size-[18px] text-ink-3 opacity-40 transition-opacity duration-200 group-hover:opacity-100" strokeWidth={1.75} />}
        <button className="legible min-w-0 flex-1 text-left" onClick={onOpen}>
          <span className={`flex items-start gap-1.5 break-words font-medium ${t.cancelled || t.status === "fait" ? "text-ink-3 line-through" : "text-ink"}`}>
            {t.important && <Flame aria-label="Importante" className="mt-1 size-4 shrink-0 text-danger" strokeWidth={1.5} />}{t.title}
          </span>
          {t.description && <span className="mt-1 line-clamp-2 block text-sm text-ink-2">{t.description}</span>}
        </button>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-2">
        {t.date ? (
          <span className="flex items-center gap-1"><CalendarDays aria-hidden className="size-3.5" strokeWidth={1.5} />{short(t.date)}</span>
        ) : (
          <span className="flex items-center gap-1 text-ink-3"><CalendarDays aria-hidden className="size-3.5" strokeWidth={1.5} />à planifier</span>
        )}
        {t.startTime && <span className="flex items-center gap-1 tabular-nums"><Clock aria-hidden className="size-3.5" strokeWidth={1.5} />{timesText(t)}</span>}
        {t.deadlineDate && <span className="flex items-center gap-1"><Flag aria-hidden className="size-3.5" strokeWidth={1.5} />avant le {short(t.deadlineDate)}{t.deadlineTime && ` ${t.deadlineTime}`}</span>}
        {t.estimateMinutes && <span className="flex items-center gap-1"><Hourglass aria-hidden className="size-3.5" strokeWidth={1.5} />≈ {formatDuration(t.estimateMinutes)}</span>}
        {t.seriesId && <span className="flex items-center gap-1" title={t.recurrenceSummary ?? "Tâche récurrente"}><Repeat aria-hidden className="size-3.5" strokeWidth={1.5} /><span className="sr-only">{t.recurrenceSummary ?? "Tâche récurrente"}</span></span>}
        {t.checklist.length > 0 && (
          <span className="flex items-center gap-1 tabular-nums" title="Liste de contrôle : éléments cochés">
            <SquareCheckBig aria-hidden className="size-3.5" strokeWidth={1.5} /><span className="sr-only">Liste de contrôle : </span>{checked}/{t.checklist.length}<span className="sr-only"> cochés</span>
          </span>
        )}
        {t.reminders.length > 0 && <span className="flex items-center gap-1"><Bell aria-hidden className="size-3.5" strokeWidth={1.5} />{t.reminders.length} rappel{t.reminders.length > 1 ? "s" : ""}</span>}
        {team && <span className="flex items-center gap-1"><Users aria-hidden className="size-3.5" strokeWidth={1.5} />{team}</span>}
      </div>
      {t.labels.length > 0 && <div className="mt-2 flex flex-wrap gap-1">{t.labels.map((l) => <LabelBadge key={l.id} label={l} />)}</div>}
      {/* Série compactée (une ligne pour toute la série) : résumé, occurrences à venir, dépliage chargé par le serveur. */}
      {g && (
        <div className="mt-2 text-xs text-ink-2">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="flex items-center gap-1"><Repeat aria-hidden className="size-3.5" strokeWidth={1.5} />Série : {(t.recurrenceSummary ?? "récurrente").toLocaleLowerCase("fr")}</span>
            <span>{g.upcoming} à venir{g.total > g.upcoming ? ` sur ${g.total}` : ""}</span>
            <button type="button" className="btn-ghost h-6 px-1.5 text-xs" aria-expanded={unfolded} onClick={() => setUnfolded((u) => !u)}>
              {unfolded ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}{unfolded ? "Masquer les occurrences" : "Voir les occurrences"}
            </button>
          </div>
          {unfolded && <SeriesOccurrences range={range} seriesId={t.seriesId!} onOpen={onOpenTask} />}
        </div>
      )}
      <div className="mt-2.5 flex items-center gap-1 border-t hairline pt-2">
        <AvatarStack people={t.people} size={18} />
        <span className="flex min-w-0 items-center gap-1 text-xs text-ink-3"><UserRound aria-hidden className="size-3.5 shrink-0" strokeWidth={1.5} /><span className="truncate">{t.ownerId === meId ? "Créée par vous" : `Créée par ${t.ownerName}`}</span></span>
        {confirmDel ? (
          <span className="ml-auto flex items-center gap-1">
            <button className="btn-danger h-7 px-2 text-xs" onClick={onDelete}><Trash2 aria-hidden />Supprimer</button>
            <button className="btn-ghost h-7 px-2 text-xs" onClick={onCancelDelete}><X aria-hidden />Annuler</button>
          </span>
        ) : (
          <span className="ml-auto flex items-center gap-0.5">
            {prev && (
              <button className="btn-icon h-7 w-7" disabled={locked} title={locked ? "Droit « Modifier » requis" : prev.key === t.status && t.cancelled ? prev.label : `Vers « ${prev.label} »`} aria-label={`Déplacer « ${t.title} » vers ${prev.label}`}
                onClick={() => onMove(prev.key)}><ArrowLeft aria-hidden /></button>
            )}
            {next && (
              <button className="btn-icon h-7 w-7" disabled={locked} title={locked ? "Droit « Modifier » requis" : `Vers « ${next.label} »`} aria-label={`Déplacer « ${t.title} » vers ${next.label}`}
                onClick={() => onMove(next.key)}><ArrowRight aria-hidden /></button>
            )}
            {!t.cancelled && t.canCancel && (
              <button className="btn-icon h-7 w-7" disabled={locked} title={locked ? "Droit « Modifier » requis" : "Ranger dans « Annulée » (gardée, hors du temps prévu)"} aria-label={`Annuler « ${t.title} »`}
                onClick={() => onMove("annule")}><Ban aria-hidden /></button>
            )}
            {t.canArchive && (
              <button className="btn-icon h-7 w-7" disabled={archiving} title="Archiver : la tâche quitte le tableau et reste restaurable depuis les Archives" aria-label={`Archiver « ${t.title} »`}
                onClick={onArchive}><Archive aria-hidden /></button>
            )}
            <button className="btn-icon h-7 w-7 hover:text-danger" disabled={!t.canDelete} title={t.canDelete ? "Supprimer" : "Droit « Supprimer » requis"} aria-label={`Supprimer ${t.title}`} onClick={onAskDelete}>
              <Trash2 aria-hidden />
            </button>
          </span>
        )}
      </div>
    </li>
  );
}

function ConfirmMove({ m, onConfirm, onCancel }: { m: Move; onConfirm: (dontAsk: boolean) => void; onCancel: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [dontAsk, setDontAsk] = useState(false);
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog ref={ref} onClose={onCancel} className="m-auto w-[min(440px,calc(100vw-2rem))] rounded-xl border hairline bg-surface p-6 text-ink shadow-xl backdrop:bg-ink/25">
      <h2 className="mb-2">Déplacer la tâche ?</h2>
      <p className="text-ink-2">« {m.task.title} » passe de <strong className="font-medium text-ink">{colLabel(colOf(m.task))}</strong> à <strong className="font-medium text-ink">{colLabel(m.to)}</strong>.</p>
      <label className="mt-4 flex items-center gap-2 text-sm text-ink-2">
        <input type="checkbox" className="size-4 accent-accent" checked={dontAsk} onChange={(e) => setDontAsk(e.target.checked)} />Ne plus demander (modifiable dans Compte)
      </label>
      <div className="mt-5 flex gap-2">
        <button className="btn-primary" autoFocus onClick={() => onConfirm(dontAsk)}><Check aria-hidden />Déplacer</button>
        <button className="btn-ghost" onClick={onCancel}><X aria-hidden />Annuler</button>
      </div>
    </dialog>
  );
}
