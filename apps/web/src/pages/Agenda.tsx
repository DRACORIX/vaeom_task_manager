import type { Holiday, Me, MyTeam, Task } from "@vaeom/shared";
import { formatDuration } from "@vaeom/shared";
import { useQuery } from "@tanstack/react-query";
import { Bell, CalendarDays, ChevronLeft, ChevronRight, Flag, Flame, Plus, Users } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { api } from "../api";
import { ErrorText } from "../components/Form";
import { LabelBadge, taskSurface } from "../components/LabelBadge";
import { type Draft, TaskDialog } from "../components/TaskDialog";
import {
  type View, addMonths, dayName, dayNum, hhmm, isWeekend, lanes, longDate, minutes, monthGrid, monthTitle, nowTime, periodLabel, range, shift,
  startOfMonth, startOfWeek, visibleDays,
} from "../lib/dates";

const VIEWS: { id: View; label: string; key: string }[] = [
  { id: "trimestre", label: "3 mois", key: "1" },
  { id: "mois", label: "Mois", key: "2" },
  { id: "semaine", label: "Semaine", key: "3" },
  { id: "jour", label: "Jour", key: "4" },
];
const HOUR_PX = 48;
const DAY_START = 7;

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
type Ctx = { teamName: (id: number | null) => string | undefined; onOpen: (t: Task) => void };

