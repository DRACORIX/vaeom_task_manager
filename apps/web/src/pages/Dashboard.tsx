import type { Me, MyTeam, Task } from "@vaeom/shared";
import { formatDuration } from "@vaeom/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CalendarClock, Check, Circle, Flag, Flame, Hourglass, Plus, Users } from "lucide-react";
import { type FormEvent, type ReactNode, useMemo, useState } from "react";
import { Link } from "react-router";
import { api } from "../api";
import { ErrorText } from "../components/Form";
import { Halftone } from "../components/Halftone";
import { LabelBadge } from "../components/LabelBadge";
import { URGENCY } from "../components/Reminders";
import { type Draft, TaskDialog } from "../components/TaskDialog";
import { dayName, dayNum, longDate, minutes, nowTime, periodLabel, range, startOfWeek } from "../lib/dates";

const durationOf = (t: Task) => (t.startTime && t.endTime ? minutes(t.endTime) - minutes(t.startTime) : (t.estimateMinutes ?? 0));
const open = (t: Task) => t.status !== "fait";
const DAY_CAPACITY = 7 * 60; // repère neutre pour la jauge de charge (7 h)

export function Dashboard({ me }: { me: Me }) {
  const qc = useQueryClient();
  const ctx = useQuery({ queryKey: ["calendar-context"], queryFn: api.calendarContext, staleTime: 60_000 });
  const today = ctx.data?.today ?? new Date().toISOString().slice(0, 10);
  const tz = ctx.data?.timezone ?? "Europe/Paris";
  const week = range(startOfWeek(today), 7);
  const all = useQuery({ queryKey: ["tasks", "all"], queryFn: () => api.tasks(), enabled: ctx.isSuccess });
  const teams = useQuery({ queryKey: ["my-teams"], queryFn: api.myTeams });
  const upcoming = useQuery({ queryKey: ["reminders-upcoming"], queryFn: () => api.upcomingReminders(14) });
  const due = useQuery({ queryKey: ["reminders-due"], queryFn: api.dueReminders });
  const [dialog, setDialog] = useState<{ task?: Task; draft?: Draft } | null>(null);
  const toggle = useMutation({
    mutationFn: (t: Task) => api.patchTask(t.id, { status: t.status === "fait" ? "a_faire" : "fait" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["tasks"] }),
  });

  const d = useMemo(() => {
    const list = all.data ?? [];
    const inWeek = (x: string | null) => !!x && x >= week[0]! && x <= week[6]!;
    const weekTasks = list.filter((t) => inWeek(t.date));
    const todayTasks = list.filter((t) => t.date === today || t.deadlineDate === today).sort((a, b) => (a.startTime ?? "").localeCompare(b.startTime ?? ""));
    const overdue = list.filter((t) => open(t) && t.deadlineDate && t.deadlineDate < today);
    const deadlines = list.filter((t) => open(t) && inWeek(t.deadlineDate));
    const unplanned = list.filter((t) => open(t) && !t.date);
    const later = list.filter((t) => open(t) && t.date && t.date > today && inWeek(t.date)).sort((a, b) => `${a.date}${a.startTime ?? ""}`.localeCompare(`${b.date}${b.startTime ?? ""}`));
    const load = week.map((day) => ({ day, minutes: list.filter((t) => t.date === day && open(t)).reduce((n, t) => n + durationOf(t), 0), count: list.filter((t) => t.date === day).length }));
    return {
      weekTasks, todayTasks, overdue, deadlines, unplanned, later, load,
      doneWeek: weekTasks.filter((t) => t.status === "fait").length,
      importantWeek: weekTasks.filter((t) => open(t) && t.important).length,
      plannedWeek: weekTasks.reduce((n, t) => n + durationOf(t), 0),
    };
  }, [all.data, today, week]);

  // Phrase de charge neutre (CDC §5) : aucun rouge, aucun reproche.
  const workdays = d.load.slice(0, 5);
  const fullest = [...workdays].sort((a, b) => b.minutes - a.minutes)[0];
  const freest = workdays.filter((x) => x.day >= today).sort((a, b) => a.minutes - b.minutes)[0];
  const loadSentence = fullest && fullest.minutes > 0
    ? `${dayName(fullest.day, "long")} est le jour le plus rempli (${formatDuration(fullest.minutes)})${freest && freest.day !== fullest.day ? ` ; ${dayName(freest.day, "long").toLowerCase()} a le plus de place.` : "."}`
    : "Semaine encore libre : un bon moment pour planifier.";
  const pct = d.weekTasks.length ? Math.round((d.doneWeek / d.weekTasks.length) * 100) : 0;

  return (
    <>
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-ink-2">{longDate(today)}</p>
          <h1>{periodLabel("semaine", today)}</h1>
        </div>
        <button className="btn-primary" onClick={() => setDialog({ draft: { date: today } })}><Plus aria-hidden />Nouvelle tâche</button>
      </header>
      <ErrorText error={ctx.error ?? all.error} />

      {/* L'essentiel de la semaine, en grand */}
      <section aria-label="La semaine en chiffres" className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="À faire cette semaine" value={d.weekTasks.length - d.doneWeek} sub={d.importantWeek ? `dont ${d.importantWeek} importante${d.importantWeek > 1 ? "s" : ""}` : "aucune importante"} />
        <Stat label="Faites" value={`${d.doneWeek}`} sub={d.weekTasks.length ? `sur ${d.weekTasks.length} · ${pct} %` : "rien de prévu"}>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-2"><div className="h-full rounded-full bg-ok transition-[width] duration-700" style={{ width: `${pct}%` }} /></div>
        </Stat>
        <Stat label="Temps prévu" value={d.plannedWeek ? formatDuration(d.plannedWeek) : "0 h"} sub="créneaux et durées estimées" />
        <Stat label="Échéances cette semaine" value={d.deadlines.length} sub={d.overdue.length ? `${d.overdue.length} dépassée${d.overdue.length > 1 ? "s" : ""}` : "aucune dépassée"} />
      </section>

      {/* Charge de la semaine */}
      <section aria-label="Charge de la semaine" className="card mb-6">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2>Charge</h2>
          <p className="text-sm text-ink-2">{loadSentence}</p>
        </div>
        <ol className="grid grid-cols-7 gap-2">
          {d.load.map((x) => (
            <li key={x.day} className={`rounded-lg p-2 ${x.day === today ? "bg-accent-soft/40" : ""}`}>
              <Link to="/agenda" className="block">
                <span className="flex items-baseline justify-between text-sm"><span className="text-ink-2">{dayName(x.day)}</span><span className="tabular-nums text-ink-3">{dayNum(x.day)}</span></span>
                <span className="mt-2 flex h-16 flex-col justify-end overflow-hidden rounded-md bg-surface-2/60">
                  <span className="block w-full rounded-md bg-ink-3/45 transition-[height] duration-700" style={{ height: `${Math.min(100, (x.minutes / DAY_CAPACITY) * 100)}%` }} />
                </span>
                <span className="mt-1.5 block text-xs text-ink-2 tabular-nums">{x.minutes ? formatDuration(x.minutes) : "libre"}</span>
              </Link>
            </li>
          ))}
        </ol>
      </section>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <Today tasks={d.todayTasks} today={today} tz={tz} onOpen={(t) => setDialog({ task: t })} onToggle={(t) => toggle.mutate(t)} onAdd={() => setDialog({ draft: { date: today } })} />

        <div className="space-y-5">
          {(due.data?.length ?? 0) + (upcoming.data?.length ?? 0) > 0 && (
            <Panel title="Rappels" icon={<Bell aria-hidden />}>
              {[...(due.data ?? []), ...(upcoming.data ?? [])].slice(0, 6).map((r) => (
                <Link key={`${r.id}-${r.fireAt}`} to={`/agenda?tache=${r.taskId}`} className="flex items-center gap-3 rounded-lg px-2 py-1.5 transition-colors duration-200 hover:bg-surface-2/60">
                  <span aria-hidden className={`size-2 shrink-0 rounded-full ${URGENCY[r.urgency].dot}`} />
                  <span className="min-w-0 flex-1 truncate">{r.title}</span>
                  <span className={`text-sm ${URGENCY[r.urgency].text}`}>{URGENCY[r.urgency].label}</span>
                  <span className="meta">{new Date(r.fireAt) <= new Date() ? "maintenant" : new Date(r.fireAt).toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: tz })}</span>
                </Link>
              ))}
            </Panel>
          )}
          {d.overdue.length > 0 && (
            <Panel title="Échéance dépassée" icon={<Flag aria-hidden />} hint="à replanifier ou à terminer">
              {d.overdue.map((t) => <Row key={t.id} t={t} teams={teams.data} onOpen={() => setDialog({ task: t })} onToggle={() => toggle.mutate(t)} meta={`prévue le ${new Date(`${t.deadlineDate}T12:00:00Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" })}`} />)}
            </Panel>
          )}
          <Panel title="Plus tard cette semaine" icon={<CalendarClock aria-hidden />}>
            {d.later.length === 0 && <Empty>Rien d'autre cette semaine</Empty>}
            {d.later.map((t) => <Row key={t.id} t={t} teams={teams.data} onOpen={() => setDialog({ task: t })} onToggle={() => toggle.mutate(t)} meta={`${dayName(t.date!)} ${dayNum(t.date!)}${t.startTime ? ` · ${t.startTime}` : ""}`} />)}
          </Panel>
          <Panel title="À planifier" icon={<Hourglass aria-hidden />} hint="sans date">
            {d.unplanned.length === 0 && <Empty>Tout est planifié</Empty>}
            {d.unplanned.slice(0, 8).map((t) => <Row key={t.id} t={t} teams={teams.data} onOpen={() => setDialog({ task: t })} onToggle={() => toggle.mutate(t)} meta={t.estimateMinutes ? `≈ ${formatDuration(t.estimateMinutes)}` : t.deadlineDate ? `avant le ${new Date(`${t.deadlineDate}T12:00:00Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" })}` : ""} />)}
            {d.unplanned.length > 8 && <Link to="/taches" className="block px-2 pt-1 text-sm text-accent">Voir les {d.unplanned.length} tâches à planifier</Link>}
          </Panel>
        </div>
      </div>

      {dialog && <TaskDialog {...dialog} teams={(teams.data ?? []) as MyTeam[]} meId={me.id} onClose={() => setDialog(null)} />}
    </>
  );
}

function Stat({ label, value, sub, children }: { label: string; value: ReactNode; sub: string; children?: ReactNode }) {
  return (
    <div className="card relative overflow-hidden">
      <p className="text-sm text-ink-2">{label}</p>
      <p className="mt-1 font-display text-[2.5rem] leading-none text-ink tabular-nums">{value}</p>
      <p className="mt-2 text-sm text-ink-3">{sub}</p>
      {children}
    </div>
  );
}

function Panel({ title, icon, hint, children }: { title: string; icon: ReactNode; hint?: string; children: ReactNode }) {
  return (
    <section className="card p-4" aria-label={title}>
      <h2 className="mb-2 flex items-center gap-2 px-2 text-lg [&_svg]:size-[18px] [&_svg]:stroke-[1.5] [&_svg]:text-ink-2">{icon}{title}{hint && <span className="font-sans text-sm text-ink-3">· {hint}</span>}</h2>
      <div className="space-y-0.5">{children}</div>
    </section>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p className="px-2 py-2 text-sm text-ink-3">{children}</p>;

function Row({ t, meta, teams, onOpen, onToggle }: { t: Task; meta: string; teams?: MyTeam[]; onOpen: () => void; onToggle: () => void }) {
  const team = teams?.find((x) => x.id === t.teamId)?.name;
  return (
    <div className="group flex items-center gap-2 rounded-lg px-2 py-1.5 transition-colors duration-200 hover:bg-surface-2/60">
      <button className="btn-icon h-7 w-7 shrink-0" aria-label={t.status === "fait" ? `Rouvrir ${t.title}` : `Marquer ${t.title} comme faite`} title={t.status === "fait" ? "Rouvrir" : "Faite"} onClick={onToggle} disabled={!t.canEdit}>
        {t.status === "fait" ? <Check aria-hidden className="text-ok" /> : <Circle aria-hidden />}
      </button>
      <button className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={onOpen}>
        <span className={`truncate ${t.status === "fait" ? "text-ink-3 line-through" : "text-ink"}`}>{t.title}</span>
        {t.important && <Flame aria-label="Importante" className="size-4 shrink-0 text-danger" strokeWidth={1.5} />}
        {team && <Users aria-label={`Équipe ${team}`} className="size-3.5 shrink-0 text-ink-3" strokeWidth={1.5} />}
        {t.labels[0] && <span className="hidden shrink-0 sm:block"><LabelBadge label={t.labels[0]} /></span>}
      </button>
      <span className="meta shrink-0">{meta}</span>
    </div>
  );
}

function Today({ tasks, today, tz, onOpen, onToggle, onAdd }: { tasks: Task[]; today: string; tz: string; onOpen: (t: Task) => void; onToggle: (t: Task) => void; onAdd: () => void }) {
  const now = nowTime(tz);
  const allDay = tasks.filter((t) => !t.startTime || (t.deadlineDate === today && t.date !== today));
  const timed = tasks.filter((t) => t.startTime && t.date === today);
  const nowIndex = timed.findIndex((t) => (t.endTime ?? t.startTime!) > now);
  const [title, setTitle] = useState("");
  const qc = useQueryClient();
  const add = useMutation({ mutationFn: () => api.createTask({ title, date: today }), onSuccess: () => { setTitle(""); qc.invalidateQueries({ queryKey: ["tasks"] }); } });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (title.trim()) add.mutate();
  };
  return (
    <section aria-label="Aujourd'hui" className="card relative overflow-hidden">
      <Halftone shape="coin" cols={26} rows={18} className="pointer-events-none absolute -top-2 right-0 h-36 w-52 text-dot opacity-25" />
      <h2 className="relative">Aujourd'hui</h2>
      <p className="relative mb-4 text-sm text-ink-2">{tasks.length ? `${tasks.filter(open).length} à faire · il est ${now}` : `Rien de prévu · il est ${now}`}</p>
      {allDay.length > 0 && (
        <ul className="mb-3 space-y-1.5">
          {allDay.map((t) => (
            <li key={`j-${t.id}`}><TodayItem t={t} when={t.deadlineDate === today && t.date !== today ? `Échéance${t.deadlineTime ? ` ${t.deadlineTime}` : ""}` : "Journée"} onOpen={onOpen} onToggle={onToggle} /></li>
          ))}
        </ul>
      )}
      <ol className="relative space-y-1.5 border-l-2 hairline pl-4">
        {timed.map((t, i) => (
          <li key={t.id} className="relative">
            {i === nowIndex && <NowMark now={now} />}
            <span aria-hidden className={`absolute top-3 -left-[21px] size-2 rounded-full ${t.endTime && t.endTime <= now ? "bg-control" : "bg-accent"}`} />
            <TodayItem t={t} when={`${t.startTime}–${t.endTime}`} onOpen={onOpen} onToggle={onToggle} past={!!t.endTime && t.endTime <= now} />
          </li>
        ))}
        {(nowIndex === -1 || timed.length === 0) && <li className="relative"><NowMark now={now} /></li>}
      </ol>
      <form onSubmit={submit} className="mt-4 flex gap-2">
        <input className="input" placeholder="Ajouter pour aujourd'hui" aria-label="Titre d'une tâche pour aujourd'hui" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
        <button className="btn-secondary shrink-0" disabled={!title.trim() || add.isPending} aria-label="Ajouter"><Plus aria-hidden /></button>
        <button type="button" className="btn-ghost shrink-0" onClick={onAdd}>Détails…</button>
      </form>
    </section>
  );
}

const NowMark = ({ now }: { now: string }) => (
  <div className="relative -ml-[22px] mb-1.5 flex items-center gap-2 text-xs text-accent" aria-label={`Maintenant, ${now}`}>
    <span className="size-2.5 rounded-full bg-accent" /><span className="h-0.5 flex-1 bg-accent/60" /><span className="tabular-nums">{now}</span>
  </div>
);

function TodayItem({ t, when, onOpen, onToggle, past = false }: { t: Task; when: string; onOpen: (t: Task) => void; onToggle: (t: Task) => void; past?: boolean }) {
  return (
    <div className={`flex items-center gap-2 rounded-lg border hairline bg-field px-2 py-1.5 ${t.important ? "important" : ""} ${past ? "opacity-75" : ""}`}>
      <button className="btn-icon h-7 w-7 shrink-0" aria-label={t.status === "fait" ? `Rouvrir ${t.title}` : `Marquer ${t.title} comme faite`} onClick={() => onToggle(t)} disabled={!t.canEdit}>
        {t.status === "fait" ? <Check aria-hidden className="text-ok" /> : <Circle aria-hidden />}
      </button>
      <button className="min-w-0 flex-1 text-left" onClick={() => onOpen(t)}>
        <span className="block text-xs text-ink-2 tabular-nums">{when}</span>
        <span className={`block truncate ${t.status === "fait" ? "text-ink-3 line-through" : ""}`}>{t.title}</span>
      </button>
      {t.labels[0] && <LabelBadge label={t.labels[0]} />}
      {t.important && <Flame aria-label="Importante" className="size-4 shrink-0 text-danger" strokeWidth={1.5} />}
    </div>
  );
}

