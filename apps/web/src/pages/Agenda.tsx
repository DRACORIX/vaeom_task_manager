import type { Absence, Holiday, Me, MyTeam, Task } from "@vaeom/shared";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Bell, CalendarDays, CalendarOff, Check, ChevronLeft, ChevronRight, Columns2, Flag, Flame, Layers, Plus, Repeat, SquareSplitHorizontal, UserRound, Users, X } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { api } from "../api";
import { AbsenceDialog, absenceText } from "../components/AbsenceDialog";
import { namesOf } from "../components/AssignBox";
import { AvatarStack } from "../components/Avatar";
import { DisplayMenu } from "../components/DisplayMenu";
import { IntroBanner } from "../components/IntroBanner";
import { Skeleton } from "../components/Skeleton";
import { ErrorText } from "../components/Form";
import { LabelBadge, taskSurface } from "../components/LabelBadge";
import { type Draft, TaskDialog } from "../components/TaskDialog";
import { useTaskHover } from "../components/TaskHover";
import {
  type View, addDays, addMonths, dayName, dayNum, hhmm, isOffDay, isShown, lanes, longDate, minutes, monthGrid, monthTitle, monthsOf, nowTime, periodLabel, shift,
  startOfMonth, visibleDays, spanLabel, weekDays,
} from "../lib/dates";
import { usePrefs } from "../lib/prefs";

const VIEWS: { id: View; label: string; key: string }[] = [
  { id: "cinq", label: "5 mois", key: "5" },
  { id: "trimestre", label: "3 mois", key: "1" },
  { id: "mois", label: "Mois", key: "2" },
  { id: "semaine", label: "Semaine", key: "3" },
  { id: "jour", label: "Jour", key: "4" },
];
const HOUR_PX = 48;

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

/** Source d'un élément quand deux calendriers sont affichés : 0 = calendrier A, 1 = calendrier B. */
type Src = 0 | 1;
/** Une entrée d'un jour : la tâche prévue ce jour, ou son échéance (marqueur distinct). */
type Entry = { task: Task; kind: "prevue" | "echeance"; src: Src };
type Abs = Absence & { src: Src };
/** `cals` : noms des deux calendriers affichés (vide en vue seule) ; chaque tâche porte alors le repère de son calendrier. */
type Ctx = { teamName: (id: number | null) => string | undefined; onOpen: (t: Task) => void; meId: number; onAbsence: (a: Absence) => void; today: string; cals: [string, string] | null; isOff: (x: string) => boolean };
/** `split` : côte à côte (chaque jour coupé en deux, A | B) ; sinon tout est superposé dans le même jour. */
type Days = { byDay: Map<string, Entry[]>; holidayOf: Map<string, Holiday>; absOf: Map<string, Abs[]>; split: boolean };
/** Un calendrier affichable : le mien, celui d'une équipe, ou celui qu'une personne m'a partagé. */
type Cal = { key: string; label: string; team?: number; owner?: number };

/**
 * Repère d'un calendrier : 1 = rond bleu, 2 = losange orange. La forme double la couleur (jamais la couleur seule) ;
 * le liseré de la couleur de surface le détache de n'importe quel fond d'étiquette.
 */
const MARK = ["rounded-full bg-cal-a", "rotate-45 rounded-[1px] bg-cal-b"] as const;
const calName = (src: Src, label: string) => `calendrier ${src + 1} : ${label}`;
function Mark({ src, label, className = "size-2" }: { src: Src; label?: string; className?: string }) {
  const name = label === undefined ? undefined : calName(src, label);
  return <span role={name ? "img" : undefined} aria-label={name} aria-hidden={name ? undefined : true} title={name} className={`inline-block shrink-0 ring-1 ring-surface ${MARK[src]} ${className}`} />;
}

/**
 * Agenda. `base` : calendrier « maison » (le mien par défaut, celui d'une équipe dans l'espace d'équipe).
 * Vue seule : ce calendrier uniquement. Vue double : deux calendriers au choix, superposés ou côte à côte.
 */