export function Agenda({ me }: { me: Me }) {
  const ctx = useQuery({ queryKey: ["calendar-context"], queryFn: api.calendarContext, staleTime: 60_000 });
  const today = ctx.data?.today ?? new Date().toISOString().slice(0, 10);
  const tz = ctx.data?.timezone ?? "Europe/Paris";
  const [view, setView] = useState<View>(() => load("agenda.vue", "mois"));
  const [weekends, setWeekends] = useState<boolean>(() => load("agenda.weekends", true));
  const [cursor, setCursor] = useState<string | null>(null);
  const [calendar, setCalendar] = useState<string>(() => load("agenda.calendrier", "tout"));
  const [dialog, setDialog] = useState<{ task?: Task; draft?: Draft } | null>(null);
  const [params, setParams] = useSearchParams();
  // Ouverture directe d'une tâche (depuis un rappel ou le tableau de bord) : /agenda?tache=ID
  const wanted = Number(params.get("tache"));
  const all = useQuery({ queryKey: ["tasks", "all"], queryFn: () => api.tasks(), enabled: !!wanted });
  const linked = wanted ? all.data?.find((x) => x.id === wanted) : undefined;
  const day = cursor ?? linked?.date ?? linked?.deadlineDate ?? today;
  const current = dialog ?? (linked ? { task: linked } : null);
  const isOpen = current !== null;
  const closeDialog = () => {
    if (linked) {
      setCursor(day);
      setParams({}, { replace: true });
    }
    setDialog(null);
  };
  useEffect(() => save("agenda.vue", view), [view]);
  useEffect(() => save("agenda.weekends", weekends), [weekends]);
  useEffect(() => save("agenda.calendrier", calendar), [calendar]);

  const days = visibleDays(view, day);
  const from = days[0]!;
  const to = days.at(-1)!;
  const teams = useQuery({ queryKey: ["my-teams"], queryFn: api.myTeams });
  const tasks = useQuery({ queryKey: ["tasks", from, to], queryFn: () => api.tasks({ from, to }), enabled: ctx.isSuccess });
  const holidays = useQuery({ queryKey: ["holidays", from, to], queryFn: () => api.holidays(from, to), enabled: ctx.isSuccess });


  const shown = useMemo(() => {
    const list = tasks.data ?? [];
    if (calendar === "moi") return list.filter((t) => t.teamId === null);
    if (calendar.startsWith("equipe:")) return list.filter((t) => t.teamId === Number(calendar.slice(7)));
    return list;
  }, [tasks.data, calendar]);
  const byDay = useMemo(() => {
    const m = new Map<string, Entry[]>();
    const push = (d: string, e: Entry) => m.set(d, [...(m.get(d) ?? []), e]);
    for (const t of shown) {
      if (t.date) push(t.date, { task: t, kind: "prevue" });
      if (t.deadlineDate && t.deadlineDate !== t.date) push(t.deadlineDate, { task: t, kind: "echeance" });
    }
    return m;
  }, [shown]);
  const holidayOf = useMemo(() => new Map((holidays.data ?? []).map((h) => [h.date, h])), [holidays.data]);
  const teamName = (id: number | null) => teams.data?.find((t) => t.id === id)?.name;
  const c: Ctx = { teamName, onOpen: (t) => setDialog({ task: t }) };

  // Raccourcis (CDC §6) : touches simples hors champ de saisie, jamais de conflit avec le navigateur.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey || isOpen || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable) return;
      const v = VIEWS.find((x) => x.key === e.key);
      if (v) setView(v.id);
      else if (e.key === "t") setCursor(null);
      else if (e.key === "n") setDialog({ draft: { date: day } });
      else if (e.key === "ArrowLeft") setCursor(shift(view, day, -1));
      else if (e.key === "ArrowRight") setCursor(shift(view, day, 1));
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view, day, isOpen]);

  const create = (d: Draft) => setDialog({ draft: { ...d, teamId: calendar.startsWith("equipe:") ? Number(calendar.slice(7)) : null } });
  const openDay = (d: string) => {
    setCursor(d);
    setView("jour");
  };

  return (
    <>
      <header className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-3">
        <h1 className="mr-2">{periodLabel(view, day)}</h1>
        <div className="flex items-center gap-1">
          <button className="btn-icon" aria-label="Période précédente" title="Précédent (←)" onClick={() => setCursor(shift(view, day, -1))}><ChevronLeft aria-hidden /></button>
          <button className="btn-secondary h-8 px-3 text-sm" onClick={() => setCursor(null)} title="Aujourd'hui (t)"><CalendarDays aria-hidden />Aujourd'hui</button>
          <button className="btn-icon" aria-label="Période suivante" title="Suivant (→)" onClick={() => setCursor(shift(view, day, 1))}><ChevronRight aria-hidden /></button>
        </div>
        <div role="radiogroup" aria-label="Vue" className="flex rounded-lg border hairline bg-surface p-0.5">
          {VIEWS.map((v) => (
            <button key={v.id} role="radio" aria-checked={view === v.id} title={`${v.label} (${v.key})`} onClick={() => setView(v.id)}
              className={`h-8 rounded-md px-3 text-sm transition-colors duration-200 ${view === v.id ? "bg-surface-2 text-ink" : "text-ink-2 hover:text-ink"}`}>
              {v.label}
            </button>
          ))}
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-sm text-ink-2">
          <input type="checkbox" className="size-4 accent-accent" checked={weekends} onChange={(e) => setWeekends(e.target.checked)} />
          Voir les week-ends
        </label>
        <select aria-label="Calendrier affiché" className="input h-8 w-auto py-0 text-sm" value={calendar} onChange={(e) => setCalendar(e.target.value)}>
          <option value="tout">Tous mes calendriers</option>
          <option value="moi">Le mien</option>
          {teams.data?.map((t) => <option key={t.id} value={`equipe:${t.id}`}>Équipe {t.name}</option>)}
        </select>
        <button className="btn-primary ml-auto" onClick={() => create({ date: day })} title="Nouvelle tâche (n)"><Plus aria-hidden />Nouvelle tâche</button>
      </header>
      <ErrorText error={ctx.error ?? tasks.error ?? holidays.error} />

      {view === "trimestre" && <Quarter day={day} today={today} weekends={weekends} byDay={byDay} holidayOf={holidayOf} c={c} onDay={openDay} onCreate={(d) => create({ date: d })} />}
      {view === "mois" && <MonthView day={day} today={today} weekends={weekends} byDay={byDay} holidayOf={holidayOf} c={c} onDay={openDay} onCreate={(d) => create({ date: d })} />}
      {(view === "semaine" || view === "jour") && (
        <TimeGrid days={view === "jour" ? [day] : range(startOfWeek(day), 7).filter((d) => weekends || !isWeekend(d))}
          today={today} tz={tz} byDay={byDay} holidayOf={holidayOf} c={c} onDay={openDay}
          onCreate={(d, start) => create({ date: d, startTime: start, endTime: start ? hhmm(minutes(start) + 60) : null })} />
      )}

      <p className="meta mt-4">
        Raccourcis : <Kbd>1</Kbd>–<Kbd>4</Kbd> vues · <Kbd>t</Kbd> aujourd'hui · <Kbd>←</Kbd> <Kbd>→</Kbd> naviguer · <Kbd>n</Kbd> nouvelle tâche · fuseau {tz}
      </p>

      {current && <TaskDialog key={current.task?.id ?? "new"} {...current} teams={(teams.data ?? []) as MyTeam[]} meId={me.id} onClose={closeDialog} />}
    </>
  );
}

