import type { Absence, Holiday, Task } from "@vaeom/shared";
import { formatDuration, slotsStartingAt, slotsText, sortSlots } from "@vaeom/shared";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { CalendarDays, ChevronLeft, ChevronRight, Lock, TriangleAlert } from "lucide-react";
import { type MouseEvent, useLayoutEffect, useRef, useState } from "react";
import { api } from "../api";
import { addDays, dayName, dayNum, hhmm, isOffDay, lanes, longDate, minutes, range } from "../lib/dates";
import { type Slot, placeAt, plannedMinutes, snap, timedSlots, warningsFor } from "../lib/planning";
import { usePrefs } from "../lib/prefs";
import { taskSurface } from "./LabelBadge";

/**
 * Planning du formulaire de tâche : 1 à 3 jours du calendrier visé, la tâche en cours de saisie posée dessus (bloc
 * « fantôme » en pointillés), la charge de chaque jour et les avertissements (chevauchement, absence, férié…).
 * Un clic sur un créneau remplit jour / début / fin du formulaire en conservant la durée. Purement indicatif : le
 * serveur revérifie droits et valeurs à l'enregistrement.
 */

/**
 * Valeurs du formulaire utiles au planning (chaînes vides = non renseigné, comme dans TaskDialog). `extra` : créneaux
 * suivants du même jour (ADR-011), le premier étant startTime / endTime.
 */
export type PlannerValue = { title?: string; date: string; startTime: string; endTime: string; estimate: number | null; extra?: readonly { startTime: string; endTime: string }[] };

const HOUR_PX = 40;
const DAY_END = 24 * 60 - 1;
const KEY = "vaeom.planif.jours";

function loadDays(): 1 | 2 | 3 {
  try {
    const v = Number(localStorage.getItem(KEY));
    return v === 2 || v === 3 ? v : 1;
  } catch {
    return 1;
  }
}
function saveDays(n: number) {
  try {
    localStorage.setItem(KEY, String(n));
  } catch {
    /* stockage indisponible : choix non mémorisé */
  }
}

/** Calendrier visé : équipe, ou calendrier personnel d'une personne (le mien en général). Mêmes clés que l'agenda. */
type Cal = { key: string; team?: number; owner?: number };

/**
 * Tâches, absences et fériés d'une période : clés de la même forme que l'agenda (["tasks", du, au, calendrier]…),
 * pour profiter du cache commun et de l'invalidation temps réel (signaux « tasks » et « absences »).
 */
function useCalendar(from: string, to: string, cal: Cal, enabled = true) {
  const tasks = useQuery({
    queryKey: ["tasks", from, to, cal.key],
    queryFn: () => api.tasks(cal.team ? { from, to, team: cal.team } : { from, to, owner: cal.owner }),
    enabled, placeholderData: keepPreviousData,
  });
  const absences = useQuery({
    queryKey: ["absences", from, to, cal.team, cal.key === "moi" ? undefined : cal.owner],
    queryFn: () => api.absences(from, to, cal.team, cal.key === "moi" ? undefined : cal.owner),
    enabled, placeholderData: keepPreviousData,
  });
  const holidays = useQuery({ queryKey: ["holidays", from, to], queryFn: () => api.holidays(from, to), enabled, placeholderData: keepPreviousData, staleTime: 3_600_000 });
  return { tasks: tasks.data ?? [], absences: absences.data ?? [], holidays: holidays.data ?? [], loading: tasks.isPending };
}

/** Créneau occupé par la saisie : sans fin valide, la tâche dure son estimation (30 min par défaut, comme au serveur). */
export function ghostOf(v: PlannerValue): Slot | null {
  if (!v.date) return null;
  if (!v.startTime) return { date: v.date, startTime: null, endTime: null };
  // Plusieurs créneaux : ceux qui sont complets (début avant fin), dans l'ordre des heures ; l'enveloppe en startTime / endTime.
  if (v.extra?.length) {
    const list = sortSlots([{ startTime: v.startTime, endTime: v.endTime }, ...v.extra]
      .filter((x) => x.startTime && x.endTime && minutes(x.endTime) > minutes(x.startTime)));
    if (list.length > 1) return { date: v.date, startTime: list[0]!.startTime, endTime: list.at(-1)!.endTime, slots: list };
  }
  const s = minutes(v.startTime);
  const end = v.endTime && minutes(v.endTime) > s ? v.endTime : hhmm(Math.min(DAY_END, s + (v.estimate ?? 30)));
  return { date: v.date, startTime: v.startTime, endTime: end };
}

