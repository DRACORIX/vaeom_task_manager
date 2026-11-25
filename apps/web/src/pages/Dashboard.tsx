import type { DueReminder, Me, MyTeam, Task } from "@vaeom/shared";
import { formatDuration, reminderText } from "@vaeom/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Bell, BellRing, CalendarClock, CalendarOff, Check, Circle, Clock, Flag, Flame, History, Hourglass, Plus, SquareArrowOutUpRight, Users } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { Link } from "react-router";
import { api } from "../api";
import { Assignments } from "../components/AssignBox";
import { absenceText } from "../components/AbsenceDialog";
import { ErrorText } from "../components/Form";
import { Halftone } from "../components/Halftone";
import { HealthAlert } from "../components/HealthAlert";
import { LabelBadge, cardGradient } from "../components/LabelBadge";
import { URGENCY } from "../components/Reminders";
import { Skeleton } from "../components/Skeleton";
import { type Draft, TaskDialog } from "../components/TaskDialog";
import { useTaskHover } from "../components/TaskHover";
import { useToast } from "../components/Toast";
import { addDays, addMonths, dayName, dayNum, isOffDay, longDate, minutes, nowTime, periodLabel, range, startOfMonth, startOfWeek, weekDays } from "../lib/dates";
import { loadLevel } from "../lib/load";
import { usePrefs } from "../lib/prefs";

const durationOf = (t: Task) => (t.startTime && t.endTime ? minutes(t.endTime) - minutes(t.startTime) : (t.estimateMinutes ?? 0));
const live = (t: Task) => !t.cancelled;
const open = (t: Task) => t.status !== "fait" && !t.cancelled;
const shortDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" });

const SORTS = [
  { id: "importance", label: "Importance" },
  { id: "date", label: "Date" },
  { id: "duree", label: "Durée" },
  { id: "etiquette", label: "Étiquette" },
] as const;
type Sort = (typeof SORTS)[number]["id"];
const when = (t: Task) => `${t.date ?? "9999"}${t.startTime ?? ""}`;
const SORTERS: Record<Sort, (a: Task, b: Task) => number> = {
  importance: (a, b) => Number(b.important) - Number(a.important) || when(a).localeCompare(when(b)),
  date: (a, b) => when(a).localeCompare(when(b)),
  duree: (a, b) => durationOf(b) - durationOf(a) || when(a).localeCompare(when(b)),
  etiquette: (a, b) => (a.labels[0]?.name ?? "￿").localeCompare(b.labels[0]?.name ?? "￿", "fr") || when(a).localeCompare(when(b)),
};
function stored<T extends string>(k: string, ok: readonly T[], d: T): T {
  try {
    const v = localStorage.getItem(k) as T | null;
    return v && ok.includes(v) ? v : d;
  } catch {
    return d;
  }
}
function keep(k: string, v: string) {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* stockage indisponible : choix non mémorisé */
  }
}

