import type { Me, MyTeam, Task } from "@vaeom/shared";
import { formatDuration } from "@vaeom/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CalendarClock, CalendarOff, Check, Circle, Flag, Flame, History, Hourglass, Plus, Users } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { Link } from "react-router";
import { api } from "../api";
import { absenceText } from "../components/AbsenceDialog";
import { ErrorText } from "../components/Form";
import { HealthAlert } from "../components/HealthAlert";
import { Halftone } from "../components/Halftone";
import { LabelBadge, cardGradient } from "../components/LabelBadge";
import { URGENCY } from "../components/Reminders";
import { type Draft, TaskDialog } from "../components/TaskDialog";
import { useTaskHover } from "../components/TaskHover";
import { useToast } from "../components/Toast";
import { addDays, addMonths, dayName, dayNum, isWeekend, longDate, minutes, nowTime, periodLabel, range, startOfMonth, startOfWeek, weekDays } from "../lib/dates";
import { loadLevel } from "../lib/load";
import { usePrefs } from "../lib/prefs";

const durationOf = (t: Task) => (t.startTime && t.endTime ? minutes(t.endTime) - minutes(t.startTime) : (t.estimateMinutes ?? 0));
const live = (t: Task) => !t.cancelled;
const open = (t: Task) => t.status !== "fait" && !t.cancelled;
const shortDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" });