export function Agenda({ me, base }: { me: Me; base?: string }) {
  const home = base ?? "moi";
  const pfx = base ? `agenda.${base}` : "agenda";
  const ctx = useQuery({ queryKey: ["calendar-context"], queryFn: api.calendarContext, staleTime: 60_000 });
  const today = ctx.data?.today ?? new Date().toISOString().slice(0, 10);
  const tz = ctx.data?.timezone ?? "Europe/Paris";
  const { prefs, ready: prefsReady } = usePrefs();
  const [view, setView] = useState<View>(() => load("agenda.vue", "mois"));
  const [allDays, setAllDays] = useState<boolean>(() => load("agenda.tousLesJours", false));
  const [double, setDouble] = useState<boolean>(() => load(`${pfx}.double`, false));
  const [split, setSplit] = useState<boolean>(() => load(`${pfx}.coteACote`, false));
  const [wantA, setA] = useState<string>(() => load(`${pfx}.a`, home));
  const [wantB, setB] = useState<string>(() => load(`${pfx}.b`, ""));
  const [cursor, setCursor] = useState<string | null>(null);
  const [params, setParams] = useSearchParams();
  const [dialog, setDialog] = useState<{ task?: Task; draft?: Draft } | null>(null);
  const [absence, setAbsence] = useState<{ absence?: Absence; date: string } | null>(null);
  // Ouverture directe d'une tâche (depuis un rappel, une notification ou le tableau de bord) : /agenda?tache=ID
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
  useEffect(() => save("agenda.tousLesJours", allDays), [allDays]);
  useEffect(() => save(`${pfx}.double`, double), [pfx, double]);
  useEffect(() => save(`${pfx}.coteACote`, split), [pfx, split]);
  useEffect(() => save(`${pfx}.a`, wantA), [pfx, wantA]);
  useEffect(() => save(`${pfx}.b`, wantB), [pfx, wantB]);

  // Vue semaine : semaine civile (depuis le premier jour choisi) ou fenêtre glissante (préférence « weekStart ») ;
  // jours non travaillés masqués en « jours ouvrables seulement ».
  const week = weekDays(day, prefs.weekStart, prefs, prefs.todayIndex);
  const days = view === "semaine" ? week : visibleDays(view, day, prefs.firstDayOfWeek);
  const from = days[0]!;
  const to = days.at(-1)!;
  const teams = useQuery({ queryKey: ["my-teams"], queryFn: api.myTeams });
  const shares = useQuery({ queryKey: ["shares"], queryFn: api.shares, staleTime: 60_000 });

  // Calendriers accessibles. Un calendrier mémorisé mais plus accessible (équipe quittée, partage retiré) est ignoré.
  const parse = (key: string): Cal | null => {
    if (key === "moi") return { key, label: "Le mien" };
    if (key.startsWith("equipe:")) {
      const id = Number(key.slice(7));
      const t = teams.data?.find((x) => x.id === id);
      if (!t && teams.isSuccess) return null;
      return { key, label: t ? `Équipe ${t.name}` : "Équipe…", team: id };
    }
    if (key.startsWith("personne:")) {
      const id = Number(key.slice(9));
      const s = shares.data?.received.find((x) => x.accepted && x.ownerId === id);
      if (!s && shares.isSuccess) return null;
      return { key, label: s ? `Calendrier de ${s.ownerName}` : "Calendrier partagé…", owner: id };
    }
    return null;
  };
  const choices: Cal[] = [
    { key: "moi", label: "Le mien" },
    ...(teams.data ?? []).map((t) => ({ key: `equipe:${t.id}`, label: `Équipe ${t.name}`, team: t.id })),
    ...(shares.data?.received ?? []).filter((x) => x.accepted).map((x) => ({ key: `personne:${x.ownerId}`, label: `Calendrier de ${x.ownerName}`, owner: x.ownerId })),
  ];
  const homeCal = parse(home) ?? { key: "moi", label: "Le mien" };
  const calA = double ? (parse(wantA) ?? homeCal) : homeCal;
  const fallbackB = choices.find((x) => x.key !== calA.key) ?? null;
  const calB = double ? ((wantB !== calA.key && parse(wantB)) || fallbackB) : null;
  const dual = !!calB;
  const sideBySide = dual && split;

  const taskQuery = (c: Cal) => (c.team ? { from, to, team: c.team } : { from, to, owner: c.owner ?? me.id });
  const tasksA = useQuery({ queryKey: ["tasks", from, to, calA.key], queryFn: () => api.tasks(taskQuery(calA)), enabled: ctx.isSuccess, placeholderData: keepPreviousData });
  const tasksB = useQuery({ queryKey: ["tasks", from, to, calB?.key], queryFn: () => api.tasks(taskQuery(calB!)), enabled: ctx.isSuccess && dual, placeholderData: keepPreviousData });
  const holidays = useQuery({ queryKey: ["holidays", from, to], queryFn: () => api.holidays(from, to), enabled: ctx.isSuccess, placeholderData: keepPreviousData, staleTime: 3_600_000 });
  const absA = useQuery({ queryKey: ["absences", from, to, calA.team, calA.owner], queryFn: () => api.absences(from, to, calA.team, calA.owner), enabled: ctx.isSuccess, placeholderData: keepPreviousData });
  const absB = useQuery({ queryKey: ["absences", from, to, calB?.team, calB?.owner], queryFn: () => api.absences(from, to, calB?.team, calB?.owner), enabled: ctx.isSuccess && dual, placeholderData: keepPreviousData });

  const d: Days = (() => {
    const byDay = new Map<string, Entry[]>();
    const push = (k: string, e: Entry) => byDay.set(k, [...(byDay.get(k) ?? []), e]);
    const seen = new Set<number>();
    const add = (list: Task[], src: Src) => {
      for (const t of list) {
        // Superposés : une tâche présente dans les deux calendriers n'apparaît qu'une fois.
        if (!sideBySide && seen.has(t.id)) continue;
        seen.add(t.id);
        if (t.date) push(t.date, { task: t, kind: "prevue", src });
        if (t.deadlineDate && t.deadlineDate !== t.date) push(t.deadlineDate, { task: t, kind: "echeance", src });
      }
    };
    add(tasksA.data ?? [], 0);
    if (dual) add(tasksB.data ?? [], 1);
    const absOf = new Map<string, Abs[]>();
    const seenAbs = new Set<number>();
    const addAbs = (list: Absence[], src: Src) => {
      for (const a of list) {
        if (!sideBySide && seenAbs.has(a.id)) continue;
        seenAbs.add(a.id);
        for (let x = a.startDate < from ? from : a.startDate; x <= a.endDate && x <= to; x = addDays(x, 1)) absOf.set(x, [...(absOf.get(x) ?? []), { ...a, src }]);
      }
    };
    addAbs(absA.data ?? [], 0);
    if (dual) addAbs(absB.data ?? [], 1);
    return { byDay, absOf, holidayOf: new Map((holidays.data ?? []).map((h) => [h.date, h])), split: sideBySide };
  })();
  const teamName = (id: number | null) => teams.data?.find((t) => t.id === id)?.name;
  const c: Ctx = { teamName, onOpen: (t) => setDialog({ task: t }), meId: me.id, onAbsence: (a) => setAbsence({ absence: a, date: a.startDate }), today, cals: calB ? [calA.label, calB.label] : null, isOff: (x) => isOffDay(x, prefs) };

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

  // Nouvelle tâche : dans le calendrier A (le mien, ou l'équipe). En vue seule, le calendrier est imposé (perso / équipe séparés).
  const create = (x: Draft) => setDialog({ draft: { ...x, teamId: calA.team ?? null, lockTeam: !dual } });
  const openDay = (x: string) => {
    setCursor(x);
    setView("jour");
  };
  const grid = { today, shown: (x: string) => isShown(x, prefs), first: prefs.firstDayOfWeek, d, c, onDay: openDay, onCreate: (x: string) => create({ date: x }) };
  const timed = view === "semaine" || view === "jour";
  const multi = view === "trimestre" || view === "cinq";
  const loading = !prefsReady || tasksA.isPending || absA.isPending;
  const options = (except: string) => choices.filter((o) => o.key !== except).map((o) => <option key={o.key} value={o.key}>{o.label}</option>);
  const seg = (on: boolean) => `flex h-7 items-center gap-1.5 rounded-md px-2.5 text-sm transition-colors duration-200 [&_svg]:size-4 [&_svg]:stroke-[1.75] ${on ? "bg-surface-2 text-ink" : "text-ink-2 hover:text-ink"}`;

  return (
    <>
      {!base && <IntroBanner kind="perso" />}
      {/* Ligne 1 : navigation (position fixe, à gauche : on peut cliquer plusieurs fois au même endroit) et la période.
          Ligne 2, juste au-dessus de la grille : la vue, les jours affichés, le groupe « calendriers », les réglages d'affichage,
          puis les actions alignées à droite (elles passent à la ligne sur écran étroit). */}
      <header className="mb-5 space-y-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <div className="flex shrink-0 items-center gap-1">
            <button className="btn-icon" aria-label="Période précédente" title="Précédent (←)" onClick={() => setCursor(shift(view, day, -1))}><ChevronLeft aria-hidden /></button>
            <button className="btn-secondary h-8 px-3 text-sm" onClick={() => setCursor(null)} title="Aujourd'hui (t)"><CalendarDays aria-hidden />Aujourd'hui</button>
            <button className="btn-icon" aria-label="Période suivante" title="Suivant (→)" onClick={() => setCursor(shift(view, day, 1))}><ChevronRight aria-hidden /></button>
          </div>
          <h1 className="min-w-0">{view === "semaine" && prefs.weekStart !== "lundi" ? spanLabel(week[0]!, week.at(-1)!, false) : periodLabel(view, day, prefs.firstDayOfWeek)}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div role="radiogroup" aria-label="Vue" className="flex max-w-full flex-wrap rounded-lg border hairline bg-surface p-0.5">
            {VIEWS.map((v) => (
              <button key={v.id} role="radio" aria-checked={view === v.id} title={`${v.label} (${v.key})`} onClick={() => setView(v.id)} className={seg(view === v.id)}>{v.label}</button>
            ))}
          </div>
          {multi && (
            <div role="radiogroup" aria-label="Jours affichés" className="flex rounded-lg border hairline bg-surface p-0.5">
              <button role="radio" aria-checked={allDays} className={seg(allDays)} title="Une ligne par jour, même vide (« libre »)" onClick={() => setAllDays(true)}>Tous les jours</button>
              <button role="radio" aria-checked={!allDays} className={seg(!allDays)} title="Les jours vides consécutifs sont regroupés sur une ligne" onClick={() => setAllDays(false)}>Jours avec tâches</button>
            </div>
          )}
          {/* Tout ce qui concerne les calendriers affichés tient dans une seule boîte : nombre, choix (1 bleu, 2 orange), disposition. */}
          <div role="group" aria-label="Calendriers affichés" className="flex max-w-full min-w-0 flex-wrap items-center gap-1 rounded-lg border hairline bg-surface p-0.5">
            <div role="radiogroup" aria-label="Nombre de calendriers" className="flex">
              <button role="radio" aria-checked={!double} className={seg(!double)} title={`Seulement ${base ? "le calendrier de l'équipe" : "votre calendrier"}`} onClick={() => setDouble(false)}>{base ? "L'équipe" : "Le mien"}</button>
              <button role="radio" aria-checked={double} className={seg(double)} title="Afficher deux calendriers ensemble (le vôtre, une équipe, un calendrier partagé)" onClick={() => setDouble(true)}><Columns2 aria-hidden />Deux calendriers</button>
            </div>
            {double && (
              <>
                <Divider />
                <CalSelect src={0} value={calA.key} onChange={setA}>
                  <option value={calA.key}>{calA.label}</option>
                  {options(calA.key).filter((o) => o.key !== calB?.key)}
                </CalSelect>
                {calB ? (
                  <CalSelect src={1} value={calB.key} onChange={setB}>{options(calA.key)}</CalSelect>
                ) : <span className="px-2 text-sm text-ink-3">Aucun autre calendrier accessible</span>}
                <Divider />
                <div role="radiogroup" aria-label="Disposition des deux calendriers" className="flex">
                  <button role="radio" aria-checked={!split} className={seg(!split)} title="Les deux calendriers dans les mêmes jours ; chaque tâche porte le repère de son calendrier (rond bleu 1, losange orange 2)" onClick={() => setSplit(false)}><Layers aria-hidden />Superposés</button>
                  <button role="radio" aria-checked={split} className={seg(split)} title="Chaque jour coupé en deux : calendrier 1 (bleu) à gauche, calendrier 2 (orange) à droite" onClick={() => setSplit(true)}><SquareSplitHorizontal aria-hidden />Côte à côte</button>
                </div>
                <button className="btn-icon size-7" aria-label="Retirer le deuxième calendrier" title="Retirer le deuxième calendrier" onClick={() => setDouble(false)}><X aria-hidden /></button>
              </>
            )}
          </div>
          <DisplayMenu timed={timed} />
          <div className="ml-auto flex flex-wrap justify-end gap-2">
            <button className="btn-secondary" onClick={() => setAbsence({ date: day })} title="Congé, arrêt, temps bloqué… (a)"><CalendarOff aria-hidden />Absence</button>
            <button className="btn-primary" onClick={() => create({ date: day })} title={`Nouvelle tâche dans ${calA.key === "moi" ? "votre calendrier" : calA.label} (n)`}><Plus aria-hidden />Nouvelle tâche</button>
          </div>
        </div>
      </header>
      <ErrorText error={ctx.error ?? tasksA.error ?? tasksB.error ?? holidays.error ?? absA.error ?? absB.error} />

      {loading && <Skeleton variant={timed ? "grille" : "mois"} />}
      {!loading && multi && <Months n={monthsOf(view)} day={day} allDays={allDays} {...grid} />}
      {!loading && view === "mois" && <MonthView day={day} {...grid} />}
      {!loading && timed && (
        <TimeGrid days={view === "jour" ? [day] : week}
          today={today} tz={tz} d={d} c={c} onDay={openDay} hours={prefs.workHoursOnly ? [prefs.dayStart, prefs.dayEnd] : null} work={[prefs.dayStart, prefs.dayEnd]}
          onCreate={(x, start) => create({ date: x, startTime: start, endTime: start ? hhmm(minutes(start) + 60) : null })} />
      )}

      <p className="meta mt-4">
        Raccourcis : <Kbd>5</Kbd> <Kbd>1</Kbd>–<Kbd>4</Kbd> vues · <Kbd>t</Kbd> aujourd'hui · <Kbd>←</Kbd> <Kbd>→</Kbd> naviguer · <Kbd>n</Kbd> nouvelle tâche · <Kbd>a</Kbd> absence · fuseau {tz}
      </p>

      {current && <TaskDialog key={current.task?.id ?? "new"} {...current} teams={(teams.data ?? []) as MyTeam[]} meId={me.id} onClose={closeDialog} />}
      {absence && <AbsenceDialog key={absence.absence?.id ?? "new"} {...absence} onClose={() => setAbsence(null)} />}
    </>
  );
}

