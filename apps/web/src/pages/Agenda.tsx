import type { Absence, Holiday, Me, MyTeam, Task } from "@vaeom/shared";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Bell, CalendarDays, CalendarOff, Check, ChevronLeft, ChevronRight, Flag, Flame, Plus, UserRound, Users } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { api } from "../api";
import { AbsenceDialog, absenceText } from "../components/AbsenceDialog";
import { DisplayMenu } from "../components/DisplayMenu";
import { Skeleton } from "../components/Skeleton";
import { ErrorText } from "../components/Form";
import { LabelBadge, taskSurface } from "../components/LabelBadge";
import { type Draft, TaskDialog } from "../components/TaskDialog";
import { useTaskHover } from "../components/TaskHover";
import {
  type View, addDays, addMonths, dayName, dayNum, hhmm, isWeekend, lanes, longDate, minutes, monthGrid, monthTitle, nowTime, periodLabel, shift,
  startOfMonth, visibleDays, spanLabel, weekDays,
} from "../lib/dates";
import { usePrefs } from "../lib/prefs";

const VIEWS: { id: View; label: string; key: string }[] = [
  { id: "trimestre", label: "3 mois", key: "1" },
  { id: "mois", label: "Mois", key: "2" },
  { id: "semaine", label: "Semaine", key: "3" },
  { id: "jour", label: "Jour", key: "4" },
];
const HOUR_PX = 48;
/** « 08:00 » → « 8 h », « 17:30 » → « 17 h 30 ». */

function load<T>(k: string, d: T): T {
  try {
    const v = localStorage.getItem(k);
    return v === null ? d : (JSON.parse(v) as T);
  } catch {
    return d;
  }
}
function save(k: string, v: unknown) {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* stockage indisponible : préférence non mémorisée */
  }
}

/** Une entrée d'un jour : la tâche prévue ce jour, ou son échéance (marqueur distinct). */
type Entry = { task: Task; kind: "prevue" | "echeance" };
type Ctx = { teamName: (id: number | null) => string | undefined; onOpen: (t: Task) => void; meId: number; onAbsence: (a: Absence) => void; today: string };
type Days = { byDay: Map<string, Entry[]>; holidayOf: Map<string, Holiday>; absOf: Map<string, Absence[]> };