export function Dashboard({ me }: { me: Me }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { prefs } = usePrefs();
  const ctx = useQuery({ queryKey: ["calendar-context"], queryFn: api.calendarContext, staleTime: 60_000 });
  const today = ctx.data?.today ?? new Date().toISOString().slice(0, 10);
  const tz = ctx.data?.timezone ?? "Europe/Paris";
  const week = range(startOfWeek(today), 7);
  // Bandeau « semaine » : semaine civile ou fenêtre glissante qui commence aujourd'hui (ou hier), selon la préférence.
  const shownDays = weekDays(today, prefs.weekStart, prefs.weekends);
  const span0 = shownDays[0]! < week[0]! ? shownDays[0]! : week[0]!;
  const span1 = shownDays.at(-1)! > week[6]! ? shownDays.at(-1)! : week[6]!;
  const all = useQuery({ queryKey: ["tasks", "all"], queryFn: () => api.tasks(), enabled: ctx.isSuccess });
  const teams = useQuery({ queryKey: ["my-teams"], queryFn: api.myTeams });
  const upcoming = useQuery({ queryKey: ["reminders-upcoming"], queryFn: () => api.upcomingReminders(14) });
  const due = useQuery({ queryKey: ["reminders-due"], queryFn: api.dueReminders });
  const absences = useQuery({ queryKey: ["absences", span0, span1, undefined], queryFn: () => api.absences(span0, span1), enabled: ctx.isSuccess });
  const [dialog, setDialog] = useState<{ task?: Task; draft?: Draft } | null>(null);
  const [span, setSpan] = useState<"semaine" | "mois">("semaine");
  const toggle = useMutation({
    mutationFn: (t: Task) => api.patchTask(t.id, { status: t.status === "fait" ? "a_faire" : "fait" }),
    onSuccess: (_r, t) => {
      qc.invalidateQueries({ queryKey: ["tasks"] });
      toast({ message: t.status === "fait" ? "Tâche rouverte" : "Tâche marquée faite", undo: () => api.patchTask(t.id, { status: t.status }).then(() => qc.invalidateQueries({ queryKey: ["tasks"] })) });
    },
  });
  // Durée de la journée de travail (préférence) : sert de référence au « temps prévu ».
  const dayLength = Math.max(60, minutes(prefs.dayEnd) - minutes(prefs.dayStart));

  const d = (() => {
    const list = (all.data ?? []).filter(live);
    const inRange = (x: string | null, a: string, b: string) => !!x && x >= a && x <= b;
    const weekTasks = list.filter((t) => inRange(t.date, week[0]!, week[6]!));
    const todayTasks = list.filter((t) => t.date === today || t.deadlineDate === today).sort((a, b) => (a.startTime ?? "").localeCompare(b.startTime ?? ""));
    const overdue = list.filter((t) => open(t) && t.deadlineDate && t.deadlineDate < today);
    const deadlines = list.filter((t) => open(t) && inRange(t.deadlineDate, week[0]!, week[6]!));
    const unplanned = list.filter((t) => open(t) && !t.date);
    const end = span === "semaine" ? week[6]! : addDays(addMonths(startOfMonth(today), 1), -1);
    const todo = list.filter((t) => open(t) && inRange(t.date, today, end)).sort((a, b) => `${a.date}${a.startTime ?? ""}`.localeCompare(`${b.date}${b.startTime ?? ""}`));
    const history = list.filter((t) => t.status === "fait" && t.doneAt).sort((a, b) => b.doneAt!.localeCompare(a.doneAt!)).slice(0, 8);
    const load = new Map(range(span0, Math.round((Date.parse(span1) - Date.parse(span0)) / 864e5) + 1).map((day) => [day, list.filter((t) => t.date === day && open(t)).reduce((n, t) => n + durationOf(t), 0)]));
    return {
      weekTasks, todayTasks, overdue, deadlines, unplanned, todo, history, load,
      doneWeek: weekTasks.filter((t) => t.status === "fait").length,
      importantWeek: weekTasks.filter((t) => open(t) && t.important).length,
      plannedToday: load.get(today) ?? 0,
      plannedWeek: week.reduce((a, day) => a + (load.get(day) ?? 0), 0),
    };
  })();
  const pct = d.weekTasks.length ? Math.round((d.doneWeek / d.weekTasks.length) * 100) : 0;
  const workdays = week.filter((x) => !isWeekend(x)).length;
  const todayLoad = loadLevel(d.plannedToday, dayLength);
  const openTask = (t: Task) => setDialog({ task: t });
  const teamOf = (t: Task) => teams.data?.find((x) => x.id === t.teamId)?.name;
  const hv = { meId: me.id, teamOf, onOpen: openTask };

  return (
    <>
      <header className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-ink-2">{longDate(today)}</p>
          <h1>{periodLabel("semaine", today)}</h1>
        </div>
        <button className="btn-primary" onClick={() => setDialog({ draft: { date: today } })}><Plus aria-hidden />Nouvelle tâche</button>
      </header>
      <ErrorText error={ctx.error ?? all.error} />

      {/* 1. L'essentiel : quatre chiffres compacts et la journée */}
      <div className="mb-5 grid items-start gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <section aria-label="La semaine en chiffres" className="grid grid-cols-2 gap-3">
          <Stat label="À faire cette semaine" value={d.weekTasks.length - d.doneWeek} sub={d.importantWeek ? `dont ${d.importantWeek} importante${d.importantWeek > 1 ? "s" : ""}` : "aucune importante"} />
          <Stat label="Faites" value={d.doneWeek} sub={d.weekTasks.length ? `sur ${d.weekTasks.length} · ${pct} %` : "rien de prévu"}>
            <Bar pct={pct} className="bg-ok" />
          </Stat>
          <Stat label="Temps prévu aujourd'hui" alert={todayLoad.overloaded && <HealthAlert size="sm" planned={formatDuration(d.plannedToday)} />} value={<>{formatDuration(d.plannedToday || 0).replace("0 min", "0 h")}<span className="text-lg text-ink-3"> / {formatDuration(dayLength)}</span></>}
            sub={`semaine : ${d.plannedWeek ? formatDuration(d.plannedWeek) : "0 h"} sur ${formatDuration(dayLength * workdays)}`}>
            <LoadBar planned={d.plannedToday} dayLength={dayLength} className="mt-2 h-1.5" />
          </Stat>
          <Stat label="Échéances cette semaine" value={d.deadlines.length} sub={d.overdue.length ? `${d.overdue.length} dépassée${d.overdue.length > 1 ? "s" : ""}` : "aucune dépassée"} />
        </section>
        <Today tasks={d.todayTasks} today={today} tz={tz} absent={(absences.data ?? []).filter((a) => a.startDate <= today && a.endDate >= today).map(absenceText)}
          hv={hv} onToggle={(t) => toggle.mutate(t)} onAdd={() => setDialog({ draft: { date: today } })} />
      </div>

      {/* 2. La semaine, jour par jour (week-ends selon la préférence de l'agenda) */}
      <section aria-label="La semaine" className="card mb-5 p-4">
        <div className="mb-3 flex items-baseline justify-between px-1">
          <h2>{prefs.weekStart === "lundi" ? "La semaine" : "Les prochains jours"}</h2>
          <Link to="/agenda" className="text-sm text-accent underline-offset-4 hover:underline">Ouvrir l'agenda</Link>
        </div>
        <ol className="grid gap-2" style={{ gridTemplateColumns: `repeat(${shownDays.length}, minmax(0,1fr))` }}>
          {shownDays.map((x) => {
            const items = (all.data ?? []).filter((t) => live(t) && t.date === x).sort((a, b) => (a.startTime ?? "").localeCompare(b.startTime ?? ""));
            const load = d.load.get(x) ?? 0;
            const lv = loadLevel(load, dayLength);
            const abs = (absences.data ?? []).filter((a) => a.startDate <= x && a.endDate >= x);
            return (
              <li key={x} className={`min-w-0 rounded-lg p-2 ${x === today ? "bg-accent-soft/40 shadow-[inset_0_0_0_1.5px_rgb(168_65_14/0.35)]" : x < today ? "past-hatch" : "bg-surface-2/30"}`}>
                <p className="flex items-baseline justify-between text-sm">
                  <span className={x === today ? "font-medium text-accent" : "text-ink-2"}>{x === today ? "Aujourd'hui" : dayName(x)}</span>
                  <span className="flex items-center gap-0.5 tabular-nums text-ink-3">{lv.overloaded && x >= today && <HealthAlert size="sm" planned={formatDuration(load)} />}{dayNum(x)}</span>
                </p>
                <LoadBar planned={load} dayLength={dayLength} className="mt-1.5 h-1" />
                <ul className="mt-2 space-y-1">
                  {abs.map((a) => <li key={a.id} className="absence-hatch flex items-center gap-1 truncate rounded px-1.5 py-0.5 text-xs text-ink-2"><CalendarOff aria-hidden className="size-3 shrink-0" strokeWidth={1.5} />{absenceText(a)}</li>)}
                  {items.slice(0, 4).map((t) => (
                    <li key={t.id}><StripItem t={t} hv={hv} /></li>
                  ))}
                  {items.length > 4 && <li className="px-1.5 text-xs text-ink-3">+ {items.length - 4}</li>}
                  {items.length === 0 && abs.length === 0 && <li className="px-1.5 text-xs text-ink-3">{x < today ? "—" : "libre"}</li>}
                </ul>
              </li>
            );
          })}
        </ol>
      </section>

      {/* 3. Listes : à faire (semaine ou mois), rappels, à planifier, historique */}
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
            {d.todo.length === 0 && <Empty>Rien d'autre {span === "semaine" ? "cette semaine" : "ce mois-ci"}</Empty>}
            {d.todo.slice(0, 12).map((t) => <Row key={t.id} t={t} hv={hv} onToggle={() => toggle.mutate(t)} meta={`${t.date === today ? "Auj." : `${dayName(t.date!)} ${dayNum(t.date!)}`}${t.startTime ? ` · ${t.startTime}` : ""}`} />)}
            {d.todo.length > 12 && <Link to="/taches" className="block px-2 pt-1 text-sm text-accent">Voir les {d.todo.length} tâches</Link>}
          </Panel>
          {d.overdue.length > 0 && (
            <Panel title="Échéance dépassée" icon={<Flag aria-hidden />} hint="à replanifier ou à terminer">
              {d.overdue.map((t) => <Row key={t.id} t={t} hv={hv} onToggle={() => toggle.mutate(t)} meta={`prévue le ${shortDate(t.deadlineDate!)}`} />)}
            </Panel>
          )}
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
        </div>
        <div className="space-y-5">
          <Panel title="À planifier" icon={<Hourglass aria-hidden />} hint="sans date">
            {d.unplanned.length === 0 && <Empty>Tout est planifié</Empty>}
            {d.unplanned.slice(0, 8).map((t) => <Row key={t.id} t={t} hv={hv} onToggle={() => toggle.mutate(t)} meta={t.estimateMinutes ? `≈ ${formatDuration(t.estimateMinutes)}` : t.deadlineDate ? `avant le ${shortDate(t.deadlineDate)}` : ""} />)}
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

/** Jauge de charge : couleur selon le taux (vert → bordeaux), texte équivalent au survol et pour les lecteurs d'écran. */
function LoadBar({ planned, dayLength, className }: { planned: number; dayLength: number; className: string }) {
  const lv = loadLevel(planned, dayLength);
  const text = `${planned ? formatDuration(planned) : "0 h"} prévues sur ${formatDuration(dayLength)} : ${lv.label} (${lv.pct} %)`;
  return (
    <div role="meter" aria-label="Charge de la journée" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, lv.pct)} aria-valuetext={text} title={text}
      className={`overflow-hidden rounded-full bg-surface-2 ${className}`}>
      <div className="h-full rounded-full transition-[width,background-color] duration-700" style={{ width: `${Math.min(100, lv.pct)}%`, background: lv.color }} />
    </div>
  );
}

function StripItem({ t, hv }: { t: Task; hv: Hv }) {
  const hover = useTaskHover({ task: t, team: hv.teamOf(t), meId: hv.meId, onOpen: () => hv.onOpen(t) });
  return (
    <>
      <button {...hover.bind} onClick={() => hv.onOpen(t)} style={cardGradient(t.labels)}
        className={`block w-full truncate rounded border hairline bg-field px-1.5 py-0.5 text-left text-xs ${t.status === "fait" ? "text-ink-3 line-through" : "text-ink"}`}>
        {t.startTime && <span className="tabular-nums text-ink-2">{t.startTime} </span>}{t.title}
      </button>
      {hover.card}
    </>
  );
}

const Bar = ({ pct, className }: { pct: number; className: string }) => (
  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2"><div className={`h-full rounded-full transition-[width] duration-700 ${className}`} style={{ width: `${pct}%` }} /></div>
);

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

function Row({ t, meta, hv, onToggle }: { t: Task; meta: string; hv: Hv; onToggle: () => void }) {
  const team = hv.teamOf(t);
  const hover = useTaskHover({ task: t, team, meId: hv.meId, onOpen: () => hv.onOpen(t) });
  return (
    <div className="group flex items-center gap-2 rounded-lg px-2 py-1.5 transition-colors duration-200 hover:bg-surface-2/60">
      <button className="btn-icon h-7 w-7 shrink-0" aria-label={t.status === "fait" ? `Rouvrir ${t.title}` : `Marquer ${t.title} comme faite`}
        title={!t.canEdit ? "Droit « Modifier » requis sur ce calendrier" : t.status === "fait" ? "Rouvrir" : "Faite"} onClick={onToggle} disabled={!t.canEdit}>
        {t.status === "fait" ? <Check aria-hidden className="text-ok" /> : <Circle aria-hidden />}
      </button>
      <button {...hover.bind} className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => hv.onOpen(t)}>
        <span className={`truncate ${t.status === "fait" ? "text-ink-3 line-through" : "text-ink"}`}>{t.title}</span>
        {t.important && <Flame aria-label="Importante" className="size-4 shrink-0 text-danger" strokeWidth={1.5} />}
        {team && <Users aria-label={`Équipe ${team}`} className="size-3.5 shrink-0 text-ink-3" strokeWidth={1.5} />}
        {t.labels[0] && <span className="hidden shrink-0 sm:block"><LabelBadge label={t.labels[0]} /></span>}
      </button>
      <span className="meta shrink-0">{meta}</span>
      {hover.card}
    </div>
  );
}