export function Dashboard({ me }: { me: Me }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { prefs, ready } = usePrefs();
  const ctx = useQuery({ queryKey: ["calendar-context"], queryFn: api.calendarContext, staleTime: 60_000 });
  const today = ctx.data?.today ?? new Date().toISOString().slice(0, 10);
  const tz = ctx.data?.timezone ?? "Europe/Paris";
  // Semaine en cours depuis le premier jour choisi (même règle que le bilan calculé par le serveur).
  const week = range(startOfWeek(today, prefs.firstDayOfWeek), 7);
  // Bandeau « semaine » : semaine civile ou fenêtre glissante (jour J à la colonne choisie), jours ouvrables seulement si demandé.
  const shownDays = weekDays(today, prefs.weekStart, prefs, prefs.todayIndex);
  const span0 = shownDays[0]! < week[0]! ? shownDays[0]! : week[0]!;
  const span1 = shownDays.at(-1)! > week[6]! ? shownDays.at(-1)! : week[6]!;
  const all = useQuery({ queryKey: ["tasks", "all"], queryFn: () => api.tasks(), enabled: ctx.isSuccess });
  const teams = useQuery({ queryKey: ["my-teams"], queryFn: api.myTeams });
  const labels = useQuery({ queryKey: ["labels"], queryFn: () => api.labels(), staleTime: 60_000 });
  const upcoming = useQuery({ queryKey: ["reminders-upcoming"], queryFn: () => api.upcomingReminders(14) });
  const todayRem = useQuery({ queryKey: ["reminders-today"], queryFn: api.todayReminders, refetchInterval: 60_000 });
  // Bilan de la semaine : calculé par le serveur sur mes tâches, il repart de zéro chaque premier jour de la semaine.
  const summary = useQuery({ queryKey: ["semaine", prefs.firstDayOfWeek], queryFn: api.weekSummary, enabled: ctx.isSuccess && ready });
  const absences = useQuery({ queryKey: ["absences", span0, span1, undefined], queryFn: () => api.absences(span0, span1), enabled: ctx.isSuccess });
  const [dialog, setDialog] = useState<{ task?: Task; draft?: Draft } | null>(null);
  const [span, setSpan] = useState<"semaine" | "mois">("semaine");
  const [sort, setSort] = useState<Sort>(() => stored("tdb.tri", SORTS.map((x) => x.id), "importance"));
  const [label, setLabel] = useState<string>("toutes");
  const toggle = useMutation({
    mutationFn: (t: Task) => api.patchTask(t.id, { status: t.status === "fait" ? "a_faire" : "fait" }),
    // Notification seulement si la tâche renvoyée par le serveur a bien le nouveau statut.
    onSuccess: (r, t) => {
      void qc.invalidateQueries({ queryKey: ["tasks"] });
      void qc.invalidateQueries({ queryKey: ["semaine"] });
      if (r.status !== (t.status === "fait" ? "a_faire" : "fait")) return toast({ message: "Le serveur n'a pas enregistré le changement : rechargez la page" });
      toast({
        message: t.status === "fait" ? "Tâche rouverte" : "Tâche marquée faite",
        undo: () => api.patchTask(t.id, { status: t.status }).then(
          (u) => { void qc.invalidateQueries({ queryKey: ["tasks"] }); toast({ message: u.status === t.status ? "Action annulée" : "Retour arrière refusé par le serveur" }); },
          (e: Error) => toast({ message: `Retour arrière impossible : ${e.message}` })),
      });
    },
  });
  // Durée de la journée de travail (préférence) : sert de référence au « temps prévu ».
  const dayLength = Math.max(60, minutes(prefs.dayEnd) - minutes(prefs.dayStart));

  const d = (() => {
    // Mes tâches : les miennes sans attribution et celles qui me sont attribuées (pas celles des collègues de l'équipe).
    const every = (all.data ?? []).filter((t) => t.mine);
    const list = every.filter(live);
    const inRange = (x: string | null, a: string, b: string) => !!x && x >= a && x <= b;
    const weekTasks = list.filter((t) => inRange(t.date, week[0]!, week[6]!));
    // Aujourd'hui : les tâches annulées restent visibles (barrées), sans compter dans la charge.
    const todayTasks = every.filter((t) => t.date === today || t.deadlineDate === today).sort((a, b) => (a.startTime ?? "").localeCompare(b.startTime ?? ""));
    const overdue = list.filter((t) => open(t) && t.deadlineDate && t.deadlineDate < today);
    const deadlines = list.filter((t) => open(t) && inRange(t.deadlineDate, week[0]!, week[6]!));
    const unplanned = list.filter((t) => open(t) && !t.date);
    const end = span === "semaine" ? week[6]! : addDays(addMonths(startOfMonth(today), 1), -1);
    const todo = list
      .filter((t) => open(t) && inRange(t.date, today, end))
      .filter((t) => label === "toutes" || (label === "sans" ? t.labels.length === 0 : t.labels.some((l) => String(l.id) === label)))
      .sort(SORTERS[sort]);
    const history = list.filter((t) => t.status === "fait" && t.doneAt).sort((a, b) => b.doneAt!.localeCompare(a.doneAt!)).slice(0, 8);
    // Charge : tout ce qui est prévu, fait ou non. Seules les tâches annulées en sortent.
    const load = new Map(range(span0, Math.round((Date.parse(span1) - Date.parse(span0)) / 864e5) + 1).map((day) => [day, list.filter((t) => t.date === day).reduce((n, t) => n + durationOf(t), 0)]));
    return {
      every, weekTasks, todayTasks, overdue, deadlines, unplanned, todo, history, load,
      doneWeek: weekTasks.filter((t) => t.status === "fait").length,
      importantWeek: weekTasks.filter((t) => open(t) && t.important).length,
      plannedToday: load.get(today) ?? 0,
      plannedWeek: week.reduce((a, day) => a + (load.get(day) ?? 0), 0),
    };
  })();
  const w = summary.data;
  const pct = w?.pct ?? 0;
  const workdays = week.filter((x) => !isOffDay(x, prefs)).length;
  const todayLoad = loadLevel(d.plannedToday, dayLength);
  const openTask = (t: Task) => setDialog({ task: t });
  const teamOf = (t: Task) => teams.data?.find((x) => x.id === t.teamId)?.name;
  const hv = { meId: me.id, teamOf, onOpen: openTask };
  const now = nowTime(tz);

  if (!ready || all.isPending) return <Skeleton variant="page" />;

  return (
    <>
      <header className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-ink-2">{longDate(today)}</p>
          <h1>{periodLabel("semaine", today, prefs.firstDayOfWeek)}</h1>
        </div>
        <button className="btn-primary" onClick={() => setDialog({ draft: { date: today } })}><Plus aria-hidden />Nouvelle tâche</button>
      </header>
      <ErrorText error={ctx.error ?? all.error} />

      {/* 0. Invitations reçues et rappels du jour, avant tout le reste */}
      <InvitationsBanner />
      <ShareInvites />
      <ToDecide meId={me.id} />
      {(todayRem.data?.length ?? 0) > 0 && <TodayReminders list={todayRem.data!} tz={tz} />}

      {/* 1. L'essentiel : quatre chiffres compacts et la journée */}
      <div className="mb-5 grid items-start gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <section aria-label="La semaine en chiffres" className="stagger grid grid-cols-2 gap-3">
          <Stat label="À faire cette semaine" value={w?.todo ?? "…"} sub={w ? [w.important ? `dont ${w.important} importante${w.important > 1 ? "s" : ""}` : "aucune importante", w.late ? `${w.late} en retard` : ""].filter(Boolean).join(" · ") : ""} />
          <Stat label="Faites cette semaine" value={w?.done ?? "…"} sub={w ? (w.todo + w.done ? `sur ${w.todo + w.done} · ${pct} %` : "rien de prévu") : ""}>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2"><div className="grow h-full rounded-full bg-ok" style={{ width: `${pct}%` }} /></div>
          </Stat>
          <Stat label="Temps prévu aujourd'hui" alert={todayLoad.overloaded && <HealthAlert size="sm" planned={formatDuration(d.plannedToday)} />} value={<>{formatDuration(d.plannedToday || 0).replace("0 min", "0 h")}<span className="text-lg text-ink-3"> / {formatDuration(dayLength)}</span></>}
            sub={`semaine : ${d.plannedWeek ? formatDuration(d.plannedWeek) : "0 h"} sur ${formatDuration(dayLength * workdays)}`}>
            <LoadBar planned={d.plannedToday} dayLength={dayLength} className="mt-2 h-1.5" />
          </Stat>
          <Stat label="Échéances cette semaine" value={d.deadlines.length} sub={d.overdue.length ? `${d.overdue.length} dépassée${d.overdue.length > 1 ? "s" : ""}` : "aucune dépassée"} />
        </section>
        <Today tasks={d.todayTasks} today={today} now={now} absent={(absences.data ?? []).filter((a) => a.startDate <= today && a.endDate >= today).map(absenceText)}
          hv={hv} onToggle={(t) => toggle.mutate(t)} onAdd={() => setDialog({ draft: { date: today } })} />
      </div>

      {/* 2. La semaine, jour par jour (premier jour, jours ouvrables et jour J selon les préférences) */}
      <section aria-label="La semaine" className="card mb-5 p-4">
        <div className="mb-3 flex items-baseline justify-between px-1">
          <h2>{prefs.weekStart === "lundi" ? "La semaine" : "Les prochains jours"}</h2>
          <Link to="/agenda" className="text-sm text-accent underline-offset-4 hover:underline">Ouvrir l'agenda</Link>
        </div>
        <ol className="stagger grid gap-2" style={{ gridTemplateColumns: `repeat(${shownDays.length}, minmax(0,1fr))` }}>
          {shownDays.map((x) => {
            const items = d.every.filter((t) => t.date === x).sort((a, b) => (a.startTime ?? "").localeCompare(b.startTime ?? ""));
            const load = d.load.get(x) ?? 0;
            const lv = loadLevel(load, dayLength);
            const abs = (absences.data ?? []).filter((a) => a.startDate <= x && a.endDate >= x);
            const shown = items.slice(0, 4);
            // Repère « maintenant » dans la colonne du jour : dans la tâche en cours, sinon entre deux tâches.
            const ongoing = x === today ? shown.findIndex((t) => isOngoing(t, now)) : -1;
            const before = x === today && ongoing < 0 ? firstAfter(shown, now) : -1;
            return (
              <li key={x} className={`min-w-0 rounded-lg p-2 ${x === today ? "bg-accent-soft/40 shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--color-accent)_35%,transparent)]" : x < today ? "past-hatch" : "bg-surface-2/30"}`}>
                <p className="flex items-baseline justify-between text-sm">
                  <span className={x === today ? "font-medium text-accent" : "text-ink-2"}>{x === today ? "Aujourd'hui" : dayName(x)}</span>
                  <span className="flex items-center gap-0.5 tabular-nums text-ink-3">{lv.overloaded && x >= today && <HealthAlert size="sm" planned={formatDuration(load)} />}{dayNum(x)}</span>
                </p>
                <LoadBar planned={load} dayLength={dayLength} className="mt-1.5 h-1" />
                <ul className="mt-2 space-y-1">
                  {abs.map((a) => <li key={a.id} className="absence-hatch flex items-center gap-1 truncate rounded px-1.5 py-0.5 text-xs text-ink-2"><CalendarOff aria-hidden className="size-3 shrink-0" strokeWidth={1.5} />{absenceText(a)}</li>)}
                  {shown.map((t, i) => (
                    <li key={t.id} className="relative">
                      {i === before && <MiniNow now={now} />}
                      <StripItem t={t} hv={hv} />
                      {i === ongoing && <InsideNow now={now} t={t} compact />}
                    </li>
                  ))}
                  {x === today && ongoing < 0 && before < 0 && shown.length > 0 && <li><MiniNow now={now} /></li>}
                  {items.length > 4 && <li className="px-1.5 text-xs text-ink-3">+ {items.length - 4}</li>}
                  {items.length === 0 && abs.length === 0 && <li className="px-1.5 text-xs text-ink-3">{x < today ? "—" : "libre"}</li>}
                </ul>
              </li>
            );
          })}
        </ol>
      </section>

      {/* 3. Listes : à faire (semaine ou mois, triée et filtrable), à planifier, historique */}
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <div className="space-y-5">
          <Panel title="À faire" icon={<CalendarClock aria-hidden />}
            action={
              <div role="radiogroup" aria-label="Période" className="flex rounded-lg border hairline bg-surface p-0.5">
                {(["semaine", "mois"] as const).map((s) => (
                  <button key={s} role="radio" aria-checked={span === s} onClick={() => setSpan(s)}
                    className={`h-7 rounded-md px-2.5 text-sm transition-colors duration-200 ${span === s ? "bg-surface-2 text-ink" : "text-ink-2 hover:text-ink"}`}>{s === "semaine" ? "Semaine" : "Mois"}</button>
                ))}
              </div>
            }>
            <div className="mb-1.5 flex flex-wrap items-center gap-2 px-2 text-sm text-ink-2">
              <label className="flex items-center gap-1.5">Trier par
                <select className="input h-7 w-auto py-0 text-sm" value={sort} onChange={(e) => { setSort(e.target.value as Sort); keep("tdb.tri", e.target.value); }}>
                  {SORTS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                </select>
              </label>
              <label className="flex items-center gap-1.5">Catégorie
                <select className="input h-7 w-auto max-w-44 py-0 text-sm" value={label} onChange={(e) => setLabel(e.target.value)}>
                  <option value="toutes">Toutes</option>
                  {labels.data?.map((l) => <option key={l.id} value={String(l.id)}>{l.name}</option>)}
                  <option value="sans">Sans étiquette</option>
                </select>
              </label>
            </div>
            {d.todo.length === 0 && <Empty>{label === "toutes" ? `Rien d'autre ${span === "semaine" ? "cette semaine" : "ce mois-ci"}` : "Aucune tâche dans cette catégorie"}</Empty>}
            <div className="stagger space-y-0.5">
              {d.todo.slice(0, 12).map((t) => <Row key={t.id} t={t} hv={hv} onToggle={() => toggle.mutate(t)} meta={`${t.date === today ? "Auj." : `${dayName(t.date!)} ${dayNum(t.date!)}`}${t.startTime ? ` · ${t.startTime}` : ""}${sort === "duree" && durationOf(t) ? ` · ${formatDuration(durationOf(t))}` : ""}`} />)}
            </div>
            {d.todo.length > 12 && <Link to="/taches" className="block px-2 pt-1 text-sm text-accent">Voir les {d.todo.length} tâches</Link>}
          </Panel>
          {d.overdue.length > 0 && (
            <Panel title="Échéance dépassée" icon={<Flag aria-hidden />} hint="à replanifier ou à terminer">
              {d.overdue.sort(SORTERS.importance).map((t) => <Row key={t.id} t={t} hv={hv} onToggle={() => toggle.mutate(t)} meta={`prévue le ${shortDate(t.deadlineDate!)}`} />)}
            </Panel>
          )}
          {(upcoming.data?.length ?? 0) > 0 && (
            <Panel title="Rappels à venir" icon={<Bell aria-hidden />}>
              {(upcoming.data ?? []).slice(0, 6).map((r) => (
                <Link key={`${r.id}-${r.fireAt}`} to={`/agenda?tache=${r.taskId}`} className="flex items-center gap-3 rounded-lg px-2 py-1.5 transition-colors duration-200 hover:bg-surface-2/60">
                  <span aria-hidden className={`size-2 shrink-0 rounded-full ${URGENCY[r.urgency].dot}`} />
                  <span className="min-w-0 flex-1 truncate">{r.title}</span>
                  <span className={`text-sm ${URGENCY[r.urgency].text}`}>{URGENCY[r.urgency].label}</span>
                  <span className="meta">{new Date(r.fireAt).toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: tz })}</span>
                </Link>
              ))}
            </Panel>
          )}
        </div>
        <div className="space-y-5">
          <Panel title="À planifier" icon={<Hourglass aria-hidden />} hint="sans date">
            {d.unplanned.length === 0 && <Empty>Tout est planifié</Empty>}
            {d.unplanned.sort(SORTERS.importance).slice(0, 8).map((t) => <Row key={t.id} t={t} hv={hv} onToggle={() => toggle.mutate(t)} meta={t.estimateMinutes ? `≈ ${formatDuration(t.estimateMinutes)}` : t.deadlineDate ? `avant le ${shortDate(t.deadlineDate)}` : ""} />)}
            {d.unplanned.length > 8 && <Link to="/taches" className="block px-2 pt-1 text-sm text-accent">Voir les {d.unplanned.length} tâches à planifier</Link>}
          </Panel>
          <Panel title="Historique" icon={<History aria-hidden />} hint="dernières tâches faites">
            {d.history.length === 0 && <Empty>Aucune tâche terminée pour l'instant</Empty>}
            {d.history.map((t) => <Row key={t.id} t={t} hv={hv} onToggle={() => toggle.mutate(t)} meta={`faite le ${new Date(t.doneAt!).toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: tz })}`} />)}
          </Panel>
        </div>
      </div>

      {dialog && <TaskDialog {...dialog} teams={(teams.data ?? []) as MyTeam[]} meId={me.id} onClose={() => setDialog(null)} />}
    </>
  );
}