const Kbd = ({ children }: { children: string }) => <kbd className="rounded border hairline bg-surface px-1.5 py-0.5 font-sans text-xs text-ink-2">{children}</kbd>;

const Divider = () => <span aria-hidden className="mx-0.5 hidden h-5 w-px bg-[var(--line)] sm:block" />;

/** Choix d'un calendrier, marqué de sa couleur (bord gauche) et de son repère (rond 1 / losange 2), comme les tâches de la grille. */
function CalSelect({ src, value, onChange, children }: { src: Src; value: string; onChange: (v: string) => void; children: ReactNode }) {
  const name = `Calendrier ${src + 1} (${src ? "orange, losange" : "bleu, rond"})`;
  return (
    <span className="relative flex min-w-0 max-w-full items-center">
      <Mark src={src} className="pointer-events-none absolute left-3 size-2.5" />
      <select aria-label={name} title={name} className="input h-7 w-auto max-w-full min-w-0 truncate border-l-4 py-0 pl-7 text-sm" style={{ borderLeftColor: `var(--color-cal-${src ? "b" : "a"})` }}
        value={value} onChange={(e) => onChange(e.target.value)}>
        {children}
      </select>
    </span>
  );
}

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
          aria-label={`${dl ? "Échéance : " : ""}${t.title}${t.seriesId ? ", tâche récurrente" : ""}${c.cals ? ` (${calName(e.src, c.cals[e.src])})` : ""}`}
          style={dl ? undefined : taskSurface(t.labels)}
          className={`legible flex w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left text-[0.8125rem] transition-[filter,opacity] duration-200 hover:brightness-95
            ${dl ? "border border-dashed border-ink-3 bg-surface text-ink" : t.labels.length ? "" : "bg-surface-2/70 text-ink"}
            ${t.important && !dl ? "important" : ""} ${off ? "line-through opacity-55" : ""}`}>
          {c.cals && <Mark src={e.src} label={c.cals[e.src]} />}
          {dl && <Flag aria-hidden className="size-3.5 shrink-0" strokeWidth={1.75} />}
          {t.status === "fait" && <Check aria-hidden className="size-3.5 shrink-0" strokeWidth={2} />}
          {!dl && t.startTime && <span className="shrink-0 tabular-nums opacity-80">{t.startTime}</span>}
          {dl && t.deadlineTime && <span className="shrink-0 tabular-nums opacity-80">{t.deadlineTime}</span>}
          <span className="min-w-[2.5rem] flex-1 truncate">{t.title}</span>
          {!compact && t.assignees.length > 0 && <Assignee t={t} meId={c.meId} short />}
          <AvatarStack people={t.people} size={compact ? 14 : 16} className={t.assignees.length > 0 && !compact ? "" : "ml-auto"} />
          {!compact && team && <Users aria-hidden className="ml-auto size-3.5 shrink-0 opacity-70" strokeWidth={1.5} />}
          {!compact && t.important && <Flame aria-hidden className="size-3.5 shrink-0 text-danger" strokeWidth={1.5} />}
          {!compact && t.reminders.length > 0 && <Bell aria-hidden className="size-3.5 shrink-0 opacity-70" strokeWidth={1.5} />}
          {!compact && t.seriesId && <span title={t.recurrenceSummary ?? "Tâche récurrente"} className="shrink-0"><Repeat aria-hidden className="size-3.5 opacity-70" strokeWidth={1.5} /></span>}
        </button>
      {hover.card}
    </>
  );
}