export function Agenda({ me }: { me: Me }) {
  const ctx = useQuery({ queryKey: ["calendar-context"], queryFn: api.calendarContext, staleTime: 60_000 });
  const today = ctx.data?.today ?? new Date().toISOString().slice(0, 10);
  const tz = ctx.data?.timezone ?? "Europe/Paris";
  const { prefs, ready: prefsReady } = usePrefs();
  const [view, setView] = useState<View>(() => load("agenda.vue", "mois"));
  const [cursor, setCursor] = useState<string | null>(null);
  const [params, setParams] = useSearchParams();
  const [calendar, setCalendar] = useState<string>(() => params.get("calendrier") ?? load("agenda.calendrier", "tout"));
  // Deuxième calendrier affiché en même temps ("" = aucun).
  const [second, setSecond] = useState<string>(() => (params.get("calendrier") ? "" : load("agenda.calendrier2", "")));
  const [dialog, setDialog] = useState<{ task?: Task; draft?: Draft } | null>(null);
  const [absence, setAbsence] = useState<{ absence?: Absence; date: string } | null>(null);
  // Ouverture directe d'une tâche (depuis un rappel ou le tableau de bord) : /agenda?tache=ID
  const wanted = Number(params.get("tache"));
  const all = useQuery({ queryKey: ["tasks", "all"], queryFn: () => api.tasks(), enabled: !!wanted });
  const linked = wanted ? all.data?.find((x) => x.id === wanted) : undefined;
  const day = cursor ?? linked?.date ?? linked?.deadlineDate ?? today;
  const current = dialog ?? (linked ? { task: linked } : null);
  const isOpen = current !== null || absence !== null;
  const closeDialog = () => {
    if (linked) {
      setCursor(day);
      setParams({}, { replace: true });
    }
    setDialog(null);
  };
  useEffect(() => save("agenda.vue", view), [view]);
  useEffect(() => save("agenda.calendrier", calendar), [calendar]);
  useEffect(() => save("agenda.calendrier2", second), [second]);

  // Vue semaine : semaine civile ou fenêtre glissante (préférence « weekStart »), week-ends selon la préférence.
  const week = weekDays(day, prefs.weekStart, prefs.weekends, prefs.todayIndex);
  const days = view === "semaine" ? week : visibleDays(view, day);
  const from = days[0]!;
  const to = days.at(-1)!;
  const teams = useQuery({ queryKey: ["my-teams"], queryFn: api.myTeams });
  const shares = useQuery({ queryKey: ["shares"], queryFn: api.shares, staleTime: 60_000 });
  // Calendrier mémorisé sur ce navigateur mais plus accessible (autre compte, équipe quittée, partage retiré) : « tous » (ou aucun 2e).
  const parseCal = (cal: string) => {
    const team = cal.startsWith("equipe:") ? Number(cal.slice(7)) : undefined;
    const owner = cal.startsWith("personne:") ? Number(cal.slice(9)) : undefined;
    const stale = (team !== undefined && teams.isSuccess && !teams.data.some((t) => t.id === team))
      || (owner !== undefined && shares.isSuccess && !shares.data.received.some((x) => x.accepted && x.ownerId === owner));
    return { cal, team: stale ? undefined : team, owner: stale ? undefined : owner, stale };
  };
  const first = parseCal(calendar);
  const extra = second && second !== calendar && calendar !== "tout" ? parseCal(second) : null;
  if (first.stale) setCalendar("tout");
  if (extra?.stale) setSecond("");
  const teamId = first.team;
  // Calendrier personnel partagé avec moi (« personne:<id> ») : demandé au serveur, qui vérifie le partage.
  const ownerId = first.owner;
  const ownerId2 = extra?.owner;
  const tasks = useQuery({ queryKey: ["tasks", from, to, ownerId], queryFn: () => api.tasks({ from, to, owner: ownerId }), enabled: ctx.isSuccess, placeholderData: keepPreviousData });
  // Deuxième calendrier : une requête de plus seulement s'il s'agit du calendrier d'une autre personne.
  const tasks2 = useQuery({ queryKey: ["tasks", from, to, ownerId2], queryFn: () => api.tasks({ from, to, owner: ownerId2 }), enabled: ctx.isSuccess && !!extra && ownerId2 !== ownerId, placeholderData: keepPreviousData });
  const holidays = useQuery({ queryKey: ["holidays", from, to], queryFn: () => api.holidays(from, to), enabled: ctx.isSuccess, placeholderData: keepPreviousData, staleTime: 3_600_000 });
  const absences = useQuery({ queryKey: ["absences", from, to, teamId, ownerId], queryFn: () => api.absences(from, to, teamId, ownerId), enabled: ctx.isSuccess, placeholderData: keepPreviousData });
  const absences2 = useQuery({ queryKey: ["absences", from, to, extra?.team, ownerId2], queryFn: () => api.absences(from, to, extra?.team, ownerId2), enabled: ctx.isSuccess && !!extra, placeholderData: keepPreviousData });

  const pick = (c: ReturnType<typeof parseCal>, list: Task[]) => {
    if (c.cal === "moi") return list.filter((t) => t.teamId === null);
    if (c.owner) return list;
    if (c.team) return list.filter((t) => t.teamId === c.team);
    return list;
  };
  const shown = (() => {
    const a = pick(first, tasks.data ?? []);
    if (!extra) return a;
    const b = pick(extra, (ownerId2 !== ownerId ? tasks2.data : tasks.data) ?? []);
    const ids = new Set(a.map((t) => t.id));
    return [...a, ...b.filter((t) => !ids.has(t.id))];
  })();
  const absList = (() => {
    const a = absences.data ?? [];
    if (!extra) return a;
    const ids = new Set(a.map((x) => x.id));
    return [...a, ...(absences2.data ?? []).filter((x) => !ids.has(x.id))];
  })();
  const d: Days = (() => {
    const byDay = new Map<string, Entry[]>();
    const push = (k: string, e: Entry) => byDay.set(k, [...(byDay.get(k) ?? []), e]);
    for (const t of shown) {
      if (t.date) push(t.date, { task: t, kind: "prevue" });
      if (t.deadlineDate && t.deadlineDate !== t.date) push(t.deadlineDate, { task: t, kind: "echeance" });
    }
    const absOf = new Map<string, Absence[]>();
    for (const a of absList) {
      for (let x = a.startDate < from ? from : a.startDate; x <= a.endDate && x <= to; x = addDays(x, 1)) absOf.set(x, [...(absOf.get(x) ?? []), a]);
    }
    return { byDay, absOf, holidayOf: new Map((holidays.data ?? []).map((h) => [h.date, h])) };
  })();
  const teamName = (id: number | null) => teams.data?.find((t) => t.id === id)?.name;
  const c: Ctx = { teamName, onOpen: (t) => setDialog({ task: t }), meId: me.id, onAbsence: (a) => setAbsence({ absence: a, date: a.startDate }), today };

  // Raccourcis : touches simples hors champ de saisie, jamais de conflit avec le navigateur.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey || isOpen || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable) return;
      const v = VIEWS.find((x) => x.key === e.key);
      if (v) setView(v.id);
      else if (e.key === "t") setCursor(null);
      else if (e.key === "n") setDialog({ draft: { date: day } });
      else if (e.key === "a") setAbsence({ date: day });
      else if (e.key === "ArrowLeft") setCursor(shift(view, day, -1));
      else if (e.key === "ArrowRight") setCursor(shift(view, day, 1));
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view, day, isOpen]);

  const calOptions = (except: string | null) => [
    { v: "moi", l: "Le mien" },
    ...(teams.data ?? []).map((t) => ({ v: `equipe:${t.id}`, l: `Équipe ${t.name}` })),
    ...(shares.data?.received ?? []).filter((x) => x.accepted).map((x) => ({ v: `personne:${x.ownerId}`, l: `Calendrier de ${x.ownerName}` })),
  ].filter((o) => o.v !== except).map((o) => <option key={o.v} value={o.v}>{o.l}</option>);
  const create = (x: Draft) => setDialog({ draft: { ...x, teamId: teamId ?? null } });
  const openDay = (x: string) => {
    setCursor(x);
    setView("jour");
  };
  const grid = { today, weekends: prefs.weekends, d, c, onDay: openDay, onCreate: (x: string) => create({ date: x }) };
  const timed = view === "semaine" || view === "jour";
  // Premier chargement : squelette plutôt qu'une grille vide qui se remplit une seconde plus tard.
  const loading = !prefsReady || tasks.isPending || absences.isPending;

  return (
    <>
      {/* Ligne 1 : la période et la navigation, puis les actions. Ligne 2 : la vue, le calendrier, les réglages d'affichage. */}
      <header className="mb-5 space-y-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <h1 className="mr-2">{view === "semaine" && prefs.weekStart !== "lundi" ? spanLabel(week[0]!, week.at(-1)!, false) : periodLabel(view, day)}</h1>
          <div className="flex items-center gap-1">
            <button className="btn-icon" aria-label="Période précédente" title="Précédent (←)" onClick={() => setCursor(shift(view, day, -1))}><ChevronLeft aria-hidden /></button>
            <button className="btn-secondary h-8 px-3 text-sm" onClick={() => setCursor(null)} title="Aujourd'hui (t)"><CalendarDays aria-hidden />Aujourd'hui</button>
            <button className="btn-icon" aria-label="Période suivante" title="Suivant (→)" onClick={() => setCursor(shift(view, day, 1))}><ChevronRight aria-hidden /></button>
          </div>
          <div className="ml-auto flex gap-2">
            <button className="btn-secondary" onClick={() => setAbsence({ date: day })} title="Congé, arrêt, temps bloqué… (a)"><CalendarOff aria-hidden />Absence</button>
            <button className="btn-primary" onClick={() => create({ date: day })} title="Nouvelle tâche (n)"><Plus aria-hidden />Nouvelle tâche</button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div role="radiogroup" aria-label="Vue" className="flex rounded-lg border hairline bg-surface p-0.5">
            {VIEWS.map((v) => (
              <button key={v.id} role="radio" aria-checked={view === v.id} title={`${v.label} (${v.key})`} onClick={() => setView(v.id)}
                className={`h-7 rounded-md px-3 text-sm transition-colors duration-200 ${view === v.id ? "bg-surface-2 text-ink" : "text-ink-2 hover:text-ink"}`}>
                {v.label}
              </button>
            ))}
          </div>
          <select aria-label="Calendrier affiché" className="input h-8 w-auto py-0 text-sm" value={calendar} onChange={(e) => setCalendar(e.target.value)}>
            <option value="tout">Tous mes calendriers</option>
            {calOptions(null)}
          </select>
          {calendar !== "tout" && (
            <select aria-label="Deuxième calendrier affiché en même temps" title="Afficher un deuxième calendrier en même temps" className="input h-8 w-auto py-0 text-sm" value={extra ? second : ""} onChange={(e) => setSecond(e.target.value)}>
              <option value="">+ Ajouter un calendrier</option>
              {calOptions(calendar)}
            </select>
          )}
          <DisplayMenu timed={timed} />
        </div>
      </header>
      <ErrorText error={ctx.error ?? tasks.error ?? tasks2.error ?? holidays.error ?? absences.error ?? absences2.error} />

      {loading && <Skeleton variant={timed ? "grille" : "mois"} />}
      {!loading && view === "trimestre" && <Quarter day={day} {...grid} />}
      {!loading && view === "mois" && <MonthView day={day} {...grid} />}
      {!loading && timed && (
        <TimeGrid days={view === "jour" ? [day] : week}
          today={today} tz={tz} d={d} c={c} onDay={openDay} hours={prefs.workHoursOnly ? [prefs.dayStart, prefs.dayEnd] : null} work={[prefs.dayStart, prefs.dayEnd]}
          onCreate={(x, start) => create({ date: x, startTime: start, endTime: start ? hhmm(minutes(start) + 60) : null })} />
      )}

      <p className="meta mt-4">
        Raccourcis : <Kbd>1</Kbd>–<Kbd>4</Kbd> vues · <Kbd>t</Kbd> aujourd'hui · <Kbd>←</Kbd> <Kbd>→</Kbd> naviguer · <Kbd>n</Kbd> nouvelle tâche · <Kbd>a</Kbd> absence · fuseau {tz}
      </p>

      {current && <TaskDialog key={current.task?.id ?? "new"} {...current} teams={(teams.data ?? []) as MyTeam[]} meId={me.id} onClose={closeDialog} />}
      {absence && <AbsenceDialog key={absence.absence?.id ?? "new"} {...absence} onClose={() => setAbsence(null)} />}
    </>
  );
}