type Hv = { meId: number; teamOf: (t: Task) => string | undefined; onOpen: (t: Task) => void };

const isOngoing = (t: Task, now: string) => !!t.startTime && !!t.endTime && t.startTime <= now && now < t.endTime;
/** Index de la 1re tâche horodatée qui commence après maintenant (-1 si aucune). */
const firstAfter = (list: Task[], now: string) => list.findIndex((t) => !!t.startTime && t.startTime > now);
const progress = (t: Task, now: string) => {
  const a = minutes(t.startTime!);
  const b = minutes(t.endTime!);
  return b > a ? Math.min(1, Math.max(0, (minutes(now) - a) / (b - a))) : 0;
};

/** Invitations à rejoindre une équipe : la personne décide (rien ne se fait sans son accord). */
export function InvitationsBanner() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["my-invitations"], queryFn: api.myInvitations, refetchInterval: 5 * 60_000 });
  const answer = useMutation({
    mutationFn: (v: { id: number; a: "accepter" | "refuser" }) => api.answerInvitation(v.id, v.a),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["my-invitations"] });
      qc.invalidateQueries({ queryKey: ["my-teams"] });
      qc.invalidateQueries({ queryKey: ["tasks"] });
    },
  });
  if (!q.data?.length) return null;
  return (
    <section aria-label="Invitations" className="pop mb-5 rounded-xl border border-accent/30 bg-accent-soft/50 p-3">
      <h2 className="mb-1.5 flex items-center gap-2 px-1 text-base"><Users aria-hidden className="size-[18px] text-accent" strokeWidth={1.75} />Invitations <span className="font-sans text-sm text-ink-2">· {q.data.length}</span></h2>
      <ul className="space-y-1">
        {q.data.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-surface/80 px-2.5 py-1.5">
            <span className="min-w-0 flex-1"><strong className="font-medium">{i.invitedBy}</strong> vous invite à rejoindre l'équipe <strong className="font-medium">{i.teamName}</strong>{i.role === "responsable" ? " comme responsable" : ""}.</span>
            <span className="flex gap-1">
              <button className="btn-primary h-8 px-3 text-sm" disabled={answer.isPending} onClick={() => answer.mutate({ id: i.id, a: "accepter" })}><Check aria-hidden />Accepter</button>
              <button className="btn-ghost h-8 px-2 text-sm" disabled={answer.isPending} onClick={() => answer.mutate({ id: i.id, a: "refuser" })}>Refuser</button>
            </span>
          </li>
        ))}
      </ul>
      <ErrorText error={answer.error} />
    </section>
  );
}