const Kbd = ({ children }: { children: string }) => <kbd className="rounded border hairline bg-surface px-1.5 py-0.5 font-sans text-xs text-ink-2">{children}</kbd>;

/** Bloc de tâche : fond = motif de la 1re étiquette (sinon neutre), aucune bordure colorée. */
function Chip({ e, c, compact = false }: { e: Entry; c: Ctx; compact?: boolean }) {
  const t = e.task;
  const team = c.teamName(t.teamId);
  const dl = e.kind === "echeance";
  const title = [
    dl ? `Échéance${t.deadlineTime ? ` à ${t.deadlineTime}` : ""}` : t.startTime ? `${t.startTime}–${t.endTime}` : "Journée",
    t.title, team && `équipe ${team}`, t.important && "importante", t.estimateMinutes && `≈ ${formatDuration(t.estimateMinutes)}`,
  ].filter(Boolean).join(" · ");
  return (
    <button onClick={(ev) => { ev.stopPropagation(); c.onOpen(t); }} title={title}
      style={dl ? undefined : taskSurface(t.labels)}
      className={`flex w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left text-[0.8125rem] transition-[filter] duration-200 hover:brightness-95
        ${dl ? "border border-dashed border-ink-3 bg-surface" : t.labels.length ? "" : "bg-surface-2/70"}
        ${t.important && !dl ? "important" : ""} ${t.status === "fait" ? "text-ink-3 line-through decoration-ink-3/60" : "text-ink"}`}>
      {dl && <Flag aria-label="Échéance" className="size-3.5 shrink-0 text-ink-2" strokeWidth={1.75} />}
      {!dl && t.startTime && <span className="shrink-0 tabular-nums text-ink-2">{t.startTime}</span>}
      {dl && t.deadlineTime && <span className="shrink-0 tabular-nums text-ink-2">{t.deadlineTime}</span>}
      <span className="truncate">{t.title}</span>
      {!compact && team && <Users aria-label={`Équipe ${team}`} className="ml-auto size-3.5 shrink-0 text-ink-3" strokeWidth={1.5} />}
      {!compact && t.important && <Flame aria-label="Importante" className="size-3.5 shrink-0 text-danger" strokeWidth={1.5} />}
      {!compact && t.reminders.length > 0 && <Bell aria-label="Rappel" className="size-3.5 shrink-0 text-ink-3" strokeWidth={1.5} />}
    </button>
  );
}

function HolidayTag({ h }: { h: Holiday }) {
  return <span className="halftone-tag truncate rounded px-1.5 py-0.5 text-xs text-ink-2" title={h.custom ? `${h.label} (jour de l'entreprise)` : `${h.label} (férié)`}>{h.label}</span>;
}

type GridProps = { today: string; weekends: boolean; byDay: Map<string, Entry[]>; holidayOf: Map<string, Holiday>; c: Ctx; onDay: (d: string) => void; onCreate: (d: string) => void };

