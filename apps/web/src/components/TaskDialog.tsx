import type { ChecklistItem, ChecklistItemInput, MyTeam, RecurrenceInput, ReminderInput, Task } from "@vaeom/shared";
import { MAX_ASSIGNEES, MAX_CHECKLIST, MAX_SLOTS, REMINDER_PRESETS, REPEATS, SLOTS_ORDER_PROBLEM, formatDuration, hasPerm, slotsProblem, sortSlots, timingProblem } from "@vaeom/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CalendarRange, Check, ChevronDown, CircleStop, Flag, Flame, Plus, Save, Trash2, TriangleAlert, X } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Link, useBlocker, useNavigate } from "react-router";
import { api } from "../api";
import { Assignments } from "./AssignBox";
import { hhmm, minutes } from "../lib/dates";
import type { Slot } from "../lib/planning";
import { ChecklistCounter, ChecklistEditor, checklistPayload } from "./ChecklistEditor";
import { DayPlanner } from "./DayPlanner";
import { EveryoneCheckbox } from "./EveryoneCheckbox";
import { ErrorText, Field } from "./Form";
import { InfoTip } from "./InfoTip";
import { LabelBadge } from "./LabelBadge";
import { RecurrenceEditor, ScopePrompt, defaultRecurrence, ruleProblem } from "./RecurrenceEditor";
import { URGENCY } from "./Reminders";

/** Proposition par défaut d'un rappel à date précise : demain (ou le jour de la tâche) à 9 h. Simple suggestion, modifiable. */
const defaultAt = (date: string | null) => `${date ?? new Date(Date.now() + 864e5).toISOString().slice(0, 10)}T09:00`;

/** `lockTeam` : calendrier imposé par la page (agenda personnel ou espace d'équipe), pas de choix du calendrier à la création. */
export type Draft = { date: string | null; startTime?: string | null; endTime?: string | null; teamId?: number | null; lockTeam?: boolean };

/** Recherche sans casse ni accents (« lea » trouve « Léa »). */
const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

const ESTIMATES = [15, 30, 45, 60, 90, 120, 180, 240, 480, 960];

/** Ligne de créneau du formulaire (chaînes vides = non renseigné). */
type SlotRow = { startTime: string; endTime: string };

/**
 * Créneaux saisis (ADR-011), dans l'ordre des lignes : début manquant, puis les règles communes avec le serveur
 * (slotsProblem). Les lignes sont triées à l'envoi : l'ordre de saisie n'est pas une erreur.
 */
export function slotRowsProblem(date: string, rows: readonly SlotRow[]): string | null {
  if (rows.length < 2) return null;
  const i = rows.findIndex((r) => !r.startTime);
  if (i >= 0) return `Créneau ${i + 1} : indiquez l'heure de début`;
  const p = slotsProblem(date || null, rows.map((r) => ({ startTime: r.startTime, endTime: r.endTime || null })));
  return p === SLOTS_ORDER_PROBLEM ? null : p;
}

/** Ligne ajoutée par « Ajouter un créneau » : une heure après la fin du dernier créneau, 1 h ; vide si la journée est finie. */
function nextRow(last: SlotRow): SlotRow {
  const from = last.endTime || (last.startTime ? hhmm(Math.min(minutes(last.startTime) + 60, 24 * 60 - 1)) : "");
  if (!from) return { startTime: "", endTime: "" };
  const a = minutes(from) + 60;
  return a + 60 > 24 * 60 - 1 ? { startTime: "", endTime: "" } : { startTime: hhmm(a), endTime: hhmm(a + 60) };
}

/** Paramètres facultatifs : chacun s'ajoute par un bouton « + … » et se retire par sa croix (qui vide ses valeurs). */
type Key = "date" | "echeance" | "etiquettes" | "rappels" | "attribution" | "liste" | "repeter";
const CHIPS: { key: Key; label: string }[] = [
  { key: "date", label: "Date" },
  { key: "echeance", label: "Échéance" },
  { key: "etiquettes", label: "Étiquettes" },
  { key: "rappels", label: "Rappel" },
  { key: "attribution", label: "Attribuer" },
  { key: "liste", label: "Liste" },
  { key: "repeter", label: "Répéter" },
];


/**
 * Section d'un paramètre : titre, aide repliée (i), croix de retrait. À l'ouverture par son bouton « + … », le focus
 * passe au premier champ ; l'en-tête est `relative` pour y placer l'infobulle sans déborder.
 */
function Section({ title, hint, info, extra, onRemove, focusOnMount, children }: {
  title: string; hint?: string; info?: ReactNode; extra?: ReactNode; onRemove?: () => void; focusOnMount?: boolean; children: ReactNode;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusOnMount) box.current?.querySelector<HTMLElement>("input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not([data-remove]):not([aria-describedby]):not(:disabled), a[href]")?.focus();
  }, [focusOnMount]);
  return (
    <div ref={box} role="group" aria-labelledby={id} className="space-y-2.5">
      <div className="relative flex min-h-8 flex-wrap items-center gap-x-1.5">
        <h3 id={id} className="text-sm font-medium text-ink-2">{title}</h3>
        {extra}
        {hint && <span className="text-sm text-ink-3">{hint}</span>}
        {info && <InfoTip label={`Aide : ${title}`}>{info}</InfoTip>}
        {onRemove && (
          <button type="button" data-remove className="btn-icon ml-auto hover:text-danger" aria-label={`Retirer : ${title}`} title="Retirer (vide ses valeurs)" onClick={onRemove}>
            <X aria-hidden />
          </button>
        )}
      </div>
      {children}
    </div>
  );
}

type DialogProps = { task?: Task; draft?: Draft; teams: MyTeam[]; meId: number; onClose: () => void };

/**
 * Création (draft) ou modification (task) d'une tâche. Les listes ne donnent qu'un extrait d'une longue description
 * (descriptionComplete = false) : la tâche complète est d'abord relue (GET /api/tasks/:id), sinon l'enregistrement
 * remplacerait la description par son extrait. Pendant ce court chargement, rien ne s'ouvre ; en cas d'échec, un
 * message dans une boîte de dialogue, avec « Fermer ».
 */