/** Tâches d'équipe qui attendent ma réponse : attribuées à moi, ou date proposée par la personne à qui je les ai attribuées. */
function ToDecide({ meId }: { meId: number }) {
  const q = useQuery({ queryKey: ["a-decider"], queryFn: api.toDecide, refetchInterval: 5 * 60_000 });
  if (!q.data?.length) return null;
  return (
    <section aria-label="Tâches à décider" className="pop mb-5 rounded-xl border border-accent/30 bg-accent-soft/30 p-3">
      <h2 className="mb-2 px-1 text-base">À décider <span className="font-sans text-sm text-ink-3">({q.data.length})</span></h2>
      <ul className="grid gap-2 lg:grid-cols-2">
        {q.data.map((t) => (
          <li key={t.id} className="space-y-1.5 rounded-lg bg-surface/80 p-2.5">
            <p className="font-medium">{t.title}</p>
            <Assignments task={t} meId={meId} compact />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Invitations à voir le calendrier personnel de quelqu'un : accepter ou refuser (le serveur vérifie que c'est bien moi). */
function ShareInvites() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["shares"], queryFn: api.shares, refetchInterval: 5 * 60_000 });
  const done = () => { void qc.invalidateQueries({ queryKey: ["shares"] }); };
  const accept = useMutation({ mutationFn: api.acceptShare, onSuccess: done });
  const refuse = useMutation({ mutationFn: api.deleteShare, onSuccess: done });
  const pending = q.data?.received.filter((x) => !x.accepted) ?? [];
  if (!pending.length) return null;
  return (
    <section aria-label="Calendriers partagés avec vous" className="pop mb-5 rounded-xl border border-accent/30 bg-accent-soft/50 p-3">
      <ul className="space-y-1">
        {pending.map((x) => (
          <li key={x.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-surface/80 px-2.5 py-1.5">
            <span className="min-w-0 flex-1"><strong className="font-medium">{x.ownerName}</strong> vous propose de voir son calendrier.</span>
            <span className="flex gap-1">
              <button className="btn-primary h-8 px-3 text-sm" disabled={accept.isPending} onClick={() => accept.mutate(x.id)}><Check aria-hidden />Accepter</button>
              <button className="btn-ghost h-8 px-2 text-sm" disabled={refuse.isPending} onClick={() => refuse.mutate(x.id)}>Refuser</button>
            </span>
          </li>
        ))}
      </ul>
      <ErrorText error={accept.error ?? refuse.error} />
    </section>
  );
}

/** Bandeau du haut : rappels qui sonnent aujourd'hui (ou déjà échus), à traiter tout de suite. */
function TodayReminders({ list, tz }: { list: DueReminder[]; tz: string }) {
  const qc = useQueryClient();
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["reminders-today"] });
    qc.invalidateQueries({ queryKey: ["reminders-due"] });
  };
  const dismiss = useMutation({ mutationFn: api.dismissReminder, onSuccess: refresh });
  const snooze = useMutation({ mutationFn: (id: number) => api.snoozeReminder(id, 60), onSuccess: refresh });
  const urgent = list.some((r) => r.urgency === "urgent");
  return (
    <section aria-label="Rappels du jour" className={`pop mb-5 rounded-xl border p-3 ${urgent ? "border-danger/40 bg-danger-soft" : "border-accent/30 bg-accent-soft/50"}`}>
      <h2 className="mb-1.5 flex items-center gap-2 px-1 text-base">
        <BellRing aria-hidden className={`size-[18px] ${urgent ? "text-danger" : "text-accent"}`} strokeWidth={1.75} />
        Rappels du jour <span className="font-sans text-sm text-ink-2">· {list.length}</span>
      </h2>
      <ul className="stagger space-y-1">
        {list.map((r) => {
          const past = new Date(r.fireAt) <= new Date();
          const at = new Date(r.fireAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: tz });
          return (
            <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-surface/80 px-2.5 py-1.5">
              <span aria-hidden className={`size-2 shrink-0 rounded-full ${URGENCY[r.urgency].dot}`} />
              <span className={`text-sm ${URGENCY[r.urgency].text}`}>{URGENCY[r.urgency].label}</span>
              <span className="min-w-0 flex-1 truncate font-medium">{r.title}</span>
              <span className="meta flex items-center gap-1"><Clock aria-hidden className="size-3.5" strokeWidth={1.5} />{past ? `depuis ${at}` : `à ${at}`} · {reminderText(r)}</span>
              <span className="flex gap-1">
                <Link to={`/agenda?tache=${r.taskId}`} className="btn-ghost h-7 px-2 text-sm"><SquareArrowOutUpRight aria-hidden />Ouvrir</Link>
                <button className="btn-ghost h-7 px-2 text-sm" disabled={snooze.isPending} onClick={() => snooze.mutate(r.id)} title="Revient dans 1 heure"><Clock aria-hidden />1 h</button>
                <button className="btn-ghost h-7 px-2 text-sm" disabled={dismiss.isPending} onClick={() => dismiss.mutate(r.id)}><Check aria-hidden className="text-ok" />Vu</button>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Jauge de charge : couleur selon le taux (vert → bordeaux), texte équivalent au survol et pour les lecteurs d'écran. */
function LoadBar({ planned, dayLength, className }: { planned: number; dayLength: number; className: string }) {
  const lv = loadLevel(planned, dayLength);
  const text = `${planned ? formatDuration(planned) : "0 h"} prévues sur ${formatDuration(dayLength)} : ${lv.label} (${lv.pct} %)`;
  return (
    <div role="meter" aria-label="Charge de la journée" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, lv.pct)} aria-valuetext={text} title={text}
      className={`overflow-hidden rounded-full bg-surface-2 ${className}`}>
      <div className="grow h-full rounded-full transition-[width,background-color] duration-700" style={{ width: `${Math.min(100, lv.pct)}%`, background: lv.color }} />
    </div>
  );
}

function StripItem({ t, hv }: { t: Task; hv: Hv }) {
  const hover = useTaskHover({ task: t, team: hv.teamOf(t), meId: hv.meId, onOpen: () => hv.onOpen(t) });
  const off = t.status === "fait" || t.cancelled;
  return (
    <>
      <button {...hover.bind} onClick={() => hv.onOpen(t)} style={t.cancelled ? undefined : cardGradient(t.labels)}
        className={`legible block w-full truncate rounded border hairline bg-field px-1.5 py-0.5 text-left text-xs ${off ? "text-ink-3 line-through" : "text-ink"} ${t.cancelled ? "opacity-60" : ""}`}>
        {t.cancelled && <Ban aria-label="Annulée" className="mr-1 inline size-3" strokeWidth={1.75} />}
        {t.startTime && <span className="tabular-nums text-ink-2">{t.startTime} </span>}{t.title}
      </button>
      {hover.card}
    </>
  );
}

/** Repère « maintenant » entre deux tâches de la colonne du jour. */
const MiniNow = ({ now }: { now: string }) => (
  <div role="img" aria-label={`Maintenant, ${now}`} className="my-1 flex items-center gap-1">
    <span className="now-dot size-1.5 shrink-0 rounded-full bg-accent" /><span className="h-px flex-1 bg-accent/70" />
  </div>
);

/** Repère « maintenant » posé dans la tâche en cours, à la hauteur du temps écoulé (comme dans l'agenda). */
function InsideNow({ t, now, compact = false }: { t: Task; now: string; compact?: boolean }) {
  const p = progress(t, now);
  return (
    <div role="img" aria-label={`Maintenant, ${now} : tâche en cours`} className={`pointer-events-none absolute right-0 z-10 flex items-center gap-1 ${compact ? "left-0" : "-left-[20px]"}`}
      style={{ top: `calc(${p * 100}% - ${compact ? 1 : 5}px)` }}>
      <span className={`now-dot shrink-0 rounded-full bg-accent ${compact ? "size-1.5" : "size-2.5 ring-2 ring-surface"}`} />
      <span className="h-0.5 flex-1 bg-accent/80" />
      {!compact && <span className="rounded bg-accent px-1 text-[0.6875rem] leading-4 text-on-accent tabular-nums">{now}</span>}
    </div>
  );
}

function Stat({ label, value, sub, alert, children }: { label: string; value: ReactNode; sub: string; alert?: ReactNode; children?: ReactNode }) {
  return (
    <div className="card p-4">
      <p className="flex min-h-5 items-center justify-between gap-2 text-sm text-ink-2">{label}{alert}</p>
      <p className="mt-0.5 font-display text-[2rem] leading-tight text-ink tabular-nums">{value}</p>
      <p className="text-sm text-ink-3">{sub}</p>
      {children}
    </div>
  );
}

function Panel({ title, icon, hint, action, children }: { title: string; icon: ReactNode; hint?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="card p-4" aria-label={title}>
      <div className="mb-2 flex items-center justify-between gap-2 px-2">
        <h2 className="flex items-center gap-2 text-lg [&_svg]:size-[18px] [&_svg]:stroke-[1.5] [&_svg]:text-ink-2">{icon}{title}{hint && <span className="font-sans text-sm text-ink-3">· {hint}</span>}</h2>
        {action}
      </div>
      <div className="space-y-0.5">{children}</div>
    </section>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p className="px-2 py-2 text-sm text-ink-3">{children}</p>;

/** Ligne de liste : étiquettes d'abord, puis les icônes (importante, équipe), puis le titre. */
function Row({ t, meta, hv, onToggle }: { t: Task; meta: string; hv: Hv; onToggle: () => void }) {
  const team = hv.teamOf(t);
  const hover = useTaskHover({ task: t, team, meId: hv.meId, onOpen: () => hv.onOpen(t) });
  return (
    <div className="group flex items-center gap-2 rounded-lg px-2 py-1.5 transition-colors duration-200 hover:bg-surface-2/60">
      <button className="btn-icon h-7 w-7 shrink-0" aria-label={t.status === "fait" ? `Rouvrir ${t.title}` : `Marquer ${t.title} comme faite`}
        title={!t.canEdit ? "Droit « Modifier » requis sur ce calendrier" : t.status === "fait" ? "Rouvrir" : "Faite"} onClick={onToggle} disabled={!t.canEdit}>
        {t.status === "fait" ? <Check aria-hidden className="tick text-ok" /> : <Circle aria-hidden />}
      </button>
      <button {...hover.bind} className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => hv.onOpen(t)}>
        {t.labels.slice(0, 2).map((l) => <span key={l.id} className="hidden shrink-0 sm:block"><LabelBadge label={l} /></span>)}
        {t.important && <Flame aria-label="Importante" className="size-4 shrink-0 text-danger" strokeWidth={1.5} />}
        {team && <Users aria-label={`Équipe ${team}`} className="size-3.5 shrink-0 text-ink-3" strokeWidth={1.5} />}
        <span className={`truncate ${t.status === "fait" ? "text-ink-3 line-through" : "text-ink"}`}>{t.title}</span>
      </button>
      <span className="meta shrink-0">{meta}</span>
      {hover.card}
    </div>
  );
}

function Today({ tasks, today, now, absent, hv, onToggle, onAdd }: { tasks: Task[]; today: string; now: string; absent: string[]; hv: Hv; onToggle: (t: Task) => void; onAdd: () => void }) {
  const allDay = tasks.filter((t) => !t.startTime || (t.deadlineDate === today && t.date !== today));
  const timed = tasks.filter((t) => t.startTime && t.date === today);
  const ongoing = timed.findIndex((t) => !t.cancelled && isOngoing(t, now));
  const before = ongoing < 0 ? firstAfter(timed, now) : -1;
  const [title, setTitle] = useState("");
  const qc = useQueryClient();
  const add = useMutation({ mutationFn: () => api.createTask({ title, date: today }), onSuccess: () => { setTitle(""); qc.invalidateQueries({ queryKey: ["tasks"] }); } });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (title.trim()) add.mutate();
  };
  return (
    <section aria-label="Aujourd'hui" className="card relative overflow-hidden p-4">
      <Halftone shape="coin" cols={26} rows={18} className="pointer-events-none absolute -top-2 right-0 h-36 w-52 text-dot opacity-25" />
      <h2 className="relative">Aujourd'hui</h2>
      <p className="relative mb-3 text-sm text-ink-2">{tasks.length ? `${tasks.filter(open).length} à faire · il est ${now}` : `Rien de prévu · il est ${now}`}</p>
      {absent.map((a) => <p key={a} className="absence-hatch relative mb-2 flex items-center gap-1.5 rounded-md px-2 py-1 text-sm text-ink-2"><CalendarOff aria-hidden className="size-4" strokeWidth={1.5} />{a}</p>)}
      {allDay.length > 0 && (
        <ul className="mb-3 space-y-1.5">
          {allDay.map((t) => (
            <li key={`j-${t.id}`}><TodayItem t={t} when={t.deadlineDate === today && t.date !== today ? `Échéance${t.deadlineTime ? ` ${t.deadlineTime}` : ""}` : "Journée"} hv={hv} onToggle={onToggle} /></li>
          ))}
        </ul>
      )}
      {/* Frise du jour : rail à gauche, un point par créneau ; le repère « maintenant » descend avec l'heure, comme dans l'agenda. */}
      <div className="max-h-72 overflow-y-auto">
        <ol className="stagger relative space-y-1.5 py-1 pl-6">
          <span aria-hidden className="absolute top-0 bottom-0 left-[8px] w-0.5 rounded-full bg-surface-2" />
          {timed.map((t, i) => {
            const past = !!t.endTime && t.endTime <= now;
            return (
              <li key={t.id} className="relative">
                {i === before && <NowMark now={now} />}
                <span aria-hidden className={`absolute bottom-[21px] -left-[20px] size-2.5 rounded-full ring-2 ring-surface ${past || t.cancelled ? "bg-control" : "bg-accent"}`} />
                <TodayItem t={t} when={`${t.startTime}–${t.endTime}`} hv={hv} onToggle={onToggle} past={past} />
                {i === ongoing && <InsideNow t={t} now={now} />}
              </li>
            );
          })}
          {ongoing < 0 && before < 0 && <li className="relative"><NowMark now={now} /></li>}
        </ol>
      </div>
      <form onSubmit={submit} className="mt-3 flex gap-2">
        <input className="input" placeholder="Ajouter pour aujourd'hui" aria-label="Titre d'une tâche pour aujourd'hui" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
        <button className="btn-secondary shrink-0" disabled={!title.trim() || add.isPending} title={title.trim() ? "Ajouter" : "Saisissez d'abord un titre"} aria-label="Ajouter"><Plus aria-hidden /></button>
        <button type="button" className="btn-ghost shrink-0" onClick={onAdd}>Détails…</button>
      </form>
    </section>
  );
}

const NowMark = ({ now }: { now: string }) => (
  <div role="img" className="relative -ml-[20px] mb-1.5 flex h-4 items-center gap-1.5 text-xs text-accent" aria-label={`Maintenant, ${now}`}>
    <span className="now-dot size-2.5 shrink-0 rounded-full bg-accent ring-2 ring-surface" /><span className="h-0.5 flex-1 rounded-full bg-accent/60" /><span className="tabular-nums">{now}</span>
  </div>
);

function TodayItem({ t, when, hv, onToggle, past = false }: { t: Task; when: string; hv: Hv; onToggle: (t: Task) => void; past?: boolean }) {
  const hover = useTaskHover({ task: t, team: hv.teamOf(t), meId: hv.meId, onOpen: () => hv.onOpen(t) });
  const plain = t.important || past || t.cancelled;
  return (
    <div className={`flex items-center gap-2 rounded-lg border hairline bg-field px-2 py-1.5 ${t.important && !t.cancelled ? "important" : ""} ${past ? "past-hatch opacity-80" : ""} ${t.cancelled ? "opacity-60" : ""}`} style={plain ? undefined : cardGradient(t.labels)}>
      <button className="btn-icon h-7 w-7 shrink-0" aria-label={t.status === "fait" ? `Rouvrir ${t.title}` : `Marquer ${t.title} comme faite`}
        title={!t.canEdit ? "Droit « Modifier » requis sur ce calendrier" : t.cancelled ? "Tâche annulée : rétablissez-la d'abord (survol)" : undefined} onClick={() => onToggle(t)} disabled={!t.canEdit || t.cancelled}>
        {t.cancelled ? <Ban aria-hidden /> : t.status === "fait" ? <Check aria-hidden className="tick text-ok" /> : <Circle aria-hidden />}
      </button>
      {t.labels.slice(0, 2).map((l) => <LabelBadge key={l.id} label={l} />)}
      {t.important && <Flame aria-label="Importante" className="size-4 shrink-0 text-danger" strokeWidth={1.5} />}
      <button {...hover.bind} className="legible min-w-0 flex-1 text-left" onClick={() => hv.onOpen(t)}>
        <span className="block text-xs text-ink-2 tabular-nums">{when}{t.cancelled && " · annulée"}</span>
        <span className={`block truncate ${t.status === "fait" || t.cancelled ? "text-ink-3 line-through" : ""}`}>{t.title}</span>
      </button>
      {hover.card}
    </div>
  );
}