const Kbd = ({ children }: { children: string }) => <kbd className="rounded border hairline bg-surface px-1.5 py-0.5 font-sans text-xs text-ink-2">{children}</kbd>;

/** Bloc de tâche : apparence de la 1re étiquette (sinon neutre), détail et actions au survol. */
function Chip({ e, c, compact = false }: { e: Entry; c: Ctx; compact?: boolean }) {
  const t = e.task;
  const team = c.teamName(t.teamId);
  const dl = e.kind === "echeance";
  const off = t.status === "fait" || t.cancelled;
  const hover = useTaskHover({ task: t, team, meId: c.meId, onOpen: () => c.onOpen(t) });
  return (
    <>
        <button {...hover.bind} onClick={(ev) => { ev.stopPropagation(); c.onOpen(t); }}
          aria-label={`${dl ? "Échéance : " : ""}${t.title}`}
          style={dl ? undefined : taskSurface(t.labels)}
          className={`legible flex w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left text-[0.8125rem] transition-[filter,opacity] duration-200 hover:brightness-95
            ${dl ? "border border-dashed border-ink-3 bg-surface text-ink" : t.labels.length ? "" : "bg-surface-2/70 text-ink"}
            ${t.important && !dl ? "important" : ""} ${off ? "line-through opacity-55" : ""}`}>
          {dl && <Flag aria-hidden className="size-3.5 shrink-0" strokeWidth={1.75} />}
          {t.status === "fait" && <Check aria-hidden className="size-3.5 shrink-0" strokeWidth={2} />}
          {!dl && t.startTime && <span className="shrink-0 tabular-nums opacity-80">{t.startTime}</span>}
          {dl && t.deadlineTime && <span className="shrink-0 tabular-nums opacity-80">{t.deadlineTime}</span>}
          <span className="min-w-[2.5rem] flex-1 truncate">{t.title}</span>
          {!compact && t.assignment && <Assignee t={t} meId={c.meId} short />}
          {!compact && team && <Users aria-hidden className="ml-auto size-3.5 shrink-0 opacity-70" strokeWidth={1.5} />}
          {!compact && t.important && <Flame aria-hidden className="size-3.5 shrink-0 text-danger" strokeWidth={1.5} />}
          {!compact && t.reminders.length > 0 && <Bell aria-hidden className="size-3.5 shrink-0 opacity-70" strokeWidth={1.5} />}
        </button>
      {hover.card}
    </>
  );
}