export function TaskDialog(props: DialogProps) {
  const partial = !!props.task && props.task.descriptionComplete === false;
  const full = useQuery({ queryKey: ["tache", props.task?.id], queryFn: () => api.task(props.task!.id), enabled: partial, staleTime: 0, gcTime: 0 });
  if (!partial) return <TaskDialogForm {...props} />;
  if (full.data) return <TaskDialogForm {...props} task={full.data} />;
  if (full.error) return <LoadError error={full.error} onClose={props.onClose} />;
  return null;
}

/** Tâche illisible (supprimée, droit retiré entre-temps) : message et « Fermer ». */
function LoadError({ error, onClose }: { error: Error; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="tache-erreur" className="m-auto w-[min(420px,calc(100vw-1rem))] rounded-xl border hairline bg-surface p-5 text-ink shadow-xl backdrop:bg-ink/25">
      <h2 id="tache-erreur" className="mb-2">Tâche indisponible</h2>
      <ErrorText error={error} />
      <div className="mt-4 flex justify-end">
        <button className="btn-secondary" onClick={() => ref.current?.close()}><X aria-hidden />Fermer</button>
      </div>
    </dialog>
  );
}

function TaskDialogForm({ task, draft, teams, meId, onClose }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const qc = useQueryClient();
  const navigate = useNavigate();
  // Liste telle que chargée à l'ouverture, figée : une coche reçue en temps réel ensuite ne compte pas comme un changement fait ici.
  const [initialChecklist] = useState<ChecklistItem[]>(() => task?.checklist ?? []);
  // « Ajouter un créneau » : le focus clavier va sur le début de la ligne ajoutée (pas à l'ouverture du formulaire).
  const [slotAdded, setSlotAdded] = useState(false);
  const [f, setF] = useState(() => ({
    title: task?.title ?? "",
    description: task?.description ?? "",
    important: !!task?.important,
    date: task?.date ?? draft?.date ?? "",
    // Premier créneau ; les suivants (tâche à plusieurs créneaux, ADR-011) dans `extra`.
    startTime: (task?.slots && task.slots.length > 1 ? task.slots[0]!.startTime : task?.startTime) ?? draft?.startTime ?? "",
    endTime: (task?.slots && task.slots.length > 1 ? task.slots[0]!.endTime : task?.endTime) ?? draft?.endTime ?? "",
    extra: (task?.slots && task.slots.length > 1 ? task.slots.slice(1).map((x) => ({ startTime: x.startTime, endTime: x.endTime ?? "" })) : []) as SlotRow[],
    deadlineDate: task?.deadlineDate ?? "",
    deadlineTime: task?.deadlineTime ?? "",
    estimate: task?.estimateMinutes ?? null as number | null,
    teamId: task?.teamId ?? draft?.teamId ?? null,
    labelIds: task?.labels.map((l) => l.id) ?? [] as number[],
    reminders: (task?.reminders.map(({ anchor, offsetMinutes, at, repeat, until, urgency }) => ({ anchor, offsetMinutes, at, repeat, until, urgency })) ?? []) as ReminderInput[],
    done: task?.status === "fait",
    assigneeIds: task?.assignees.map((a) => a.assigneeId) ?? [] as number[],
    checklist: initialChecklist.map(({ id, text, done }) => ({ id, text, done })) as ChecklistItemInput[],
  }));
  // Sections ouvertes : en modification (ou depuis un créneau de l'agenda), celles déjà renseignées le sont d'office.
  const [open, setOpen] = useState<Set<Key>>(() => new Set(([
    ["date", !!(f.date || f.startTime || f.estimate)],
    ["echeance", !!f.deadlineDate],
    ["etiquettes", f.labelIds.length > 0],
    ["rappels", f.reminders.length > 0],
    ["attribution", f.assigneeIds.length > 0],
    ["liste", f.checklist.length > 0],
    ["repeter", !!task?.seriesId],
  ] as [Key, boolean][]).filter(([, on]) => on).map(([k]) => k)));
  const [justOpened, setJustOpened] = useState<Key | null>(null);
  // Après le retrait d'une section, le focus revient sur son bouton « + … » (objet neuf : retirer deux fois la même relance l'effet).
  const [refocus, setRefocus] = useState<{ key: Key } | null>(null);
  const chips = useRef(new Map<Key, HTMLButtonElement>());
  useEffect(() => {
    if (refocus) chips.current.get(refocus.key)?.focus();
  }, [refocus]);
  // Répétition (ADR-009) : règle choisie ici ; pour une occurrence, celle de sa série (lue au serveur) tant qu'on n'y touche pas.
  const series = useQuery({ queryKey: ["serie", task?.seriesId], queryFn: () => api.series(task!.seriesId!), enabled: !!task?.seriesId });
  const [ruleEdit, setRule] = useState<RecurrenceInput | null>(null);
  const rule = ruleEdit ?? series.data?.recurrence ?? null;
  const ruleChanged = !!task && ruleEdit !== null && JSON.stringify(ruleEdit) !== JSON.stringify(series.data?.recurrence);
  // Occurrence d'une série que je peux gérer : « cette occurrence seulement / et les suivantes », demandé dans la page.
  const seriesEdit = !!series.data?.canEdit && !series.data.ended;
  const seriesDelete = !!series.data?.canDelete && !series.data.ended;
  const [scope, setScope] = useState<"enregistrer" | "supprimer" | null>(null);
  const [stopAsk, setStopAsk] = useState(false);
  const [who, setWho] = useState(""); // recherche parmi les membres de l'équipe
  const [showPlan, setShowPlan] = useState(false); // planning déplié (écran étroit ; toujours visible sur grand écran)
  // Étiquettes du calendrier de la tâche : celles de l'équipe, ou les miennes (le serveur refuse tout mélange).
  const labels = useQuery({ queryKey: ["labels", f.teamId ?? "moi"], queryFn: () => api.labels(f.teamId ?? undefined) });
  // Étiquettes modifiables : tâche d'équipe avec « Modifier », ou tâche personnelle dont je suis le propriétaire (décidé par le serveur).
  const canLabel = !task || task.canLabel;
  const manageLabels = f.teamId ? `/equipes/${f.teamId}?onglet=etiquettes` : "/etiquettes";
  // Membres de l'équipe choisie : à qui attribuer la tâche (le serveur revérifie l'appartenance).
  const members = useQuery({ queryKey: ["team", f.teamId], queryFn: () => api.team(f.teamId!), enabled: !!f.teamId });
  // Saisie modifiée et non enregistrée : on demande avant de fermer, de changer de page ou de quitter l'onglet.
  const [start] = useState(() => JSON.stringify(f));
  const dirty = JSON.stringify(f) !== start || (task ? ruleChanged : ruleEdit !== null);
  const [leave, setLeave] = useState<(() => void) | null>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const done = () => {
    qc.invalidateQueries({ queryKey: ["tasks"] });
    qc.invalidateQueries({ queryKey: ["reminders-due"] });
    onClose();
  };
  // Plusieurs créneaux : envoyés triés dans `slots` (startTime / endTime = début du premier, fin du dernier). Une tâche
  // qui en avait plusieurs et revient à un seul envoie aussi `slots` (sinon le serveur décalerait les anciens créneaux).
  const rows: SlotRow[] = [{ startTime: f.startTime, endTime: f.endTime }, ...f.extra];
  const multi = f.extra.length > 0;
  const slotsProblemText = f.date ? slotRowsProblem(f.date, rows) : null;
  const sorted = multi && f.date && !slotsProblemText ? sortSlots(rows.map((r) => ({ startTime: r.startTime, endTime: r.endTime || null }))) : null;
  const sendSlots = !!sorted || (task?.slots?.length ?? 0) > 1;
  const timing = {
    date: f.date || null,
    startTime: sorted ? sorted[0]!.startTime : f.date && f.startTime ? f.startTime : null,
    endTime: sorted ? sorted.at(-1)!.endTime : f.date && f.endTime ? f.endTime : null,
    deadlineDate: f.deadlineDate || null, deadlineTime: f.deadlineDate && f.deadlineTime ? f.deadlineTime : null,
    ...(sendSlots ? { slots: sorted ?? (f.date && f.startTime ? [{ startTime: f.startTime, endTime: f.endTime || null }] : []) } : {}),
  };
  const problem = slotsProblemText ?? timingProblem(timing)
    ?? (f.reminders.some((r) => r.anchor === "debut") && !f.date ? "Rappel avant le début : ajoutez d'abord une date" : null)
    ?? (f.reminders.some((r) => r.anchor === "echeance") && !f.deadlineDate ? "Rappel avant l'échéance : ajoutez d'abord une échéance" : null)
    ?? (f.reminders.some((r) => r.anchor === "date" && !r.at) ? "Rappel à une date précise : indiquez la date et l'heure" : null)
    ?? (f.reminders.some((r) => r.repeat && !r.until) ? "Rappel répété : indiquez jusqu'à quand" : null)
    ?? (f.reminders.some((r) => r.repeat && r.until && (r.at ?? "") > `${r.until}T23:59`) ? "Rappel répété : la fin doit suivre le premier rappel" : null)
    ?? (f.checklist.some((c) => !c.text.trim()) ? "Liste : un élément est vide (écrivez-le ou supprimez-le)" : null)
    ?? (open.has("repeter") && !f.date ? "Une tâche récurrente demande une date" : null)
    ?? (open.has("repeter") ? ruleProblem(rule) : null);

  const save = useMutation({
    mutationFn: () => {
      const content = { title: f.title, description: f.description, important: f.important, ...(canLabel ? { labelIds: f.labelIds } : {}) };
      const when = { ...timing, estimateMinutes: f.estimate };
      const checklist = checklistPayload(f.checklist, initialChecklist);
      if (!task) return api.createTask({ ...content, ...when, teamId: f.teamId, assigneeIds: f.teamId ? f.assigneeIds : [], reminders: f.reminders, checklist, ...(open.has("repeter") && rule ? { recurrence: rule } : {}) });
      const p: Record<string, unknown> = { reminders: f.reminders };
      const status = f.done ? "fait" : task.status === "fait" ? "a_faire" : task.status;
      if (task.canEdit) Object.assign(p, content, { status });
      else if (assignedToMe && status !== task.status) p.status = status; // la personne attribuée fait avancer sa tâche
      // Liste complète envoyée seulement si elle a changé ; même alors, une coche non touchée ici part sans `done` : le
      // serveur garde celle en base (posée entre-temps par une autre personne, par exemple).
      if (task.canEdit && JSON.stringify(checklist) !== JSON.stringify(checklistPayload(initialChecklist, initialChecklist))) p.checklist = checklist;
      const before = task.assignees.map((a) => a.assigneeId);
      if (task.canEdit && f.teamId && (f.assigneeIds.length !== before.length || f.assigneeIds.some((id) => !before.includes(id)))) p.assigneeIds = f.assigneeIds;
      if (task.canReschedule) Object.assign(p, when);
      if (task.ownerId === meId && f.teamId !== task.teamId) p.teamId = f.teamId;
      return api.patchTask(task.id, p);
    },
    onSuccess: done,
  });
  const del = useMutation({ mutationFn: () => api.deleteTask(task!.id), onSuccess: done });
  // Série : « cette occurrence et les suivantes » (modèle complet + règle), supprimer les suivantes, arrêter.
  const following = useMutation({
    mutationFn: () => api.editSeries(task!.seriesId!, { from: task!.id, task: {
      title: f.title, description: f.description, important: f.important, ...timing, estimateMinutes: f.estimate, teamId: task!.teamId,
      labelIds: f.labelIds, assigneeIds: f.teamId ? f.assigneeIds : [], reminders: f.reminders, checklist: f.checklist.map((c) => ({ text: c.text })), recurrence: rule!,
    } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["serie"] }); done(); },
  });
  const delFollowing = useMutation({ mutationFn: () => api.deleteSeriesFrom(task!.seriesId!, task!.id), onSuccess: done });
  const stop = useMutation({ mutationFn: () => api.stopSeries(task!.seriesId!), onSuccess: () => { qc.invalidateQueries({ queryKey: ["serie"] }); done(); } });
  // Droit de cocher sans droit de modifier : chaque coche part tout de suite (PATCH …/checklist/:itemId), hors du bouton Enregistrer.
  const [checks, setChecks] = useState<ChecklistItem[]>(initialChecklist);
  const toggle = useMutation({
    mutationFn: ({ itemId, done }: { itemId: number; done: boolean }) => api.checkItem(task!.id, itemId, done),
    onMutate: ({ itemId, done }) => setChecks((l) => l.map((c) => (c.id === itemId ? { ...c, done } : c))),
    onError: (_e, { itemId, done }) => setChecks((l) => l.map((c) => (c.id === itemId ? { ...c, done: !done } : c))),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["tasks"] }),
  });
  const guard = dirty && ![save, del, following, delFollowing, stop].some((m) => m.isPending || m.isSuccess);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => guard && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (!guard) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [guard]);
  const requestClose = () => (guard ? setLeave(() => onClose) : onClose());
  const asking = leave !== null || blocker.state === "blocked";
  const stay = () => {
    setLeave(null);
    if (blocker.state === "blocked") blocker.reset();
  };
  const quit = () => {
    if (blocker.state === "blocked") blocker.proceed();
    else leave?.();
    setLeave(null);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!f.title.trim() || problem) return;
    if (task?.seriesId && seriesEdit) setScope("enregistrer");
    else save.mutate();
  };
  const readOnly = !!task && !task.canEdit;
  const assignedToMe = !!task && task.assignees.some((a) => a.assigneeId === meId);
  const canAssign = !!f.teamId && (!task || task.canEdit);
  const lockedTime = !!task && !task.canReschedule;
  const editLabels = canLabel && !readOnly;
  const editList = !readOnly;
  const manageLabelsOk = !f.teamId || teams.some((t) => t.id === f.teamId && hasPerm(t.perms, "etiquettes"));
  const addable = teams.filter((t) => hasPerm(t.perms, "ajouter"));
  const mine = !task || task.ownerId === meId;
  const toggleLabel = (id: number) => set({ labelIds: f.labelIds.includes(id) ? f.labelIds.filter((x) => x !== id) : [...f.labelIds, id] });
  const editReminder = (i: number, p: Partial<ReminderInput>) => set({ reminders: f.reminders.map((r, j) => (j === i ? { ...r, ...p } : r)) });
  const newReminder = (): ReminderInput => (f.date || f.deadlineDate
    ? { anchor: f.deadlineDate ? "echeance" : "debut", offsetMinutes: f.deadlineDate ? 10080 : 60, urgency: "normal" }
    : { anchor: "date", at: defaultAt(null), urgency: "normal" });

  // Qui peut ajouter / retirer chaque paramètre (le serveur revérifie tout).
  const can: Record<Key, boolean> = { date: !lockedTime, echeance: !lockedTime, etiquettes: editLabels, rappels: true, attribution: canAssign, liste: editList, repeter: !task };
  const shown = (k: Key) => open.has(k) && (k !== "attribution" || canAssign);
  const add = (k: Key) => {
    setOpen((s) => new Set(s).add(k));
    setJustOpened(k);
    if (k === "rappels" && f.reminders.length === 0) set({ reminders: [newReminder()] });
    if (k === "repeter") {
      // Une répétition exige une date : celle du créneau choisi, sinon aujourd'hui (modifiable).
      const date = f.date || draft?.date || new Date().toISOString().slice(0, 10);
      if (!f.date) {
        set({ date });
        setOpen((s) => new Set(s).add("date"));
      }
      setRule((r) => r ?? defaultRecurrence(date));
    }
  };
  // Retirer une section vide ses valeurs : date (avec heures et durée), échéance (avec heure)… timingProblem reste satisfait.
  const remove = (k: Key) => {
    const clear: Record<Key, Partial<typeof f>> = {
      date: { date: "", startTime: "", endTime: "", extra: [], estimate: null },
      echeance: { deadlineDate: "", deadlineTime: "" },
      etiquettes: { labelIds: [] },
      rappels: { reminders: [] },
      attribution: { assigneeIds: [] },
      liste: { checklist: [] },
      repeter: {},
    };
    if (k === "repeter") setRule(null);
    set(clear[k]);
    setOpen((s) => { const n = new Set(s); n.delete(k); return n; });
    setJustOpened(null);
    setRefocus({ key: k });
  };
  // Clic dans le planning : jour, début et fin remplis (durée conservée) ; la section Date s'ouvre si elle était masquée.
  const place = (sl: Slot) => {
    // Plusieurs créneaux : tous déplacés ensemble par le planning (sans heure : tous retirés).
    if (sl.slots) {
      const [first, ...rest] = sl.slots;
      set({ date: sl.date, startTime: first?.startTime ?? "", endTime: first?.endTime ?? "", extra: rest.map((x) => ({ startTime: x.startTime, endTime: x.endTime ?? "" })) });
    } else set({ date: sl.date, startTime: sl.startTime ?? "", endTime: sl.endTime ?? "" });
    setOpen((o) => (o.has("date") ? o : new Set(o).add("date")));
  };
  const removable = (k: Key) => (can[k] ? () => remove(k) : undefined);
  const chipList = CHIPS.filter((c) => can[c.key] && !open.has(c.key));
  // Une tâche sans date avec une liste est une liste de tâches à part entière.
  const isList = shown("liste") && !f.date;

  const dateSection = shown("date") && (
    <Section title="Date" onRemove={removable("date")} focusOnMount={justOpened === "date"}
      info={<><p>Sans heure, la tâche occupe la journée. Sans fin, elle dure le temps estimé (30 min par défaut).</p><p>« Ajouter un créneau » : plusieurs plages le même jour ({MAX_SLOTS} au plus, sans chevauchement). Sur plusieurs jours, utilisez « Répéter ».</p><p>Sans date, elle reste « à planifier » : retirez cette section.</p></>}>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Field label="Jour" type="date" value={f.date} disabled={lockedTime} onChange={(e) => set({ date: e.target.value })} />
        <Field label="Début" type="time" step={300} value={f.startTime} disabled={lockedTime || !f.date} onChange={(e) => set({ startTime: e.target.value })} />
        <Field label="Fin" hint={multi ? undefined : "(facultatif)"} type="time" step={300} value={f.endTime} disabled={lockedTime || !f.date || !f.startTime} onChange={(e) => set({ endTime: e.target.value })} />
        <div>
          <label className="label" htmlFor="est">Durée estimée</label>
          <select id="est" className="input" value={f.estimate ?? ""} disabled={lockedTime} onChange={(e) => set({ estimate: e.target.value ? Number(e.target.value) : null })}>
            <option value="">Non précisée</option>
            {ESTIMATES.map((m) => <option key={m} value={m}>{formatDuration(m)}</option>)}
          </select>
        </div>
      </div>
      {f.startTime && !f.endTime && !multi && <p className="text-sm text-ink-3">Fin calculée : début + {f.estimate ? formatDuration(f.estimate) : "30 min"}.</p>}
      {/* Autres créneaux du même jour (ADR-011) : une ligne début / fin chacun, retirable. */}
      {f.extra.map((r, i) => (
        <div key={i} role="group" aria-label={`Créneau ${i + 2}`} className="grid grid-cols-[1fr_1fr_auto] items-end gap-3 sm:w-1/2">
          <Field label={`Début du créneau ${i + 2}`} type="time" step={300} value={r.startTime} disabled={lockedTime} autoFocus={slotAdded && i === f.extra.length - 1}
            onChange={(e) => set({ extra: f.extra.map((x, j) => (j === i ? { ...x, startTime: e.target.value } : x)) })} />
          <Field label={`Fin du créneau ${i + 2}`} type="time" step={300} value={r.endTime} disabled={lockedTime}
            onChange={(e) => set({ extra: f.extra.map((x, j) => (j === i ? { ...x, endTime: e.target.value } : x)) })} />
          {!lockedTime && (
            <button type="button" className="btn-icon mb-1 hover:text-danger" aria-label={`Retirer le créneau ${i + 2}`} title="Retirer ce créneau"
              onClick={() => set({ extra: f.extra.filter((_, j) => j !== i) })}><Trash2 aria-hidden /></button>
          )}
        </div>
      ))}
      {!lockedTime && f.date && f.startTime && rows.length < MAX_SLOTS && (
        <button type="button" className="btn-ghost h-8 px-2 text-sm" onClick={() => { setSlotAdded(true); set({ extra: [...f.extra, nextRow(rows.at(-1)!)] }); }}>
          <Plus aria-hidden />Ajouter un créneau
        </button>
      )}
    </Section>
  );

  const deadlineSection = shown("echeance") && (
    <Section title="Échéance" onRemove={removable("echeance")} focusOnMount={justOpened === "echeance"}
      info={<p>Date limite, distincte du jour prévu : la tâche peut être prévue avant et rester due à cette date.</p>}>
      <div className="grid grid-cols-2 gap-3 sm:w-1/2">
        <Field label="Jour limite" type="date" value={f.deadlineDate} disabled={lockedTime} onChange={(e) => set({ deadlineDate: e.target.value })} />
        <Field label="Heure" hint="(facultatif)" type="time" step={300} value={f.deadlineTime} disabled={lockedTime || !f.deadlineDate} onChange={(e) => set({ deadlineTime: e.target.value })} />
      </div>
    </Section>
  );

  const labelSection = shown("etiquettes") && (
    <Section title="Étiquettes" hint={f.teamId ? "celles de l'équipe" : canLabel ? "les vôtres" : `celles de ${task?.ownerName ?? "son propriétaire"} (lecture seule)`}
      onRemove={removable("etiquettes")} focusOnMount={justOpened === "etiquettes"}>
      {!editLabels ? (
        <div className="flex flex-wrap gap-2" title="Seul le propriétaire d'un calendrier personnel choisit ses étiquettes">
          {(task?.labels ?? []).map((l) => <LabelBadge key={l.id} label={l} size="md" />)}
          {!task?.labels.length && <p className="text-sm text-ink-3">Aucune étiquette.</p>}
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {labels.data?.map((l) => {
            const on = f.labelIds.includes(l.id);
            return (
              <button key={l.id} type="button" aria-pressed={on} onClick={() => toggleLabel(l.id)}
                className={`rounded-lg p-0.5 transition-[box-shadow,opacity] duration-200 ${on ? "shadow-[0_0_0_2px_var(--color-ink)]" : "opacity-60 hover:opacity-100"}`}>
                <LabelBadge label={l} size="md" />
              </button>
            );
          })}
          {labels.isSuccess && labels.data.length === 0 && <p className="text-sm text-ink-3">Aucune étiquette.</p>}
          {manageLabelsOk ? <Link to={manageLabels} className="btn-ghost h-8 px-2 text-sm"
            onClick={(e) => { e.preventDefault(); if (guard) setLeave(() => () => { onClose(); navigate(manageLabels); }); else { onClose(); navigate(manageLabels); } }}><Plus aria-hidden />Gérer</Link>
            : <p className="text-sm text-ink-3">Créer ou modifier les étiquettes : droit « Gérer les étiquettes » (à demander à un responsable).</p>}
        </div>
      )}
    </Section>
  );

  const reminderSection = shown("rappels") && (
    <Section title="Rappels" hint="visibles de vous seul" onRemove={removable("rappels")} focusOnMount={justOpened === "rappels"}
      info={<>
        <p>Plusieurs dates précises (ce jour-là et ce jour-là) : un rappel par date, 10 au plus. Un rappel répété revient à chaque « Vu » jusqu'à sa date de fin.</p>
        <p>Sans heure, le rappel se cale sur 9 h le jour concerné. Il apparaît dans la cloche en haut du menu.</p>
      </>}>
      {f.reminders.map((r, i) => (
        <div key={i} className="space-y-2 rounded-lg border hairline bg-field/60 p-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <Bell aria-hidden className="size-4 text-ink-3" strokeWidth={1.5} />
            <select aria-label="Quand" className="input h-9 w-auto" value={r.anchor}
              onChange={(e) => {
                const anchor = e.target.value as ReminderInput["anchor"];
                editReminder(i, { anchor, ...(anchor === "date" ? { at: r.at ?? defaultAt(f.date || null) } : {}), ...(anchor === "debut" || anchor === "echeance" ? { repeat: null, until: null } : {}) });
              }}>
              <option value="maintenant">Maintenant</option>
              <option value="date">À une date précise</option>
              {/* Sans date (ou sans échéance), l'ancrage correspondant n'a pas de sens : proposé seulement s'il est déjà choisi. */}
              <option value="debut" disabled={!f.date && r.anchor !== "debut"}>Avant le début</option>
              <option value="echeance" disabled={!f.deadlineDate && r.anchor !== "echeance"}>Avant l'échéance</option>
            </select>
            {(r.anchor === "debut" || r.anchor === "echeance") && (
              <select aria-label="Délai" className="input h-9 w-auto" value={r.offsetMinutes ?? 0} onChange={(e) => editReminder(i, { offsetMinutes: Number(e.target.value) })}>
                {REMINDER_PRESETS.map((p) => <option key={p.minutes} value={p.minutes}>{p.label}</option>)}
                {!REMINDER_PRESETS.some((p) => p.minutes === r.offsetMinutes) && <option value={r.offsetMinutes}>{formatDuration(r.offsetMinutes ?? 0)} avant</option>}
              </select>
            )}
            {r.anchor === "date" && (
              <input type="datetime-local" aria-label="Date et heure du rappel" className="input h-9 w-auto min-w-0" step={300} value={r.at ?? ""} onChange={(e) => editReminder(i, { at: e.target.value.slice(0, 16) || null })} />
            )}
            <select aria-label="Urgence" className={`input h-9 w-auto ${URGENCY[r.urgency].text}`} value={r.urgency} onChange={(e) => editReminder(i, { urgency: e.target.value as ReminderInput["urgency"] })}>
              <option value="info">Pour info</option>
              <option value="normal">Normal</option>
              <option value="urgent">Urgent</option>
            </select>
            <button type="button" className="btn-icon ml-auto hover:text-danger" aria-label="Retirer ce rappel" onClick={() => set({ reminders: f.reminders.filter((_, j) => j !== i) })}><Trash2 aria-hidden /></button>
          </div>
          {(r.anchor === "date" || r.anchor === "maintenant") && (
            <div className="flex flex-wrap items-center gap-2 pl-6 text-sm text-ink-2">
              <select aria-label="Répétition" className="input h-8 w-auto py-0 text-sm" value={r.repeat ?? ""}
                onChange={(e) => editReminder(i, { repeat: (e.target.value || null) as ReminderInput["repeat"], until: e.target.value ? (r.until || f.deadlineDate || null) : null })}>
                <option value="">Une seule fois</option>
                {REPEATS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
              </select>
              {r.repeat && (
                <label className="flex items-center gap-1.5">jusqu'au
                  <input type="date" className="input h-8 w-auto py-0 text-sm" value={r.until ?? ""} onChange={(e) => editReminder(i, { until: e.target.value || null })} />
                </label>
              )}
            </div>
          )}
        </div>
      ))}
      {f.reminders.length < 10 && (
        <div className="flex flex-wrap gap-1">
          <button type="button" className="btn-ghost h-8 px-2 text-sm" onClick={() => set({ reminders: [...f.reminders, newReminder()] })}>
            <Plus aria-hidden />Ajouter un rappel
          </button>
          <button type="button" className="btn-ghost h-8 px-2 text-sm" onClick={() => set({ reminders: [...f.reminders, { anchor: "maintenant", urgency: "normal" }] })}>
            <Bell aria-hidden />Me le rappeler maintenant
          </button>
        </div>
      )}
    </Section>
  );

  const assignSection = shown("attribution") && (
    <Section title="Attribuer à" onRemove={removable("attribution")} focusOnMount={justOpened === "attribution"}
      info={<><p>{MAX_ASSIGNEES} personnes au plus, parmi les membres de l'équipe.</p><p>Chacune accepte, met en attente ou propose une autre date ; le jour indiqué lui est proposé.</p></>}>
      <input type="search" className="input h-9" placeholder="Rechercher un membre" aria-label="Rechercher un membre de l'équipe" value={who} disabled={!members.data} onChange={(e) => setWho(e.target.value)} />
      <ul className="max-h-44 space-y-0.5 overflow-y-auto rounded-md border hairline p-1.5" aria-label="Membres de l'équipe">
        {/* « Tout le monde » : tous les membres attribuables (droit « voir »), quelle que soit la recherche. */}
        {members.data && (
          <li>
            <EveryoneCheckbox eligible={members.data.list.filter((m) => hasPerm(m.perms, "voir")).map((m) => m.userId)} selected={f.assigneeIds}
              onChange={(assigneeIds) => set({ assigneeIds })} />
          </li>
        )}
        {members.data?.list.filter((m) => hasPerm(m.perms, "voir") && (f.assigneeIds.includes(m.userId) || fold(m.displayName).includes(fold(who)))).map((m) => {
          const on = f.assigneeIds.includes(m.userId);
          const full = !on && f.assigneeIds.length >= MAX_ASSIGNEES;
          return (
            <li key={m.userId}>
              <label className={`flex items-center gap-2 rounded px-1.5 py-1 text-sm ${full ? "text-ink-3" : "hover:bg-surface-2/60"}`} title={full ? `${MAX_ASSIGNEES} personnes au plus` : undefined}>
                <input type="checkbox" className="size-4" checked={on} disabled={full}
                  onChange={() => set({ assigneeIds: on ? f.assigneeIds.filter((x) => x !== m.userId) : [...f.assigneeIds, m.userId] })} />
                {m.userId === meId ? `Moi (${m.displayName})` : m.displayName}
              </label>
            </li>
          );
        })}
      </ul>
      <p className="text-sm text-ink-3">
        {f.assigneeIds.length === 0 ? "Personne en particulier." : `${f.assigneeIds.length} personne${f.assigneeIds.length > 1 ? "s" : ""} choisie${f.assigneeIds.length > 1 ? "s" : ""}.`}
      </p>
    </Section>
  );

  // Liste : modifiable avec « Modifier » ; sinon lecture seule, cochable si le serveur l'autorise (canCheck).
  const listShown = editList ? shown("liste") : checks.length > 0;
  const listSection = listShown && (
    <Section title="Liste" extra={<ChecklistCounter items={editList ? f.checklist : checks} />} onRemove={removable("liste")} focusOnMount={justOpened === "liste"}
      info={<>
        <p>Entrée ajoute un élément ; Alt + ↑ / ↓ le déplace. {MAX_CHECKLIST} éléments au plus.</p>
        <p>Sans date, la tâche devient une liste de tâches à part entière.</p>
        {!editList && <p>{task?.canCheck ? "Chaque coche est enregistrée aussitôt." : "Lecture seule."}</p>}
      </>}>
      {editList ? (
        <ChecklistEditor value={f.checklist} onChange={(checklist) => set({ checklist })} />
      ) : (
        <ChecklistEditor value={checks} readOnly
          onToggle={task?.canCheck ? (i, d) => { const it = checks[i]; if (it) toggle.mutate({ itemId: it.id, done: d }); } : undefined} />
      )}
      <ErrorText error={toggle.error} />
    </Section>
  );

  const repeatSection = shown("repeter") && (
    <Section title="Répéter" onRemove={removable("repeter")} focusOnMount={justOpened === "repeter"}
      hint={task && !seriesEdit ? (series.data?.ended ? "série arrêtée" : "lecture seule") : undefined}
      info={<>
        <p>Chaque occurrence est une vraie tâche : statut, liste, attributions et archivage propres. Elles sont créées jusqu'à 90 jours à l'avance.</p>
        <p>En modifiant une occurrence, vous choisissez « cette occurrence seulement » ou « cette occurrence et les suivantes ».</p>
      </>}>
      {task && series.isPending && <p className="text-sm text-ink-3">Chargement de la série…</p>}
      <ErrorText error={series.error} />
      {rule && <RecurrenceEditor value={rule} onChange={setRule} date={f.date} teamId={f.teamId} disabled={!!task && !seriesEdit} />}
      {task && seriesDelete && (stopAsk ? (
        <div role="group" aria-label="Arrêter la série ?" className="flex flex-wrap items-center gap-2 rounded-lg bg-danger-soft p-2.5 text-sm">
          <span>Plus aucune occurrence après aujourd'hui ; celles à venir non commencées sont retirées.</span>
          <button type="button" className="btn-danger h-8" disabled={stop.isPending} onClick={() => stop.mutate()}><CircleStop aria-hidden />Arrêter</button>
          <button type="button" className="btn-ghost h-8" onClick={() => setStopAsk(false)}><X aria-hidden />Annuler</button>
        </div>
      ) : (
        <button type="button" className="btn-ghost h-8 px-2 text-sm text-danger" onClick={() => setStopAsk(true)}><CircleStop aria-hidden />Arrêter la série</button>
      ))}
    </Section>
  );

  const groups = [
    (dateSection || deadlineSection) && <div className="space-y-4">{dateSection}{deadlineSection}</div>,
    repeatSection,
    labelSection,
    reminderSection,
    assignSection,
    listSection,
  ].filter(Boolean);

  return (
    <dialog ref={ref} onCancel={(e) => { e.preventDefault(); requestClose(); }}
      // Chrome ignore parfois preventDefault sur Échap (sans interaction récente) : on rouvre et on demande.
      onClose={() => { if (guard) { ref.current?.showModal(); setLeave(() => onClose); } else onClose(); }} className="m-auto max-h-[calc(100dvh-1rem)] w-[min(640px,calc(100vw-1rem))] rounded-xl lg:w-[min(1120px,calc(100vw-2rem))] border hairline bg-surface p-0 text-ink shadow-xl backdrop:bg-ink/25 sm:max-h-[92dvh]">
      <form onSubmit={submit} className="space-y-5 p-4 sm:p-6" noValidate>
        <div className="flex items-start justify-between gap-4">
          <h2>{task ? (readOnly ? "Tâche" : "Modifier la tâche") : isList ? "Nouvelle liste" : "Nouvelle tâche"}</h2>
          <button type="button" className="btn-icon" onClick={requestClose} aria-label="Fermer" title="Fermer"><X aria-hidden /></button>
        </div>
        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:gap-6">
        <div className="min-w-0 space-y-5">
        {task && <p className="-mt-3 text-sm text-ink-2">Par {task.ownerName}</p>}
        {task && <Assignments task={task} meId={meId} />}
        <Field label="Titre" required maxLength={200} autoFocus value={f.title} disabled={readOnly} onChange={(e) => set({ title: e.target.value })} />
        <div className="-mt-2">
          <label className="label" htmlFor="desc">Notes <span className="font-normal text-ink-3">(facultatif)</span></label>
          <textarea id="desc" className="input h-20 py-2" maxLength={10000} value={f.description} disabled={readOnly} onChange={(e) => set({ description: e.target.value })} />
        </div>

        {mine && addable.length > 0 && !(draft?.lockTeam && !task) && (
          <div>
            <label className="label" htmlFor="cal">Calendrier</label>
            <select id="cal" className="input" value={f.teamId ?? ""} onChange={(e) => set({ teamId: e.target.value ? Number(e.target.value) : null, assigneeIds: [], labelIds: [] })}>
              <option value="">Le mien (privé)</option>
              {addable.map((t) => <option key={t.id} value={t.id}>Équipe {t.name}</option>)}
            </select>
          </div>
        )}

        {chipList.length > 0 && (
          <div role="group" aria-label="Ajouter un paramètre" className="flex flex-wrap gap-1.5">
            {chipList.map((c) => (
              <button key={c.key} type="button" ref={(el) => { if (el) chips.current.set(c.key, el); else chips.current.delete(c.key); }}
                className="btn h-8 gap-1 rounded-full border border-control px-3 text-sm text-ink-2 hover:bg-surface-2 hover:text-ink" onClick={() => add(c.key)}>
                <Plus aria-hidden /><span className="sr-only">Ajouter : </span>{c.label}
              </button>
            ))}
          </div>
        )}

        {groups.length > 0 && (
          <div className="space-y-4">
            {groups.map((g, i) => <div key={i} className={i ? "border-t hairline pt-4" : ""}>{g}</div>)}
          </div>
        )}

        <div className="flex flex-wrap gap-x-6 gap-y-2 border-t hairline pt-4">
          <label className="flex items-center gap-2">
            <input type="checkbox" className="size-4 accent-danger" checked={f.important} disabled={readOnly} onChange={(e) => set({ important: e.target.checked })} />
            <Flame aria-hidden className="size-4 text-danger" strokeWidth={1.5} />Importante
          </label>
          {task && (
            <label className="flex items-center gap-2">
              <input type="checkbox" className="size-4 accent-ok" checked={f.done} disabled={readOnly && !assignedToMe} onChange={(e) => set({ done: e.target.checked })} />
              <Check aria-hidden className="size-4 text-ok" strokeWidth={1.5} />Faite
            </label>
          )}
          {f.deadlineDate && <span className="flex items-center gap-1.5 text-sm text-ink-2"><Flag aria-hidden className="size-4" strokeWidth={1.5} />Échéance le {new Date(`${f.deadlineDate}T12:00:00Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "long", timeZone: "UTC" })}</span>}
        </div>
        {problem && <ErrorText error={new Error(problem)} />}
        <ErrorText error={save.error ?? del.error ?? following.error ?? delFollowing.error ?? stop.error} />
        </div>
        {/* Planning : à droite sur grand écran (reste visible en faisant défiler le formulaire), replié dessous sinon. */}
        <aside aria-label="Planning" className="mt-5 min-w-0 border-t hairline pt-4 lg:sticky lg:top-0 lg:mt-0 lg:self-start lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6">
          <button type="button" className="btn-ghost mb-2 h-8 w-full justify-between px-2 text-sm lg:hidden" aria-expanded={showPlan} onClick={() => setShowPlan((v) => !v)}>
            <span className="flex items-center gap-1.5"><CalendarRange aria-hidden />{showPlan ? "Masquer le planning" : "Voir le planning"}</span>
            <ChevronDown aria-hidden className={`transition-transform duration-200 ${showPlan ? "rotate-180" : ""}`} />
          </button>
          <h3 className="mb-2 hidden text-sm font-medium text-ink-2 lg:block">Planning</h3>
          <DayPlanner value={{ title: f.title, date: f.date, startTime: f.startTime, endTime: f.endTime, estimate: f.estimate, extra: f.extra }} taskId={task?.id}
            teamId={f.teamId} meId={meId} ownerId={task?.ownerId ?? meId} people={f.teamId && f.assigneeIds.length ? f.assigneeIds : undefined}
            readOnly={lockedTime} folded={!showPlan} onPlace={place} />
        </aside>
        </div>
        {asking ? (
          <div role="alertdialog" aria-label="Quitter sans enregistrer ?" className="pop sticky bottom-0 -mx-4 -mb-4 space-y-3 border-t-2 border-accent bg-accent-soft px-4 py-4 sm:-mx-6 sm:-mb-6 sm:px-6">
            <p className="flex items-center gap-2 font-medium text-ink"><TriangleAlert aria-hidden className="size-5 text-accent" strokeWidth={1.75} />
              {blocker.state === "blocked" ? "Changer de page ?" : "Quitter sans enregistrer ?"}</p>
            <p className="text-sm text-ink-2">Vos modifications ne seront pas enregistrées.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-primary" autoFocus onClick={stay}><Check aria-hidden />Continuer la saisie</button>
              <button type="button" className="btn-ghost text-danger" onClick={quit}><X aria-hidden />Quitter sans enregistrer</button>
            </div>
          </div>
        ) : scope ? (
          <ScopePrompt action={scope} pending={save.isPending || del.isPending || following.isPending || delFollowing.isPending}
            onlyThis={scope === "enregistrer" && ruleChanged ? "La règle de répétition a changé : elle ne s'applique qu'à « cette occurrence et les suivantes »." : null}
            onThis={() => { setScope(null); if (scope === "supprimer") del.mutate(); else save.mutate(); }}
            onFollowing={(scope === "supprimer" ? seriesDelete : seriesEdit) ? () => { setScope(null); if (scope === "supprimer") delFollowing.mutate(); else following.mutate(); } : null}
            onCancel={() => setScope(null)} />
        ) : (
        <div className="sticky bottom-0 z-10 -mx-4 -mb-4 flex flex-wrap items-center gap-2 border-t hairline bg-surface px-4 py-3 sm:-mx-6 sm:-mb-6 sm:px-6 sm:py-4">
          <button className="btn-primary" disabled={save.isPending || !f.title.trim() || !!problem}><Save aria-hidden />{task ? "Enregistrer" : "Ajouter"}</button>
          <button type="button" className="btn-ghost" onClick={requestClose}><X aria-hidden />Annuler</button>
          {task?.canDelete && (
            <button type="button" className="btn-danger ml-auto" disabled={del.isPending} onClick={() => (task.seriesId && seriesDelete ? setScope("supprimer") : del.mutate())}><Trash2 aria-hidden />Supprimer</button>
          )}
        </div>
        )}
      </form>
    </dialog>
  );
}