function Today({ tasks, today, tz, absent, hv, onToggle, onAdd }: { tasks: Task[]; today: string; tz: string; absent: string[]; hv: Hv; onToggle: (t: Task) => void; onAdd: () => void }) {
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
      {/* Frise du jour : rail à gauche, un point par créneau centré sur le rail, repère « maintenant » à sa place. */}
      <div className="max-h-72 overflow-y-auto">
        <ol className="relative space-y-1.5 py-1 pl-6">
          <span aria-hidden className="absolute top-0 bottom-0 left-[8px] w-0.5 rounded-full bg-surface-2" />
          {timed.map((t, i) => {
            const past = !!t.endTime && t.endTime <= now;
            return (
              <li key={t.id} className="relative">
                {i === nowIndex && <NowMark now={now} />}
                <span aria-hidden className={`absolute bottom-[22px] -left-[20px] size-2.5 rounded-full ring-2 ring-surface ${past ? "bg-control" : "bg-accent"}`} />
                <TodayItem t={t} when={`${t.startTime}–${t.endTime}`} hv={hv} onToggle={onToggle} past={past} />
              </li>
            );
          })}
          {(nowIndex === -1 || timed.length === 0) && <li className="relative"><NowMark now={now} /></li>}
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
    <span className="size-2.5 shrink-0 rounded-full bg-accent ring-2 ring-surface" /><span className="h-0.5 flex-1 rounded-full bg-accent/60" /><span className="tabular-nums">{now}</span>
  </div>
);