/** Personne à qui la tâche d'équipe est attribuée : icône + nom (« vous » si c'est moi), état si pas encore acceptée. */
function Assignee({ t, meId, short = false }: { t: Task; meId: number; short?: boolean }) {
  const a = t.assignment!;
  const name = a.assigneeId === meId ? "Vous" : a.assigneeName;
  const pending = a.state !== "acceptee";
  const label = `Attribuée à ${a.assigneeId === meId ? "vous" : a.assigneeName}${pending ? (a.state === "en_attente" ? " (en attente)" : " (à accepter)") : ""}`;
  return short ? (
    <span title={label} className="ml-auto flex min-w-0 items-center gap-0.5 text-xs opacity-80"><UserRound aria-label={label} className="size-3.5 shrink-0" strokeWidth={1.75} /><span className="max-w-16 truncate">{name.split(" ")[0]}</span></span>
  ) : (
    <span title={label} className="flex min-w-0 items-center gap-1 text-xs"><UserRound aria-hidden className="size-3.5 shrink-0" strokeWidth={1.75} /><span className="truncate">{name}{pending && <span className="opacity-80">{a.state === "en_attente" ? " · en attente" : " · à accepter"}</span>}</span></span>
  );
}

function AbsenceChip({ a, c }: { a: Absence; c: Ctx }) {
  const cls = "absence-hatch flex w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left text-[0.8125rem] text-ink-2";
  const body = <><CalendarOff aria-hidden className="size-3.5 shrink-0" strokeWidth={1.5} /><span className="truncate">{absenceText(a)}</span></>;
  return a.mine ? (
    <button className={`${cls} hover:text-ink`} title="Modifier l'absence" onClick={(e) => { e.stopPropagation(); c.onAbsence(a); }}>{body}</button>
  ) : (
    <span className={cls} title="Absence d'un membre de l'équipe (motif privé)" onClick={(e) => e.stopPropagation()}>{body}</span>
  );
}