const live = (t: Task) => t.status !== "fait" && !t.cancelled;
const span = (a: Absence, work: [number, number]): [number, number] =>
  a.period === "matin" ? [work[0], 12 * 60] : a.period === "apres_midi" ? [12 * 60, work[1]] : work;
const absText = (a: Absence) => `${a.mine ? "Vous" : a.userName} absent·e${a.period === "matin" ? " (matin)" : a.period === "apres_midi" ? " (après-midi)" : ""}`;

export function DayPlanner({ value, taskId, teamId, meId, ownerId = meId, people, readOnly, folded = false, onPlace }: {
  value: PlannerValue;
  /** Tâche modifiée : sa version enregistrée n'est pas dessinée en double ni comptée dans les chevauchements. */
  taskId?: number;
  teamId: number | null;
  meId: number;
  /** Propriétaire du calendrier personnel visé (sans équipe). */
  ownerId?: number;
  /** Personnes concernées par les absences (attribuées, pour une tâche d'équipe) ; sinon toutes celles du calendrier. */
  people?: readonly number[];
  /** Sans droit de replanifier (indicateur fourni par le serveur) : consultation seule. */
  readOnly: boolean;
  /** Écran étroit, planning replié : seuls la position et les avertissements restent affichés (grand écran : tout). */
  folded?: boolean;
  onPlace: (slot: Slot) => void;
}) {
  const { prefs } = usePrefs();
  const ctx = useQuery({ queryKey: ["calendar-context"], queryFn: api.calendarContext, staleTime: 60_000 });
  const today = ctx.data?.today ?? new Date().toISOString().slice(0, 10);
  const [n, setN] = useState<1 | 2 | 3>(loadDays);
  const [fullDay, setFullDay] = useState(false);
  // Jour de départ : choisi par navigation, sinon celui du formulaire, sinon aujourd'hui. Quand la date du formulaire
  // change (saisie), le planning la suit (ajustement pendant le rendu, sans effet).
  const [nav, setNav] = useState<string | null>(null);
  const [seen, setSeen] = useState(value.date);
  if (seen !== value.date) {
    setSeen(value.date);
    setNav(null);
  }
  const first = nav ?? (value.date || today);
  const days = range(first, n);
  const from = days[0]!;
  const to = days[days.length - 1]!;

  const cal: Cal = teamId ? { key: `equipe:${teamId}`, team: teamId } : { key: ownerId === meId ? "moi" : `personne:${ownerId}`, owner: ownerId };
  const view = useCalendar(from, to, cal);
  const ghost = ghostOf(value);
  // Jour de la tâche hors de la vue : chargé à part pour que les avertissements restent justes.
  const outside = !!ghost && (ghost.date < from || ghost.date > to);
  const other = useCalendar(ghost?.date ?? from, ghost?.date ?? from, cal, outside);
  const isOff = (x: string) => isOffDay(x, prefs);

  const work: [number, number] = [minutes(prefs.dayStart), minutes(prefs.dayEnd)];
  const others = view.tasks.filter((t) => t.id !== taskId);
  const timedOf = (x: string) => others.filter((t) => t.date === x && t.startTime && t.endTime);
  // Un bloc par créneau (ADR-011) : les autres tâches comme la saisie.
  const blocksOf = (x: string) => timedOf(x).flatMap((t) => {
    const list = timedSlots(t);
    return list.map((sl, i) => ({ t, sl, rank: list.length > 1 ? `${i + 1}/${list.length}` : null, start: minutes(sl.startTime), end: minutes(sl.endTime!) }));
  });
  const untimedOf = (x: string) => others.filter((t) => t.date === x && !t.startTime);
  const ghostSpans = ghost?.startTime
    ? (ghost.slots && ghost.slots.length > 1 ? ghost.slots : [{ startTime: ghost.startTime, endTime: ghost.endTime }]).map((g) => [minutes(g.startTime), minutes(g.endTime!)] as const)
    : null;
  const ghostTimed = ghostSpans ? [ghostSpans[0]![0], ghostSpans.at(-1)![1]] as const : null;
  // Grille : heures de travail, élargies à ce qui en déborde (rien n'est caché) ; ou la journée complète.
  let h0 = 0;
  let h1 = 24;
  if (!fullDay) {
    const all = days.flatMap(blocksOf).map((b) => [b.start, b.end] as const);
    if (ghostTimed && days.includes(ghost!.date)) all.push(ghostTimed);
    h0 = Math.floor(Math.min(work[0], ...all.map((x) => x[0])) / 60);
    h1 = Math.min(24, Math.ceil(Math.max(work[1], ...all.map((x) => x[1])) / 60));
  }
  const hours = Array.from({ length: h1 - h0 }, (_, i) => h0 + i);
  const y = (m: number) => ((m - h0 * 60) / 60) * HOUR_PX;

  // La grille défile jusqu'à la tâche (ou au début de journée) quand on change de jour ou d'amplitude.
  const scroller = useRef<HTMLDivElement>(null);
  const target = ghostTimed && days.includes(ghost!.date) ? ghostTimed[0] : work[0];
  const viewKey = `${from}|${n}|${fullDay}`;
  const lastView = useRef<string | null>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || lastView.current === viewKey) return; // pas de saut quand on pose la tâche dans la vue affichée
    lastView.current = viewKey;
    el.scrollTop = Math.max(0, y(target) - HOUR_PX);
  });

  // Durée conservée : celle du créneau actuel (même sans fin saisie), sinon l'estimation, sinon 1 h.
  const keep = { startTime: ghost?.startTime, endTime: ghost?.endTime, estimateMinutes: value.estimate };
  const place = (x: string, start: string | null) => {
    if (readOnly) return;
    setSeen(x); // la vue ne saute pas sur le jour cliqué : elle reste où elle est
    setNav(first);
    // Plusieurs créneaux : tous décalés pour que le premier commence là (rien si l'un sortait de la journée).
    if (ghost?.slots && ghost.slots.length > 1) {
      if (start === null) return onPlace({ date: x, startTime: null, endTime: null, slots: [] });
      const moved = slotsStartingAt(ghost.slots, start);
      if (moved) onPlace({ date: x, startTime: moved[0]!.startTime, endTime: moved.at(-1)!.endTime, slots: moved });
      return;
    }
    onPlace(placeAt(x, start, keep));
  };
  const pick = (x: string, hr: number) => (e: MouseEvent<HTMLButtonElement>) => {
    let m = hr * 60;
    // Souris : position exacte au quart d'heure ; clavier (detail = 0) : début de l'heure.
    if (e.detail > 0) m = snap(hr * 60 + ((e.clientY - e.currentTarget.getBoundingClientRect().top) / HOUR_PX) * 60);
    place(x, hhmm(m));
  };
  const go = (d: string) => setNav(d);
  const setDays = (k: 1 | 2 | 3) => {
    setN(k);
    saveDays(k);
  };

  const ctxData = outside ? other : view;
  const warnings = ghost ? warningsFor(ghost, {
    tasks: ctxData.tasks, absences: ctxData.absences, holidays: ctxData.holidays, exceptId: taskId, people, isOff, today,
  }) : [];
  const holidayOf = (x: string) => view.holidays.find((h: Holiday) => h.date === x);
  const absOf = (x: string) => view.absences.filter((a) => x >= a.startDate && x <= a.endDate && (!people || people.includes(a.userId)));
  // Charge du jour : créneaux minutés non faits (et la tâche saisie si elle est posée ce jour-là), face aux heures de
  // travail. Plusieurs créneaux : la somme de leurs durées, jamais l'enveloppe du premier au dernier.
  const loadOf = (x: string) => timedOf(x).filter(live).reduce((s, t) => s + plannedMinutes(t), 0)
    + (ghostSpans && ghost!.date === x ? ghostSpans.reduce((s, g) => s + g[1] - g[0], 0) : 0);
  const capacity = work[1] - work[0];
  const cols = { gridTemplateColumns: `2.5rem repeat(${n}, minmax(0,1fr))` };

  return (
    <div className="space-y-3">
      <div className={`space-y-3 ${folded ? "hidden lg:block" : ""}`}>
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" className="btn-icon" aria-label="Jour précédent" title="Jour précédent" onClick={() => go(addDays(first, -1))}><ChevronLeft aria-hidden /></button>
        <button type="button" className="btn-ghost h-8 px-2 text-sm" onClick={() => go(today)}>Aujourd'hui</button>
        <button type="button" className="btn-icon" aria-label="Jour suivant" title="Jour suivant" onClick={() => go(addDays(first, 1))}><ChevronRight aria-hidden /></button>
        <input type="date" className="input h-8 w-auto min-w-0 py-0 text-sm" aria-label="Afficher à partir du jour" value={first}
          onChange={(e) => { if (e.target.value) go(e.target.value); }} />
        <div role="group" aria-label="Nombre de jours affichés" className="ml-auto flex rounded-md border border-control">
          {([1, 2, 3] as const).map((k) => (
            <button key={k} type="button" aria-pressed={n === k} aria-label={`${k} jour${k > 1 ? "s" : ""}`} onClick={() => setDays(k)}
              className={`h-8 px-2 text-sm first:rounded-l-md last:rounded-r-md ${n === k ? "bg-accent text-on-accent" : "text-ink-2 hover:bg-surface-2"}`}>{k} j</button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-ink-3">
        <span>{n === 1 ? longDate(first) : `${longDate(from)} → ${dayName(to)} ${dayNum(to)}`}</span>
        <button type="button" aria-pressed={fullDay} className="btn-ghost h-7 px-2 text-xs" onClick={() => setFullDay((v) => !v)}>
          {fullDay ? "Heures de travail" : "Journée complète (0–24 h)"}
        </button>
      </div>
      {readOnly && (
        <p className="flex items-center gap-1.5 rounded-md bg-surface-2/60 px-2.5 py-1.5 text-sm text-ink-2">
          <Lock aria-hidden className="size-4" strokeWidth={1.5} />Lecture seule : vous n'avez pas le droit de replanifier cette tâche.
        </p>
      )}

      <div className="overflow-hidden rounded-lg border hairline">
        <div className="grid border-b hairline" style={cols}>
          <div />
          {days.map((x) => {
            const load = loadOf(x);
            const off = isOff(x) || !!holidayOf(x);
            const over = !off && load > capacity;
            return (
              <div key={x} className={`min-w-0 border-l hairline px-1.5 py-1 ${x === today ? "bg-accent-soft/45" : off ? "bg-surface-2/35" : ""}`}>
                <p className={`truncate text-sm ${x === today ? "font-medium text-accent" : "text-ink-2"}`}>{dayName(x)} {dayNum(x)}</p>
                <p className={`truncate text-xs ${over ? "font-medium text-alert" : "text-ink-3"}`} title={`${formatDuration(load)} prévues sur ${formatDuration(capacity)}`}>
                  {off ? `${formatDuration(load)} · non travaillé` : `${formatDuration(load)} prévues sur ${formatDuration(capacity)}`}
                </p>
                {!off && (
                  <div aria-hidden className="mt-1 h-1 overflow-hidden rounded-full bg-surface-2">
                    <div className={`h-full ${over ? "bg-danger" : "bg-accent"}`} style={{ width: `${Math.min(100, (load / capacity) * 100)}%` }} />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Ligne « Journée » : tâches sans heure, fériés, absences ; un clic y pose la tâche sans heure. */}
        <div className="grid border-b hairline" style={cols}>
          <div className="px-1 py-1.5 text-right text-[0.6875rem] leading-tight text-ink-3">Journée</div>
          {days.map((x) => {
            const h = holidayOf(x);
            return (
              <div key={x} className="flex min-w-0 flex-col gap-1 border-l hairline p-1">
                {h && <span className="truncate rounded bg-surface-2 px-1 text-xs text-ink-2">{h.label}</span>}
                {absOf(x).map((a) => <span key={a.id} className="absence-hatch truncate rounded px-1 text-xs text-ink-2">{absText(a)}</span>)}
                {untimedOf(x).map((t) => (
                  <span key={t.id} style={taskSurface(t.labels)} className={`legible truncate rounded border hairline px-1 text-xs ${t.labels.length ? "" : "bg-surface text-ink"} ${live(t) ? "" : "line-through opacity-60"}`}>{t.title}</span>
                ))}
                {ghost && !ghost.startTime && ghost.date === x && (
                  <span data-ghost className="truncate rounded border-2 border-dashed border-accent bg-accent-soft/60 px-1 text-xs text-ink">{value.title || "Cette tâche"}</span>
                )}
                {!readOnly && (
                  <button type="button" className="rounded px-1 text-left text-xs text-ink-3 hover:bg-surface-2 hover:text-ink" onClick={() => place(x, null)}
                    aria-label={`Placer la tâche sur la journée du ${longDate(x)}, sans heure`}>+ Sans heure</button>
                )}
              </div>
            );
          })}
        </div>

        <div ref={scroller} className="max-h-[26rem] overflow-y-auto">
          <div className="grid" style={{ ...cols, height: hours.length * HOUR_PX }}>
            <div className="relative">
              {hours.map((hr, i) => (
                <span key={hr} className="absolute right-1 text-[0.6875rem] text-ink-3 tabular-nums" style={{ top: i * HOUR_PX + 2 }}>{hr}:00</span>
              ))}
            </div>
            {days.map((x) => (
              <div key={x} data-day={x} className={`relative min-w-0 border-l hairline ${x === today ? "bg-accent-soft/[0.14]" : isOff(x) || holidayOf(x) ? "bg-surface-2/35" : ""}`}>
                {hours.map((hr) => {
                  const offHours = hr * 60 < work[0] || hr * 60 >= work[1];
                  const cls = `block w-full border-b hairline ${offHours ? "bg-surface-2/25" : ""}`;
                  return readOnly ? <div key={hr} aria-hidden className={cls} style={{ height: HOUR_PX }} /> : (
                    <button key={hr} type="button" style={{ height: HOUR_PX }} onClick={pick(x, hr)}
                      aria-label={`Placer la tâche le ${longDate(x)} à ${hr}:00`} title={`Placer ici (${hr}:00, au quart d'heure près)`}
                      className={`${cls} cursor-pointer transition-colors duration-200 hover:bg-surface-2/50 focus-visible:relative focus-visible:z-10`} />
                  );
                })}
                {absOf(x).map((a) => {
                  const [s, e] = span(a, work);
                  return <div key={a.id} aria-hidden className="absence-hatch pointer-events-none absolute inset-x-0 z-[1]" style={{ top: y(s), height: Math.max(0, y(e) - y(s)) }} />;
                })}
                {lanes(blocksOf(x)).map(({ t, sl, rank, start, end, lane, lanes: k }) => (
                  <div key={`${t.id}-${sl.startTime}`} data-task={t.id} data-creneau={rank ?? undefined} title={`${sl.startTime}–${sl.endTime} ${t.title}${rank ? ` (créneau ${rank})` : ""}`} style={{ top: y(start), height: Math.max(18, ((end - start) / 60) * HOUR_PX - 2), left: `calc(${(lane / k) * 100}% + 2px)`, width: `calc(${100 / k}% - 4px)`, ...taskSurface(t.labels) }}
                    className={`legible pointer-events-none absolute z-[2] overflow-hidden rounded border hairline px-1 text-[0.6875rem] leading-tight ${t.labels.length ? "" : "bg-surface text-ink"} ${live(t) ? "" : "line-through opacity-60"}`}>
                    <span className="tabular-nums opacity-80">{sl.startTime}</span> {t.title}{rank && <span className="tabular-nums opacity-80"> {rank}</span>}
                  </div>
                ))}
                {ghostSpans && ghost!.date === x && ghostSpans.map(([a, b], i) => (
                  <div key={i} data-ghost aria-hidden style={{ top: y(a), height: Math.max(18, ((b - a) / 60) * HOUR_PX - 2) }}
                    className="pointer-events-none absolute inset-x-1 z-[3] overflow-hidden rounded border-2 border-dashed border-accent bg-accent-soft/70 px-1 text-[0.6875rem] leading-tight text-ink shadow-sm">
                    <span className="tabular-nums">{hhmm(a)}–{hhmm(b)}</span> {value.title || "Cette tâche"}{ghostSpans.length > 1 && <span className="tabular-nums"> {i + 1}/{ghostSpans.length}</span>}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>

      </div>

      <div aria-live="polite" className="space-y-1 text-sm">
        {ghost ? (
          <>
            <p className="text-ink-2">
              Posée le {longDate(ghost.date)}{ghost.slots && ghost.slots.length > 1 ? `, ${slotsText(ghost.slots)}` : ghost.startTime ? `, ${ghost.startTime}–${ghost.endTime}` : ", sans heure"}.
              {outside && <> <button type="button" className="underline underline-offset-2 hover:text-ink" onClick={() => go(ghost.date)}>Y aller</button></>}
            </p>
            {warnings.map((w, i) => (
              <p key={i} className="flex items-start gap-1.5 text-alert"><TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />{w.text}</p>
            ))}
            {warnings.length > 0 && <p className="text-xs text-ink-3">Avertissements indicatifs : l'enregistrement reste possible.</p>}
          </>
        ) : (
          <p className="flex items-center gap-1.5 text-ink-3"><CalendarDays aria-hidden className="size-4" strokeWidth={1.5} />
            {readOnly ? "Tâche non planifiée." : "Pas encore de date : cliquez sur un créneau pour poser la tâche."}</p>
        )}
      </div>
    </div>
  );
}