/**
 * 3 mois en colonnes, hauteur adaptée au contenu : un jour vide tient sur une ligne fine,
 * plusieurs jours vides consécutifs se replient en une seule ligne (« 12 – 18 · libre »). Ce qui est à faire saute aux yeux.
 */
function Quarter({ day, ...p }: GridProps & { day: string }) {
  const months = [0, 1, 2].map((i) => addMonths(startOfMonth(day), i));
  return (
    <div className="grid items-start gap-4 lg:grid-cols-3">
      {months.map((m) => <MonthColumn key={m} month={m} {...p} />)}
    </div>
  );
}

function MonthColumn({ month, today, weekends, byDay, holidayOf, c, onDay, onCreate }: GridProps & { month: string }) {
  const days = visibleDays("trimestre", month).filter((d) => d.slice(0, 7) === month.slice(0, 7) && (weekends || !isWeekend(d)));
  const rows: ({ kind: "jour"; d: string } | { kind: "vide"; from: string; to: string; n: number })[] = [];
  for (const d of days) {
    const busy = (byDay.get(d)?.length ?? 0) > 0 || holidayOf.has(d) || d === today;
    const last = rows.at(-1);
    if (busy) rows.push({ kind: "jour", d });
    else if (last?.kind === "vide") Object.assign(last, { to: d, n: last.n + 1 });
    else rows.push({ kind: "vide", from: d, to: d, n: 1 });
  }
  const count = days.reduce((n, d) => n + (byDay.get(d)?.length ?? 0), 0);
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
                className="flex h-7 w-full items-center gap-2 border-b hairline px-4 text-left text-xs text-ink-3 transition-colors duration-200 hover:bg-surface-2/40">
                <span className="tabular-nums">{r.n === 1 ? `${dayName(r.from)} ${dayNum(r.from)}` : `${dayNum(r.from)} – ${dayNum(r.to)}`}</span>
                <span>· libre</span>
              </button>
            </li>
          ) : (
            <li key={r.d} className={`flex gap-3 border-b hairline px-3 py-2 ${r.d === today ? "bg-accent-soft/35" : isWeekend(r.d) || holidayOf.has(r.d) ? "bg-surface-2/30" : ""} ${r.d < today ? "past" : ""}`}>
              <button onClick={() => onDay(r.d)} aria-label={`Voir le ${longDate(r.d)}`} className="w-12 shrink-0 text-left">
                <span className="block text-xs text-ink-3">{dayName(r.d)}</span>
                <span className={`grid size-7 place-items-center rounded-full tabular-nums ${r.d === today ? "bg-accent text-white" : "text-ink"}`}>{dayNum(r.d)}</span>
              </button>
              <div className="min-w-0 flex-1 space-y-1 pt-0.5" onClick={() => onCreate(r.d)}>
                {holidayOf.get(r.d) && <HolidayTag h={holidayOf.get(r.d)!} />}
                {(byDay.get(r.d) ?? []).map((e) => <Chip key={`${e.kind}-${e.task.id}`} e={e} c={c} />)}
                {r.d === today && !(byDay.get(r.d)?.length) && <p className="text-xs text-ink-3">Aujourd'hui · rien de prévu</p>}
              </div>
            </li>
          ),
        )}
      </ol>
    </section>
  );
}