/**
 * Personnes à qui la tâche d'équipe est attribuée : icône + nom (« vous » si c'est moi, puis « +2 » s'il y en a d'autres),
 * état de mon attribution (ou de la première) si pas encore acceptée et si le serveur me le montre.
 */
function Assignee({ t, meId, short = false }: { t: Task; meId: number; short?: boolean }) {
  const a = t.assignees.find((x) => x.assigneeId === meId) ?? t.assignees[0]!;
  const more = t.assignees.length > 1 ? ` +${t.assignees.length - 1}` : "";
  const name = `${a.assigneeId === meId ? "Vous" : a.assigneeName}${more}`;
  const pending = a.state !== null && a.state !== "acceptee";
  const label = `Attribuée à ${namesOf(t.assignees, meId)}${pending ? (a.state === "en_attente" ? " (en attente)" : " (à accepter)") : ""}`;
  return short ? (
    <span title={label} className="ml-auto flex min-w-0 items-center gap-0.5 text-xs opacity-80"><UserRound aria-label={label} className="size-3.5 shrink-0" strokeWidth={1.75} /><span className="max-w-16 truncate">{name.split(" ")[0]}{more}</span></span>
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

/**
 * Contenu d'un jour (absences puis tâches). Côte à côte : deux colonnes teintées, A à gauche, B à droite.
 * `limit` : nombre maximal de tâches par colonne, avec « + n autres » qui ouvre le jour.
 */
function DayItems({ d, x, c, limit, compact = false, absences = true, onMore }: { d: Days; x: string; c: Ctx; limit?: number; compact?: boolean; absences?: boolean; onMore?: () => void }) {
  const one = (src?: Src) => {
    const items = (d.byDay.get(x) ?? []).filter((e) => src === undefined || e.src === src);
    const abs = absences ? (d.absOf.get(x) ?? []).filter((a) => src === undefined || a.src === src) : [];
    const shown = limit ? items.slice(0, limit) : items;
    return (
      <>
        {abs.slice(0, limit ? 2 : undefined).map((a) => <AbsenceChip key={`${a.src}-${a.id}`} a={a} c={c} />)}
        {shown.map((e) => <Chip key={`${e.src}-${e.kind}-${e.task.id}`} e={e} c={c} compact={compact || d.split} />)}
        {items.length > shown.length && (
          <button className="px-1.5 text-left text-xs text-ink-2 hover:text-ink" onClick={(ev) => { ev.stopPropagation(); onMore?.(); }}>
            + {items.length - shown.length} autre{items.length - shown.length > 1 ? "s" : ""}
          </button>
        )}
      </>
    );
  };
  if (!d.split) return one();
  return (
    <div className="grid grid-cols-2 gap-1">
      {([0, 1] as const).map((s) => <div key={s} className={`min-h-6 min-w-0 space-y-1 rounded-md p-0.5 cal-tint-${s}`}>{one(s)}</div>)}
    </div>
  );
}

type GridProps = { today: string; shown: (x: string) => boolean; first: number; d: Days; c: Ctx; onDay: (x: string) => void; onCreate: (x: string) => void };

/**
 * 3 ou 5 mois en colonnes, hauteur adaptée au contenu. « Jours avec tâches » : un jour vide tient sur une ligne fine,
 * plusieurs jours vides consécutifs se replient en une seule ligne (« 12 – 18 · libre »). « Tous les jours » : une ligne par jour.
 */
function Months({ n, day, allDays, ...p }: GridProps & { n: number; day: string; allDays: boolean }) {
  const months = Array.from({ length: n }, (_, i) => addMonths(startOfMonth(day), i));
  return (
    <div className={`grid items-start gap-4 ${n === 5 ? "md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5" : "lg:grid-cols-3"}`}>
      {months.map((m) => <MonthColumn key={m} month={m} allDays={allDays} {...p} />)}
    </div>
  );
}

function MonthColumn({ month, allDays, today, shown, d, c, onDay, onCreate }: GridProps & { month: string; allDays: boolean }) {
  const days = visibleDays("trimestre", month).filter((x) => x.slice(0, 7) === month.slice(0, 7) && shown(x));
  const rows: ({ kind: "jour"; d: string } | { kind: "vide"; from: string; to: string; n: number })[] = [];
  for (const x of days) {
    const busy = (d.byDay.get(x)?.length ?? 0) > 0 || d.holidayOf.has(x) || d.absOf.has(x) || x === today;
    const last = rows.at(-1);
    if (busy) rows.push({ kind: "jour", d: x });
    else if (!allDays && last?.kind === "vide") Object.assign(last, { to: x, n: last.n + 1 });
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
                className={`flex h-7 w-full items-center gap-2 border-b hairline px-4 text-left text-xs text-ink-3 transition-colors duration-200 hover:bg-surface-2/40 ${r.to < today ? "past-hatch" : c.isOff(r.from) && r.n === 1 ? "bg-surface-2/30" : ""}`}>
                <span className="tabular-nums">{r.n === 1 ? `${dayName(r.from)} ${dayNum(r.from)}` : `${dayNum(r.from)} – ${dayNum(r.to)}`}</span>
                <span>· {r.to < today ? "passé" : "libre"}</span>
              </button>
            </li>
          ) : (
            <li key={r.d} className={`flex gap-3 border-b hairline px-3 py-2 ${r.d === today ? "bg-accent-soft/40 shadow-[inset_3px_0_0_var(--color-accent)]" : r.d < today ? "past-hatch" : c.isOff(r.d) || d.holidayOf.has(r.d) ? "bg-surface-2/30" : ""}`}>
              <button onClick={() => onDay(r.d)} aria-label={`Voir le ${longDate(r.d)}`} className="w-12 shrink-0 text-left">
                <span className={`block text-xs ${r.d === today ? "font-medium text-accent" : "text-ink-3"}`}>{r.d === today ? "Auj." : dayName(r.d)}</span>
                <span className={`grid size-7 place-items-center rounded-full tabular-nums ${r.d === today ? "bg-accent text-on-accent" : r.d < today ? "text-ink-3" : "text-ink"}`}>{dayNum(r.d)}</span>
              </button>
              <div className="min-w-0 flex-1 space-y-1 pt-0.5" onClick={() => onCreate(r.d)}>
                {d.holidayOf.get(r.d) && <HolidayTag h={d.holidayOf.get(r.d)!} />}
                <DayItems d={d} x={r.d} c={c} />
                {r.d === today && !d.byDay.get(r.d)?.length && <p className="text-xs text-ink-3">Aujourd'hui · rien de prévu</p>}
              </div>
            </li>
          ),
        )}
      </ol>
    </section>
  );
}

