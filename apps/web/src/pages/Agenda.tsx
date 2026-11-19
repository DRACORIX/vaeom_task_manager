import type { Holiday, Me, MyTeam, Task } from "@vaeom/shared";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, ChevronLeft, ChevronRight, Flame, Plus } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { ErrorText } from "../components/Form";
import { type Draft, TaskDialog } from "../components/TaskDialog";
import {
  type View, dayName, dayNum, hhmm, isWeekend, longDate, minutes, monthGrid, nowTime, periodLabel, range, shift, startOfWeek, visibleDays,
} from "../lib/dates";

const VIEWS: { id: View; label: string; key: string }[] = [
  { id: "mois", label: "Mois", key: "1" },
  { id: "semaine", label: "Semaine", key: "2" },
  { id: "jour", label: "Jour", key: "3" },
];
const HOUR_PX = 48;
const DAY_START = 7; // défilement initial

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

export function Agenda({ me }: { me: Me }) {
  const ctx = useQuery({ queryKey: ["calendar-context"], queryFn: api.calendarContext, staleTime: 60_000 });
  const today = ctx.data?.today ?? new Date().toISOString().slice(0, 10);
  const tz = ctx.data?.timezone ?? "Europe/Paris";
  const [view, setView] = useState<View>(() => load("agenda.vue", "mois"));
  const [weekends, setWeekends] = useState<boolean>(() => load("agenda.weekends", true));
  const [cursor, setCursor] = useState<string | null>(null);
  const [calendar, setCalendar] = useState<string>(() => load("agenda.calendrier", "tout"));
  const [dialog, setDialog] = useState<{ task?: Task; draft?: Draft } | null>(null);
  const day = cursor ?? today;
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
    const all = tasks.data ?? [];
    if (calendar === "moi") return all.filter((t) => t.teamId === null);
    if (calendar.startsWith("equipe:")) return all.filter((t) => t.teamId === Number(calendar.slice(7)));
    return all;
  }, [tasks.data, calendar]);
  const byDay = useMemo(() => {
    const m = new Map<string, Task[]>();
    for (const t of shown) if (t.date) m.set(t.date, [...(m.get(t.date) ?? []), t]);
    return m;
  }, [shown]);
  const holidayOf = useMemo(() => new Map((holidays.data ?? []).map((h) => [h.date, h])), [holidays.data]);
  const teamName = (id: number | null) => teams.data?.find((t) => t.id === id)?.name;

  // Raccourcis (CDC §6) : touches simples hors champ de saisie, jamais de conflit avec le navigateur.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey || dialog || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable) return;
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
  }, [view, day, dialog]);

  const open = (t: Task) => setDialog({ task: t });
  const create = (d: Draft) => setDialog({ draft: { ...d, teamId: calendar.startsWith("equipe:") ? Number(calendar.slice(7)) : null } });

  return (
    <>
      <header className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-3">
        <h1 className="mr-2 min-w-[14ch]">{periodLabel(view, day)}</h1>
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

      {view === "mois" ? (
        <MonthView day={day} today={today} weekends={weekends} byDay={byDay} holidayOf={holidayOf} teamName={teamName}
          onDay={(d) => { setCursor(d); setView("jour"); }} onCreate={(d) => create({ date: d })} onOpen={open} />
      ) : (
        <TimeGrid days={view === "jour" ? [day] : range(startOfWeek(day), 7).filter((d) => weekends || !isWeekend(d))}
          today={today} tz={tz} byDay={byDay} holidayOf={holidayOf} teamName={teamName}
          onCreate={(d, start) => create({ date: d, startTime: start, endTime: start ? hhmm(minutes(start) + 60) : null })} onOpen={open}
          onDay={(d) => { setCursor(d); setView("jour"); }} />
      )}

      <p className="meta mt-4">
        Raccourcis : <Kbd>1</Kbd> <Kbd>2</Kbd> <Kbd>3</Kbd> vues · <Kbd>t</Kbd> aujourd'hui · <Kbd>←</Kbd> <Kbd>→</Kbd> naviguer · <Kbd>n</Kbd> nouvelle tâche · fuseau {tz}
      </p>

      {dialog && <TaskDialog {...dialog} teams={(teams.data ?? []) as MyTeam[]} meId={me.id} onClose={() => setDialog(null)} />}
    </>
  );
}

const Kbd = ({ children }: { children: string }) => (
  <kbd className="rounded border hairline bg-surface px-1.5 py-0.5 font-sans text-xs text-ink-2">{children}</kbd>
);