function MonthView({ day, today, weekends, byDay, holidayOf, c, onDay, onCreate }: GridProps & { day: string }) {
  const weeks = monthGrid(day).map((w) => w.filter((d) => weekends || !isWeekend(d)));
  const cols = weekends ? 7 : 5;
  const month = day.slice(0, 7);
  return (
    <div className="card overflow-hidden p-0">
      <div className="grid border-b hairline" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0,1fr))` }}>
        {weeks[0]!.map((d) => <div key={d} className="px-3 py-2 text-sm text-ink-2">{dayName(d, "long")}</div>)}
      </div>
      {weeks.map((w) => (
        <div key={w[0]} className="grid border-b hairline last:border-0" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0,1fr))` }}>
          {w.map((d) => {
            const items = byDay.get(d) ?? [];
            const h = holidayOf.get(d);
            const off = d.slice(0, 7) !== month;
            return (
              <div key={d} onClick={() => onCreate(d)} title="Cliquer pour ajouter une tâche ce jour-là"
                className={`group flex min-h-28 cursor-pointer flex-col gap-1 border-r hairline p-1.5 transition-colors duration-200 last:border-r-0 hover:bg-surface-2/40
                  ${isWeekend(d) || h ? "bg-surface-2/35" : ""} ${d < today ? "past" : ""}`}>
                <div className="flex items-center justify-between gap-1 px-1">
                  <button onClick={(e) => { e.stopPropagation(); onDay(d); }} aria-label={`Voir le ${longDate(d)}`}
                    className={`grid size-7 place-items-center rounded-full text-sm tabular-nums transition-colors duration-200
                      ${d === today ? "bg-accent text-white" : off ? "text-ink-3 hover:bg-surface-2" : "text-ink hover:bg-surface-2"}`}>
                    {dayNum(d)}
                  </button>
                  <Plus aria-hidden className="size-4 text-ink-3 opacity-0 transition-opacity duration-300 group-hover:opacity-100" strokeWidth={1.5} />
                </div>
                {h && <HolidayTag h={h} />}
                {items.slice(0, 3).map((e) => <Chip key={`${e.kind}-${e.task.id}`} e={e} c={c} compact />)}
                {items.length > 3 && (
                  <button className="px-1.5 text-left text-xs text-ink-2 hover:text-ink" onClick={(e) => { e.stopPropagation(); onDay(d); }}>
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

function TimeGrid({ days, today, tz, byDay, holidayOf, c, onCreate, onDay }: {
  days: string[]; today: string; tz: string; byDay: Map<string, Entry[]>; holidayOf: Map<string, Holiday>; c: Ctx;
  onCreate: (d: string, start: string | null) => void; onDay: (d: string) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => nowTime(tz));
  // Avant peinture : la grille s'ouvre sur 7 h (ou 1 h avant maintenant si plus tard), sans saut visible.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = Math.max(DAY_START, Math.floor(minutes(nowTime(tz)) / 60) - 1) * HOUR_PX;
  }, [tz]);
  useEffect(() => {
    const id = setInterval(() => setNow(nowTime(tz)), 60_000);
    return () => clearInterval(id);
  }, [tz]);
  const cols = `56px repeat(${days.length}, minmax(0,1fr))`;
  const nowMin = minutes(now);
  return (
    <div className="card overflow-hidden p-0">
      <div className="grid overflow-hidden border-b hairline [scrollbar-gutter:stable]" style={{ gridTemplateColumns: cols }}>
        <div />
        {days.map((d) => (
          <button key={d} onClick={() => onDay(d)} className={`flex items-baseline gap-2 border-l hairline px-3 py-2 text-left ${isWeekend(d) ? "bg-surface-2/35" : ""}`}>
            <span className="text-sm text-ink-2">{dayName(d)}</span>
            <span className={`grid size-7 place-items-center rounded-full tabular-nums ${d === today ? "bg-accent text-white" : "text-ink"}`}>{dayNum(d)}</span>
          </button>
        ))}
      </div>
      {/* Journée entière : jours fériés, tâches sans heure, échéances */}
      <div className="grid overflow-hidden border-b hairline [scrollbar-gutter:stable]" style={{ gridTemplateColumns: cols }}>
        <div className="px-2 py-1.5 text-right text-xs text-ink-3">Journée</div>
        {days.map((d) => {
          const h = holidayOf.get(d);
          const all = (byDay.get(d) ?? []).filter((e) => e.kind === "echeance" || !e.task.startTime);
          return (
            <div key={d} onClick={() => onCreate(d, null)} className={`flex min-h-9 cursor-pointer flex-col gap-1 border-l hairline p-1 hover:bg-surface-2/40 ${isWeekend(d) ? "bg-surface-2/35" : ""}`}>
              {h && <HolidayTag h={h} />}
              {all.map((e) => <Chip key={`${e.kind}-${e.task.id}`} e={e} c={c} />)}
            </div>
          );
        })}
      </div>
      <div ref={scroller} className="relative max-h-[calc(100vh-300px)] min-h-96 overflow-y-auto [scrollbar-gutter:stable]">
        <div className="grid" style={{ gridTemplateColumns: cols, height: 24 * HOUR_PX }}>
          <div className="relative">
            {Array.from({ length: 24 }, (_, h) => (
              <span key={h} className="absolute right-2 -translate-y-1/2 text-xs text-ink-3 tabular-nums" style={{ top: h * HOUR_PX }}>{h ? `${h}:00` : ""}</span>
            ))}
          </div>
          {days.map((d) => {
            const timed = lanes((byDay.get(d) ?? []).filter((e) => e.kind === "prevue" && e.task.startTime && e.task.endTime)
              .map((e) => ({ e, start: minutes(e.task.startTime!), end: minutes(e.task.endTime!) })));
            return (
              <div key={d} className={`relative border-l hairline ${isWeekend(d) || holidayOf.has(d) ? "bg-surface-2/35" : ""}`}>
                {Array.from({ length: 24 }, (_, h) => (
                  <div key={h} onClick={() => onCreate(d, `${String(h).padStart(2, "0")}:00`)} title={`Ajouter à ${h}:00`}
                    className="h-12 cursor-pointer border-b hairline transition-colors duration-200 hover:bg-surface-2/50" />
                ))}
                {d < today && <div aria-hidden className="pointer-events-none absolute inset-0 bg-paper/45" />}
                {d === today && <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 bg-paper/45" style={{ height: (nowMin / 60) * HOUR_PX }} />}
                {timed.map(({ e, start, end, lane, lanes: n }) => {
                  const t = e.task;
                  const h = Math.max(22, ((end - start) / 60) * HOUR_PX - 2);
                  const team = c.teamName(t.teamId);
                  return (
                    <button key={t.id} onClick={() => c.onOpen(t)} title={`${t.startTime}–${t.endTime} · ${t.title}`}
                      style={{ top: (start / 60) * HOUR_PX, height: h, left: `calc(${(lane / n) * 100}% + 2px)`, width: `calc(${100 / n}% - 4px)`, ...taskSurface(t.labels) }}
                      className={`absolute overflow-hidden rounded-md border hairline px-2 py-0.5 text-left text-[0.8125rem] shadow-sm transition-[filter] duration-200 hover:z-20 hover:brightness-95
                        ${t.labels.length ? "" : "bg-surface"} ${t.important ? "important" : ""} ${t.status === "fait" ? "text-ink-3 line-through" : "text-ink"}`}>
                      {h < 40 ? (
                        <span className="block truncate"><span className="tabular-nums text-ink-2">{t.startTime}</span> {t.title}</span>
                      ) : (
                        <>
                          <span className="block tabular-nums text-ink-2">{t.startTime}–{t.endTime}</span>
                          <span className="block truncate">{t.title}</span>
                          {h > 64 && t.labels[0] && <span className="mt-0.5 block"><LabelBadge label={t.labels[0]} /></span>}
                          {team && h > 52 && <span className="block truncate text-xs text-ink-2">Équipe {team}</span>}
                        </>
                      )}
                      {t.important && <Flame aria-label="Importante" className="absolute top-1 right-1 size-3.5 text-danger" strokeWidth={1.5} />}
                    </button>
                  );
                })}
                {d === today && (
                  <div aria-label={`Maintenant, ${now}`} className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-accent" style={{ top: (nowMin / 60) * HOUR_PX }}>
                    <span className="absolute -top-1.5 -left-1 size-2.5 rounded-full bg-accent" />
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