function MonthView({ day, today, shown, first, d, c, onDay, onCreate }: GridProps & { day: string }) {
  const weeks = monthGrid(day, first).map((w) => w.filter(shown));
  const cols = weeks[0]!.length;
  const month = day.slice(0, 7);
  return (
    <div className="card overflow-hidden p-0">
      <div className="grid border-b hairline" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0,1fr))` }}>
        {weeks[0]!.map((x) => <div key={x} className="px-3 py-2 text-sm text-ink-2">{dayName(x, "long")}</div>)}
      </div>
      {weeks.map((w) => (
        <div key={w[0]} className="grid border-b hairline last:border-0" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0,1fr))` }}>
          {w.map((x) => {
            const h = d.holidayOf.get(x);
            const off = x.slice(0, 7) !== month;
            const isToday = x === today;
            return (
              <div key={x} onClick={() => onCreate(x)} title="Cliquer pour ajouter une tâche ce jour-là"
                className={`group flex min-h-28 cursor-pointer flex-col gap-1 border-r hairline p-1.5 transition-colors duration-200 last:border-r-0 hover:bg-surface-2/40
                  ${isToday ? "bg-accent-soft/30 shadow-[inset_0_0_0_2px_color-mix(in_srgb,var(--color-accent)_45%,transparent)]" : x < today ? "past-hatch" : c.isOff(x) || h ? "bg-surface-2/35" : ""}`}>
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
                <DayItems d={d} x={x} c={c} limit={3} compact onMore={() => onDay(x)} />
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
  // Côte à côte : chaque colonne de jour est coupée en deux moitiés (A, B) ; superposé : une seule.
  const halves: Src[] = d.split ? [0, 1] : [0];
  const half = (src: Src) => (d.split ? { left: `${src * 50}%`, width: "50%" } : { left: 0, width: "100%" });
  return (
    <div className="card overflow-hidden p-0">
      <div className="grid overflow-hidden border-b hairline [scrollbar-gutter:stable]" style={{ gridTemplateColumns: cols }}>
        <div />
        {days.map((x) => (
          <button key={x} onClick={() => onDay(x)}
            className={`flex items-baseline gap-2 border-l hairline px-3 py-2 text-left ${x === today ? "bg-accent-soft/45" : x < today ? "past-hatch" : c.isOff(x) ? "bg-surface-2/35" : ""}`}>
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
            const sub: Days = { ...d, byDay: new Map([[x, allDayOf(x)]]), absOf: new Map([[x, fullAbs(x)]]) };
            return (
              <div key={x} onClick={() => onCreate(x, null)} className={`flex min-h-8 cursor-pointer flex-col gap-1 border-l hairline p-1 hover:bg-surface-2/40 ${x === today ? "bg-accent-soft/20" : c.isOff(x) ? "bg-surface-2/35" : ""}`}>
                {h && <HolidayTag h={h} />}
                <DayItems d={sub} x={x} c={c} />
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
            const isToday = x === today;
            return (
              <div key={x} className={`relative border-l hairline ${isToday ? "bg-accent-soft/[0.14]" : c.isOff(x) || d.holidayOf.has(x) ? "bg-surface-2/35" : ""}`}>
                {d.split && halves.map((s) => <div key={s} aria-hidden className={`pointer-events-none absolute inset-y-0 cal-tint-${s}`} style={half(s)} />)}
                {Array.from({ length: n }, (_, i) => {
                  const hr = i + h0;
                  const offHours = !hours && (hr * 60 < minutes(work[0]) || hr * 60 >= minutes(work[1]));
                  return (
                    <div key={hr} onClick={() => onCreate(x, `${String(hr).padStart(2, "0")}:00`)} title={`Ajouter à ${hr}:00`} style={{ height: px }}
                      className={`relative cursor-pointer border-b hairline transition-colors duration-200 hover:bg-surface-2/50 ${offHours ? "bg-surface-2/25" : ""}`} />
                  );
                })}
                {(d.absOf.get(x) ?? []).map((a) => {
                  const [s, e] = halfSpan(a, work);
                  return (
                    <div key={`${a.src}-${a.id}`} className="absence-hatch pointer-events-none absolute z-[2] border-y border-[color-mix(in_srgb,var(--color-shadow)_12%,transparent)]" style={{ top: y(s), height: Math.max(0, y(e) - y(s)), ...half(d.split ? a.src : 0) }}>
                      <span className="pointer-events-auto m-1 block max-w-[calc(100%-8px)]"><AbsenceChip a={a} c={c} /></span>
                    </div>
                  );
                })}
                {x < today && <div aria-hidden className="past-hatch pointer-events-none absolute inset-0 z-[1]" />}
                {isToday && nowMin > h0 * 60 && <div aria-hidden className="past-hatch pointer-events-none absolute inset-x-0 top-0 z-[1]" style={{ height: Math.min(y(nowMin), n * px) }} />}
                {halves.map((s) =>
                  lanes(timedOf(x).filter((e) => !d.split || e.src === s).map((e) => ({ e, start: minutes(e.task.startTime!), end: minutes(e.task.endTime!) })))
                    .map(({ e, start, end, lane, lanes: k }) => <Timed key={`${e.src}-${e.task.id}`} e={e} c={c} top={y(start)} px={px} minutes={end - start} lane={lane} lanes={k} split={d.split} />),
                )}
                {isToday && nowMin >= h0 * 60 && nowMin <= h1 * 60 && (
                  <div aria-label={`Maintenant, ${now}`} className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-accent shadow-[0_-1.5px_0_var(--color-surface),0_1.5px_0_var(--color-surface)]" style={{ top: y(nowMin) }}>
                    <span className="absolute -top-1.5 -left-1 size-2.5 rounded-full bg-accent ring-2 ring-surface" />
                    <span className="absolute -top-2.5 right-1 rounded bg-accent px-1 text-[0.6875rem] text-on-accent tabular-nums ring-2 ring-surface">{now}</span>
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

function Timed({ e, c, top, px, minutes: dur, lane, lanes: k, split }: { e: Entry; c: Ctx; top: number; px: number; minutes: number; lane: number; lanes: number; split: boolean }) {
  const t = e.task;
  const h = Math.max(22, (dur / 60) * px - 2);
  const team = c.teamName(t.teamId);
  const off = t.status === "fait" || t.cancelled;
  const hover = useTaskHover({ task: t, team, meId: c.meId, onOpen: () => c.onOpen(t) });
  // Position dans le jour (ou dans sa moitié, côte à côte) : couloirs pour les créneaux qui se chevauchent.
  const span = split ? 50 : 100;
  const base = split ? e.src * 50 : 0;
  const dot: ReactNode = c.cals && <Mark src={e.src} label={c.cals[e.src]} />;
  return (
    <>
      <button {...hover.bind} onClick={() => c.onOpen(t)} aria-label={`${t.startTime}–${t.endTime} ${t.title}${t.seriesId ? ", tâche récurrente" : ""}${c.cals ? ` (${calName(e.src, c.cals[e.src])})` : ""}`}
        style={{ top, height: h, left: `calc(${base + (lane / k) * span}% + 2px)`, width: `calc(${span / k}% - 4px)`, ...taskSurface(t.labels) }}
        className={`legible absolute z-[3] flex flex-col justify-start overflow-hidden rounded-md border hairline px-2 py-0.5 text-left text-[0.8125rem] shadow-sm transition-[filter] duration-200 hover:z-20 hover:brightness-95
          ${t.labels.length ? "" : "bg-surface text-ink"} ${t.important ? "important" : ""} ${off ? "line-through opacity-60" : ""}`}>
        {h < 40 ? (
          <span className="flex min-w-0 items-center gap-1">{dot}<span className="tabular-nums opacity-80">{t.startTime}</span> <span className="truncate">{t.title}</span>{t.assignees.length > 0 && <Assignee t={t} meId={c.meId} short />}</span>
        ) : (
          <>
            <span className="flex items-center gap-1 overflow-hidden whitespace-nowrap tabular-nums opacity-80">{dot}{t.status === "fait" && <Check aria-hidden className="size-3.5" strokeWidth={2} />}{t.seriesId && <span title={t.recurrenceSummary ?? "Tâche récurrente"}><Repeat aria-hidden className="size-3.5" strokeWidth={1.5} /></span>}{t.startTime}–{t.endTime}</span>
            <span className="block truncate">{t.title}</span>
            {t.assignees.length > 0 && <Assignee t={t} meId={c.meId} />}
            {team && h > 52 && <span className="block truncate text-xs opacity-80">Équipe {team}</span>}
            {/* Grande case (grand écran, longue tâche) : plus de détails, sans agrandir le texte. */}
            {h > 64 && t.labels.length > 0 && <span className="mt-0.5 flex flex-wrap gap-1">{t.labels.slice(0, h > 120 ? 4 : 1).map((l) => <LabelBadge key={l.id} label={l} />)}</span>}
            {h > 96 && t.description && <span className="mt-1 block text-xs whitespace-pre-line opacity-80" style={{ display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: Math.max(1, Math.floor((h - 90) / 16)), overflow: "hidden" }}>{t.description}</span>}
          </>
        )}
        {t.important && <Flame aria-hidden className="absolute top-1 right-1 size-3.5 text-danger" strokeWidth={1.5} />}
        {h >= 40 && <AvatarStack people={t.people} size={16} className="absolute right-1 bottom-1" />}
      </button>
      {hover.card}
    </>
  );
}