function Chip({ t, teamName, onOpen }: { t: Task; teamName: (id: number | null) => string | undefined; onOpen: (t: Task) => void }) {
  const team = teamName(t.teamId);
  return (
    <button
      onClick={(e) => { e.stopPropagation(); onOpen(t); }}
      title={`${t.startTime ? `${t.startTime}–${t.endTime} · ` : ""}${t.title}${team ? ` · équipe ${team}` : ""}${t.important ? " · importante" : ""}`}
      className={`flex w-full min-w-0 items-center gap-1.5 rounded-md border-l-2 px-1.5 py-0.5 text-left text-[0.8125rem] transition-colors duration-200 hover:bg-surface-2
        ${t.important ? "important border-l-danger" : team ? "border-l-ink-3 bg-surface-2/40" : "border-l-accent bg-accent-soft/40"}
        ${t.status === "fait" ? "text-ink-3 line-through decoration-ink-3/60" : "text-ink"}`}
    >
      {t.startTime && <span className="shrink-0 tabular-nums text-ink-2">{t.startTime}</span>}
      <span className="truncate">{t.title}</span>
    </button>
  );
}

function HolidayTag({ h }: { h: Holiday }) {
  return <span className="halftone-tag truncate rounded px-1.5 py-0.5 text-xs text-ink-2" title={h.custom ? `${h.label} (jour personnalisé)` : `${h.label} (férié)`}>{h.label}</span>;
}

function MonthView({ day, today, weekends, byDay, holidayOf, teamName, onDay, onCreate, onOpen }: {
  day: string; today: string; weekends: boolean; byDay: Map<string, Task[]>; holidayOf: Map<string, Holiday>;
  teamName: (id: number | null) => string | undefined; onDay: (d: string) => void; onCreate: (d: string) => void; onOpen: (t: Task) => void;
}) {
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
                {items.slice(0, 3).map((t) => <Chip key={t.id} t={t} teamName={teamName} onOpen={onOpen} />)}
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

function TimeGrid({ days, today, tz, byDay, holidayOf, teamName, onCreate, onOpen, onDay }: {
  days: string[]; today: string; tz: string; byDay: Map<string, Task[]>; holidayOf: Map<string, Holiday>;
  teamName: (id: number | null) => string | undefined; onCreate: (d: string, start: string | null) => void; onOpen: (t: Task) => void; onDay: (d: string) => void;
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
      {/* Journée entière : jours fériés et tâches sans heure */}
      <div className="grid overflow-hidden border-b hairline [scrollbar-gutter:stable]" style={{ gridTemplateColumns: cols }}>
        <div className="px-2 py-1.5 text-right text-xs text-ink-3">Journée</div>
        {days.map((d) => {
          const h = holidayOf.get(d);
          const all = (byDay.get(d) ?? []).filter((t) => !t.startTime);
          return (
            <div key={d} onClick={() => onCreate(d, null)} className={`flex min-h-9 cursor-pointer flex-col gap-1 border-l hairline p-1 hover:bg-surface-2/40 ${isWeekend(d) ? "bg-surface-2/35" : ""}`}>
              {h && <HolidayTag h={h} />}
              {all.map((t) => <Chip key={t.id} t={t} teamName={teamName} onOpen={onOpen} />)}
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
          {days.map((d) => (
            <div key={d} className={`relative border-l hairline ${isWeekend(d) || holidayOf.has(d) ? "bg-surface-2/35" : ""}`}>
              {Array.from({ length: 24 }, (_, h) => (
                <div key={h} onClick={() => onCreate(d, `${String(h).padStart(2, "0")}:00`)} title={`Ajouter à ${h}:00`}
                  className="h-12 cursor-pointer border-b hairline transition-colors duration-200 hover:bg-surface-2/50" />
              ))}
              {d < today && <div aria-hidden className="pointer-events-none absolute inset-0 bg-paper/45" />}
              {d === today && <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 bg-paper/45" style={{ height: (nowMin / 60) * HOUR_PX }} />}
              {(byDay.get(d) ?? []).filter((t) => t.startTime && t.endTime).map((t) => {
                const top = (minutes(t.startTime!) / 60) * HOUR_PX;
                const h = Math.max(22, ((minutes(t.endTime!) - minutes(t.startTime!)) / 60) * HOUR_PX - 2);
                const team = teamName(t.teamId);
                return (
                  <button key={t.id} onClick={() => onOpen(t)} style={{ top, height: h }}
                    className={`absolute inset-x-1 overflow-hidden rounded-md border-l-2 px-2 py-0.5 text-left text-[0.8125rem] shadow-sm transition-colors duration-200
                      ${t.important ? "important border-l-danger bg-surface" : team ? "border-l-ink-3 bg-surface-2" : "border-l-accent bg-accent-soft"}
                      ${t.status === "fait" ? "text-ink-3 line-through" : "text-ink"}`}>
                    {h < 40 ? (
                      <span className="block truncate"><span className="tabular-nums text-ink-2">{t.startTime}</span> {t.title}</span>
                    ) : (
                      <>
                        <span className="block tabular-nums text-ink-2">{t.startTime}–{t.endTime}</span>
                        <span className="block truncate">{t.title}</span>
                        {team && <span className="block truncate text-xs text-ink-2">Équipe {team}</span>}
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
          ))}
        </div>
      </div>
    </div>
  );
}