function HolidayTag({ h }: { h: Holiday }) {
  return <span className="halftone-tag truncate rounded px-1.5 py-0.5 text-xs text-ink-2" title={h.custom ? `${h.label} (jour de l'entreprise)` : `${h.label} (férié)`}>{h.label}</span>;
}

type GridProps = { today: string; weekends: boolean; d: Days; c: Ctx; onDay: (x: string) => void; onCreate: (x: string) => void };

/**
 * 3 mois en colonnes, hauteur adaptée au contenu : un jour vide tient sur une ligne fine,
 * plusieurs jours vides consécutifs se replient en une seule ligne (« 12 – 18 · libre »).
 */
function Quarter({ day, ...p }: GridProps & { day: string }) {
  const months = [0, 1, 2].map((i) => addMonths(startOfMonth(day), i));
  return (
    <div className="grid items-start gap-4 lg:grid-cols-3">
      {months.map((m) => <MonthColumn key={m} month={m} {...p} />)}
    </div>
  );
}

function MonthColumn({ month, today, weekends, d, c, onDay, onCreate }: GridProps & { month: string }) {
  const days = visibleDays("trimestre", month).filter((x) => x.slice(0, 7) === month.slice(0, 7) && (weekends || !isWeekend(x)));
  const rows: ({ kind: "jour"; d: string } | { kind: "vide"; from: string; to: string; n: number })[] = [];
  for (const x of days) {
    const busy = (d.byDay.get(x)?.length ?? 0) > 0 || d.holidayOf.has(x) || d.absOf.has(x) || x === today;
    const last = rows.at(-1);
    if (busy) rows.push({ kind: "jour", d: x });
    else if (last?.kind === "vide") Object.assign(last, { to: x, n: last.n + 1 });
    else rows.push({ kind: "vide", from: x, to: x, n: 1 });
  }
  const count = days.reduce((n, x) => n + (d.byDay.get(x)?.length ?? 0), 0);
  return (
    <section className="card overflow-hidden p-0" aria-label={monthTitle(month)}>
      <header className="flex items-baseline justify-between border-b hairline px-4 py-3">
        <h2 className="text-lg">{monthTitle(month)}</h2>
        <span className="meta">{count ? `${count} élément${count > 1 ? "s" : ""}` : "rien de prévu"}</span>
      </header>
      <ol>
        {rows.map((r) =>
          r.kind === "vide" ? (
            <li key={r.from}>
              <button onClick={() => onCreate(r.from)} title="Ajouter une tâche"
                className={`flex h-7 w-full items-center gap-2 border-b hairline px-4 text-left text-xs text-ink-3 transition-colors duration-200 hover:bg-surface-2/40 ${r.to < today ? "past-hatch" : ""}`}>
                <span className="tabular-nums">{r.n === 1 ? `${dayName(r.from)} ${dayNum(r.from)}` : `${dayNum(r.from)} – ${dayNum(r.to)}`}</span>
                <span>· {r.to < today ? "passé" : "libre"}</span>
              </button>
            </li>
          ) : (
            <li key={r.d} className={`flex gap-3 border-b hairline px-3 py-2 ${r.d === today ? "bg-accent-soft/40 shadow-[inset_3px_0_0_var(--color-accent)]" : r.d < today ? "past-hatch" : isWeekend(r.d) || d.holidayOf.has(r.d) ? "bg-surface-2/30" : ""}`}>
              <button onClick={() => onDay(r.d)} aria-label={`Voir le ${longDate(r.d)}`} className="w-12 shrink-0 text-left">
                <span className={`block text-xs ${r.d === today ? "font-medium text-accent" : "text-ink-3"}`}>{r.d === today ? "Auj." : dayName(r.d)}</span>
                <span className={`grid size-7 place-items-center rounded-full tabular-nums ${r.d === today ? "bg-accent text-on-accent" : r.d < today ? "text-ink-3" : "text-ink"}`}>{dayNum(r.d)}</span>
              </button>
              <div className="min-w-0 flex-1 space-y-1 pt-0.5" onClick={() => onCreate(r.d)}>
                {d.holidayOf.get(r.d) && <HolidayTag h={d.holidayOf.get(r.d)!} />}
                {d.absOf.get(r.d)?.map((a) => <AbsenceChip key={a.id} a={a} c={c} />)}
                {(d.byDay.get(r.d) ?? []).map((e) => <Chip key={`${e.kind}-${e.task.id}`} e={e} c={c} />)}
                {r.d === today && !d.byDay.get(r.d)?.length && <p className="text-xs text-ink-3">Aujourd'hui · rien de prévu</p>}
              </div>
            </li>
          ),
        )}
      </ol>
    </section>
  );
}

function MonthView({ day, today, weekends, d, c, onDay, onCreate }: GridProps & { day: string }) {
  const weeks = monthGrid(day).map((w) => w.filter((x) => weekends || !isWeekend(x)));
  const cols = weekends ? 7 : 5;
  const month = day.slice(0, 7);
  return (
    <div className="card overflow-hidden p-0">
      <div className="grid border-b hairline" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0,1fr))` }}>
        {weeks[0]!.map((x) => <div key={x} className="px-3 py-2 text-sm text-ink-2">{dayName(x, "long")}</div>)}
      </div>
      {weeks.map((w) => (
        <div key={w[0]} className="grid border-b hairline last:border-0" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0,1fr))` }}>
          {w.map((x) => {
            const items = d.byDay.get(x) ?? [];
            const abs = d.absOf.get(x) ?? [];
            const h = d.holidayOf.get(x);
            const off = x.slice(0, 7) !== month;
            const isToday = x === today;
            return (
              <div key={x} onClick={() => onCreate(x)} title="Cliquer pour ajouter une tâche ce jour-là"
                className={`group flex min-h-28 cursor-pointer flex-col gap-1 border-r hairline p-1.5 transition-colors duration-200 last:border-r-0 hover:bg-surface-2/40
                  ${isToday ? "bg-accent-soft/30 shadow-[inset_0_0_0_2px_color-mix(in_srgb,var(--color-accent)_45%,transparent)]" : x < today ? "past-hatch" : isWeekend(x) || h ? "bg-surface-2/35" : ""}`}>
                <div className="flex items-center justify-between gap-1 px-1">
                  <button onClick={(e) => { e.stopPropagation(); onDay(x); }} aria-label={`Voir le ${longDate(x)}`}
                    className={`grid size-7 place-items-center rounded-full text-sm tabular-nums transition-colors duration-200
                      ${isToday ? "bg-accent text-on-accent" : off || x < today ? "text-ink-3 hover:bg-surface-2" : "text-ink hover:bg-surface-2"}`}>
                    {dayNum(x)}
                  </button>
                  {isToday && <span className="text-xs font-medium text-accent">Aujourd'hui</span>}
                  <Plus aria-hidden className="size-4 text-ink-3 opacity-0 transition-opacity duration-300 group-hover:opacity-100" strokeWidth={1.5} />
                </div>
                {h && <HolidayTag h={h} />}
                {abs.slice(0, 2).map((a) => <AbsenceChip key={a.id} a={a} c={c} />)}
                {items.slice(0, 3).map((e) => <Chip key={`${e.kind}-${e.task.id}`} e={e} c={c} compact />)}
                {items.length > 3 && (
                  <button className="px-1.5 text-left text-xs text-ink-2 hover:text-ink" onClick={(e) => { e.stopPropagation(); onDay(x); }}>
                    + {items.length - 3} autre{items.length > 4 ? "s" : ""}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/** Créneau d'une demi-journée d'absence, en minutes : matin jusqu'à midi, après-midi à partir de midi. */
const halfSpan = (a: Absence, work: [string, string]): [number, number] =>
  a.period === "matin" ? [minutes(work[0]), 12 * 60] : a.period === "apres_midi" ? [12 * 60, minutes(work[1])] : [minutes(work[0]), minutes(work[1])];

function TimeGrid({ days, today, tz, d, c, onCreate, onDay, hours, work }: {
  days: string[]; today: string; tz: string; d: Days; c: Ctx; hours: [string, string] | null; work: [string, string];
  onCreate: (x: string, start: string | null) => void; onDay: (x: string) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => nowTime(tz));
  const timedOf = (x: string) => (d.byDay.get(x) ?? []).filter((e) => e.kind === "prevue" && e.task.startTime && e.task.endTime);
  // Heures habituelles : la grille se limite à la journée de travail, élargie si une tâche en déborde (rien n'est caché).
  let h0 = 0;
  let h1 = 24;
  if (hours) {
    const all = days.flatMap(timedOf).map((e) => [minutes(e.task.startTime!), minutes(e.task.endTime!)] as const);
    h0 = Math.floor(Math.min(minutes(hours[0]), ...all.map((x) => x[0])) / 60);
    h1 = Math.ceil(Math.max(minutes(hours[1]), ...all.map((x) => x[1])) / 60);
  }
  const n = h1 - h0;
  // Hauteur d'une heure : en « heures habituelles », la grille remplit la hauteur de l'écran (sans vide en dessous),
  // entre 48 et 112 px ; en 24 h, hauteur fixe et défilement. Le texte garde sa taille : seule la grille s'étend.
  const [px, setPx] = useState(HOUR_PX);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const fit = () => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
      const avail = window.innerHeight - (el.getBoundingClientRect().top + window.scrollY) - 72 * rem;
      setPx(Math.round(hours ? Math.min(112 * rem, Math.max(HOUR_PX * rem, avail / n)) : HOUR_PX * rem));
    };
    const ro = new ResizeObserver(fit);
    ro.observe(document.documentElement);
    return () => ro.disconnect();
  }, [hours, n]);
  const y = (m: number) => ((m - h0 * 60) / 60) * px;
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && !hours) el.scrollTop = Math.max(Math.floor(minutes(work[0]) / 60) - 1, 0) * px;
  }, [hours, work, px]);
  useEffect(() => {
    const id = setInterval(() => setNow(nowTime(tz)), 60_000);
    return () => clearInterval(id);
  }, [tz]);
  const cols = `56px repeat(${days.length}, minmax(0,1fr))`;
  const nowMin = minutes(now);
  const allDayOf = (x: string) => (d.byDay.get(x) ?? []).filter((e) => e.kind === "echeance" || !e.task.startTime);
  const fullAbs = (x: string) => (d.absOf.get(x) ?? []).filter((a) => a.period === "journee");
  // La ligne « Journée » n'apparaît que si elle a quelque chose à montrer.
  const showAllDay = days.some((x) => d.holidayOf.has(x) || allDayOf(x).length > 0 || fullAbs(x).length > 0);
  return (
    <div className="card overflow-hidden p-0">
      <div className="grid overflow-hidden border-b hairline [scrollbar-gutter:stable]" style={{ gridTemplateColumns: cols }}>
        <div />
        {days.map((x) => (
          <button key={x} onClick={() => onDay(x)}
            className={`flex items-baseline gap-2 border-l hairline px-3 py-2 text-left ${x === today ? "bg-accent-soft/45" : x < today ? "past-hatch" : isWeekend(x) ? "bg-surface-2/35" : ""}`}>
            <span className={`text-sm ${x === today ? "font-medium text-accent" : x < today ? "text-ink-3" : "text-ink-2"}`}>{dayName(x)}</span>
            <span className={`grid size-7 place-items-center rounded-full tabular-nums ${x === today ? "bg-accent text-on-accent" : x < today ? "text-ink-3" : "text-ink"}`}>{dayNum(x)}</span>
          </button>
        ))}
      </div>
      {showAllDay && (
        <div className="grid overflow-hidden border-b hairline [scrollbar-gutter:stable]" style={{ gridTemplateColumns: cols }}>
          <div className="px-2 py-1.5 text-right text-xs text-ink-3">Journée</div>
          {days.map((x) => {
            const h = d.holidayOf.get(x);
            return (
              <div key={x} onClick={() => onCreate(x, null)} className={`flex min-h-8 cursor-pointer flex-col gap-1 border-l hairline p-1 hover:bg-surface-2/40 ${x === today ? "bg-accent-soft/20" : isWeekend(x) ? "bg-surface-2/35" : ""}`}>
                {h && <HolidayTag h={h} />}
                {fullAbs(x).map((a) => <AbsenceChip key={a.id} a={a} c={c} />)}
                {allDayOf(x).map((e) => <Chip key={`${e.kind}-${e.task.id}`} e={e} c={c} />)}
              </div>
            );
          })}
        </div>
      )}
      <div ref={scroller} className={`relative overflow-y-auto [scrollbar-gutter:stable] ${hours ? "" : "max-h-[calc(100vh-300px)] min-h-96"}`}>
        <div className="grid" style={{ gridTemplateColumns: cols, height: n * px }}>
          <div className="relative">
            {Array.from({ length: n }, (_, i) => (
              <span key={i} className="absolute right-2 -translate-y-1/2 text-xs text-ink-3 tabular-nums" style={{ top: i ? i * px : 9 }}>{i + h0 ? `${i + h0}:00` : ""}</span>
            ))}
          </div>
          {days.map((x) => {
            const timed = lanes(timedOf(x).map((e) => ({ e, start: minutes(e.task.startTime!), end: minutes(e.task.endTime!) })));
            const isToday = x === today;
            return (
              <div key={x} className={`relative border-l hairline ${isToday ? "bg-accent-soft/[0.14]" : isWeekend(x) || d.holidayOf.has(x) ? "bg-surface-2/35" : ""}`}>
                {Array.from({ length: n }, (_, i) => {
                  const hr = i + h0;
                  const offHours = !hours && (hr * 60 < minutes(work[0]) || hr * 60 >= minutes(work[1]));
                  return (
                    <div key={hr} onClick={() => onCreate(x, `${String(hr).padStart(2, "0")}:00`)} title={`Ajouter à ${hr}:00`} style={{ height: px }}
                      className={`cursor-pointer border-b hairline transition-colors duration-200 hover:bg-surface-2/50 ${offHours ? "bg-surface-2/25" : ""}`} />
                  );
                })}
                {(d.absOf.get(x) ?? []).map((a) => {
                  const [s, e] = halfSpan(a, work);
                  return (
                    <div key={a.id} className="absence-hatch pointer-events-none absolute inset-x-0 z-[2] border-y border-[color-mix(in_srgb,var(--color-shadow)_12%,transparent)]" style={{ top: y(s), height: Math.max(0, y(e) - y(s)) }}>
                      <span className="pointer-events-auto m-1 block max-w-[calc(100%-8px)]"><AbsenceChip a={a} c={c} /></span>
                    </div>
                  );
                })}
                {x < today && <div aria-hidden className="past-hatch pointer-events-none absolute inset-0 z-[1]" />}
                {isToday && nowMin > h0 * 60 && <div aria-hidden className="past-hatch pointer-events-none absolute inset-x-0 top-0 z-[1]" style={{ height: Math.min(y(nowMin), n * px) }} />}
                {timed.map(({ e, start, end, lane, lanes: k }) => <Timed key={e.task.id} t={e.task} c={c} top={y(start)} px={px} minutes={end - start} lane={lane} lanes={k} />)}
                {isToday && nowMin >= h0 * 60 && nowMin <= h1 * 60 && (
                  <div aria-label={`Maintenant, ${now}`} className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-accent" style={{ top: y(nowMin) }}>
                    <span className="absolute -top-1.5 -left-1 size-2.5 rounded-full bg-accent" />
                    <span className="absolute -top-2.5 right-1 rounded bg-accent px-1 text-[0.6875rem] text-on-accent tabular-nums">{now}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function Timed({ t, c, top, px, minutes: dur, lane, lanes: k }: { t: Task; c: Ctx; top: number; px: number; minutes: number; lane: number; lanes: number }) {
  const h = Math.max(22, (dur / 60) * px - 2);
  const team = c.teamName(t.teamId);
  const off = t.status === "fait" || t.cancelled;
  const hover = useTaskHover({ task: t, team, meId: c.meId, onOpen: () => c.onOpen(t) });
  return (
    <>
      <button {...hover.bind} onClick={() => c.onOpen(t)} aria-label={`${t.startTime}–${t.endTime} ${t.title}`}
        style={{ top, height: h, left: `calc(${(lane / k) * 100}% + 2px)`, width: `calc(${100 / k}% - 4px)`, ...taskSurface(t.labels) }}
        className={`legible absolute z-[3] flex flex-col justify-start overflow-hidden rounded-md border hairline px-2 py-0.5 text-left text-[0.8125rem] shadow-sm transition-[filter] duration-200 hover:z-20 hover:brightness-95
          ${t.labels.length ? "" : "bg-surface text-ink"} ${t.important ? "important" : ""} ${off ? "line-through opacity-60" : ""}`}>
        {h < 40 ? (
          <span className="flex min-w-0 items-center gap-1"><span className="tabular-nums opacity-80">{t.startTime}</span> <span className="truncate">{t.title}</span>{t.assignment && <Assignee t={t} meId={c.meId} short />}</span>
        ) : (
          <>
            <span className="flex items-center gap-1 tabular-nums opacity-80">{t.status === "fait" && <Check aria-hidden className="size-3.5" strokeWidth={2} />}{t.startTime}–{t.endTime}</span>
            <span className="block truncate">{t.title}</span>
            {t.assignment && <Assignee t={t} meId={c.meId} />}
            {team && h > 52 && <span className="block truncate text-xs opacity-80">Équipe {team}</span>}
            {/* Grande case (grand écran, longue tâche) : plus de détails, sans agrandir le texte. */}
            {h > 64 && t.labels.length > 0 && <span className="mt-0.5 flex flex-wrap gap-1">{t.labels.slice(0, h > 120 ? 4 : 1).map((l) => <LabelBadge key={l.id} label={l} />)}</span>}
            {h > 96 && t.description && <span className="mt-1 block text-xs whitespace-pre-line opacity-80" style={{ display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: Math.max(1, Math.floor((h - 90) / 16)), overflow: "hidden" }}>{t.description}</span>}
          </>
        )}
        {t.important && <Flame aria-hidden className="absolute top-1 right-1 size-3.5 text-danger" strokeWidth={1.5} />}
      </button>
      {hover.card}
    </>
  );
}