function TodayItem({ t, when, hv, onToggle, past = false }: { t: Task; when: string; hv: Hv; onToggle: (t: Task) => void; past?: boolean }) {
  const hover = useTaskHover({ task: t, team: hv.teamOf(t), meId: hv.meId, onOpen: () => hv.onOpen(t) });
  return (
    <div className={`flex items-center gap-2 rounded-lg border hairline bg-field px-2 py-1.5 ${t.important ? "important" : ""} ${past ? "past-hatch opacity-80" : ""}`} style={t.important || past ? undefined : cardGradient(t.labels)}>
      <button className="btn-icon h-7 w-7 shrink-0" aria-label={t.status === "fait" ? `Rouvrir ${t.title}` : `Marquer ${t.title} comme faite`}
        title={!t.canEdit ? "Droit « Modifier » requis sur ce calendrier" : undefined} onClick={() => onToggle(t)} disabled={!t.canEdit}>
        {t.status === "fait" ? <Check aria-hidden className="text-ok" /> : <Circle aria-hidden />}
      </button>
      <button {...hover.bind} className="min-w-0 flex-1 text-left" onClick={() => hv.onOpen(t)}>
        <span className="block text-xs text-ink-2 tabular-nums">{when}</span>
        <span className={`block truncate ${t.status === "fait" ? "text-ink-3 line-through" : ""}`}>{t.title}</span>
      </button>
      {t.labels[0] && <LabelBadge label={t.labels[0]} />}
      {t.important && <Flame aria-label="Importante" className="size-4 shrink-0 text-danger" strokeWidth={1.5} />}
      {hover.card}
    </div>
  );
}
