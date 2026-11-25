import type { MyTeam, ReminderInput, Task } from "@vaeom/shared";
import { MAX_ASSIGNEES, REMINDER_PRESETS, REPEATS, formatDuration, hasPerm, timingProblem } from "@vaeom/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, Check, Flag, Flame, Plus, Save, Trash2, TriangleAlert, X } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { Link, useBlocker, useNavigate } from "react-router";
import { api } from "../api";
import { Assignments } from "./AssignBox";
import { ErrorText, Field } from "./Form";
import { LabelBadge } from "./LabelBadge";
import { URGENCY } from "./Reminders";

/** Proposition par défaut d'un rappel à date précise : demain (ou le jour de la tâche) à 9 h. Simple suggestion, modifiable. */
const defaultAt = (date: string | null) => `${date ?? new Date(Date.now() + 864e5).toISOString().slice(0, 10)}T09:00`;

/** `lockTeam` : calendrier imposé par la page (agenda personnel ou espace d'équipe), pas de choix du calendrier à la création. */
export type Draft = { date: string | null; startTime?: string | null; endTime?: string | null; teamId?: number | null; lockTeam?: boolean };

/** Recherche sans casse ni accents (« lea » trouve « Léa »). */
const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

const ESTIMATES = [15, 30, 45, 60, 90, 120, 180, 240, 480, 960];

function Group({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-2.5">
      <legend className="mb-1 text-sm font-medium text-ink-2">{title}{hint && <span className="ml-2 font-normal text-ink-3">{hint}</span>}</legend>
      {children}
    </fieldset>
  );
}

/** Création (draft) ou modification (task) d'une tâche, dans une boîte de dialogue native (Échap = Annuler). */
export function TaskDialog({ task, draft, teams, meId, onClose }: { task?: Task; draft?: Draft; teams: MyTeam[]; meId: number; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [f, setF] = useState(() => ({
    title: task?.title ?? "",
    description: task?.description ?? "",
    important: !!task?.important,
    date: task?.date ?? draft?.date ?? "",
    startTime: task?.startTime ?? draft?.startTime ?? "",
    endTime: task?.endTime ?? draft?.endTime ?? "",
    deadlineDate: task?.deadlineDate ?? "",
    deadlineTime: task?.deadlineTime ?? "",
    estimate: task?.estimateMinutes ?? null as number | null,
    teamId: task?.teamId ?? draft?.teamId ?? null,
    labelIds: task?.labels.map((l) => l.id) ?? [] as number[],
    reminders: (task?.reminders.map(({ anchor, offsetMinutes, at, repeat, until, urgency }) => ({ anchor, offsetMinutes, at, repeat, until, urgency })) ?? []) as ReminderInput[],
    done: task?.status === "fait",
    assigneeIds: task?.assignees.map((a) => a.assigneeId) ?? [] as number[],
  }));
  const [who, setWho] = useState(""); // recherche parmi les membres de l'équipe
  // Étiquettes du calendrier de la tâche : celles de l'équipe, ou les miennes (le serveur refuse tout mélange).
  const labels = useQuery({ queryKey: ["labels", f.teamId ?? "moi"], queryFn: () => api.labels(f.teamId ?? undefined) });
  // Étiquettes modifiables : tâche d'équipe avec « Modifier », ou tâche personnelle dont je suis le propriétaire (décidé par le serveur).
  const canLabel = !task || task.canLabel;
  const manageLabels = f.teamId ? `/equipes/${f.teamId}?onglet=etiquettes` : "/etiquettes";
  // Membres de l'équipe choisie : à qui attribuer la tâche (le serveur revérifie l'appartenance).
  const members = useQuery({ queryKey: ["team", f.teamId], queryFn: () => api.team(f.teamId!), enabled: !!f.teamId });
  // Saisie modifiée et non enregistrée : on demande avant de fermer, de changer de page ou de quitter l'onglet.
  const [start] = useState(() => JSON.stringify(f));
  const dirty = JSON.stringify(f) !== start;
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
  const timing = { date: f.date || null, startTime: f.date && f.startTime ? f.startTime : null, endTime: f.date && f.endTime ? f.endTime : null, deadlineDate: f.deadlineDate || null, deadlineTime: f.deadlineDate && f.deadlineTime ? f.deadlineTime : null };
  const problem = timingProblem(timing)
    ?? (f.reminders.some((r) => r.anchor === "debut") && !f.date ? "Rappel avant le début : donnez d'abord une date" : null)
    ?? (f.reminders.some((r) => r.anchor === "echeance") && !f.deadlineDate ? "Rappel avant l'échéance : indiquez d'abord une échéance" : null)
    ?? (f.reminders.some((r) => r.anchor === "date" && !r.at) ? "Rappel à une date précise : indiquez la date et l'heure" : null)
    ?? (f.reminders.some((r) => r.repeat && !r.until) ? "Rappel répété : indiquez jusqu'à quand" : null)
    ?? (f.reminders.some((r) => r.repeat && r.until && (r.at ?? "") > `${r.until}T23:59`) ? "Rappel répété : la fin doit suivre le premier rappel" : null);

  const save = useMutation({
    mutationFn: () => {
      const content = { title: f.title, description: f.description, important: f.important, ...(canLabel ? { labelIds: f.labelIds } : {}) };
      const when = { ...timing, estimateMinutes: f.estimate };
      if (!task) return api.createTask({ ...content, ...when, teamId: f.teamId, assigneeIds: f.teamId ? f.assigneeIds : [], reminders: f.reminders });
      const p: Record<string, unknown> = { reminders: f.reminders };
      const status = f.done ? "fait" : task.status === "fait" ? "a_faire" : task.status;
      if (task.canEdit) Object.assign(p, content, { status });
      else if (assignedToMe && status !== task.status) p.status = status; // la personne attribuée fait avancer sa tâche
      const before = task.assignees.map((a) => a.assigneeId);
      if (task.canEdit && f.teamId && (f.assigneeIds.length !== before.length || f.assigneeIds.some((id) => !before.includes(id)))) p.assigneeIds = f.assigneeIds;
      if (task.canReschedule) Object.assign(p, when);
      if (task.ownerId === meId && f.teamId !== task.teamId) p.teamId = f.teamId;
      return api.patchTask(task.id, p);
    },
    onSuccess: done,
  });
  const del = useMutation({ mutationFn: () => api.deleteTask(task!.id), onSuccess: done });
  const guard = dirty && !save.isPending && !save.isSuccess && !del.isPending && !del.isSuccess;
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
    if (f.title.trim() && !problem) save.mutate();
  };
  const readOnly = !!task && !task.canEdit;
  const assignedToMe = !!task && task.assignees.some((a) => a.assigneeId === meId);
  const canAssign = !!f.teamId && (!task || task.canEdit);
  const lockedTime = !!task && !task.canReschedule;
  const addable = teams.filter((t) => hasPerm(t.perms, "ajouter"));
  const mine = !task || task.ownerId === meId;
  const toggleLabel = (id: number) => set({ labelIds: f.labelIds.includes(id) ? f.labelIds.filter((x) => x !== id) : [...f.labelIds, id] });
  const editReminder = (i: number, p: Partial<ReminderInput>) => set({ reminders: f.reminders.map((r, j) => (j === i ? { ...r, ...p } : r)) });

  return (
    <dialog ref={ref} onCancel={(e) => { e.preventDefault(); requestClose(); }}
      // Chrome ignore parfois preventDefault sur Échap (sans interaction récente) : on rouvre et on demande.
      onClose={() => { if (guard) { ref.current?.showModal(); setLeave(() => onClose); } else onClose(); }} className="m-auto max-h-[92vh] w-[min(640px,calc(100vw-2rem))] rounded-xl border hairline bg-surface p-0 text-ink shadow-xl backdrop:bg-ink/25">
      <form onSubmit={submit} className="space-y-5 p-6" noValidate>
        <div className="flex items-start justify-between gap-4">
          <h2>{task ? (readOnly ? "Tâche" : "Modifier la tâche") : "Nouvelle tâche"}</h2>
          <button type="button" className="btn-icon" onClick={requestClose} aria-label="Fermer" title="Fermer"><X aria-hidden /></button>
        </div>
        {task && <p className="-mt-3 text-sm text-ink-2">Par {task.ownerName}</p>}
        {task && <Assignments task={task} meId={meId} />}
        <Field label="Titre" required maxLength={200} autoFocus value={f.title} disabled={readOnly} onChange={(e) => set({ title: e.target.value })} />

        <Group title="Quand" hint="sans date : à planifier · sans heure : la journée">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field label="Jour" type="date" value={f.date} disabled={lockedTime} onChange={(e) => set({ date: e.target.value })} />
            <Field label="Début" type="time" step={300} value={f.startTime} disabled={lockedTime || !f.date} onChange={(e) => set({ startTime: e.target.value })} />
            <Field label="Fin" hint="(facultatif)" type="time" step={300} value={f.endTime} disabled={lockedTime || !f.date || !f.startTime} onChange={(e) => set({ endTime: e.target.value })} />
            <div>
              <label className="label" htmlFor="est">Durée estimée</label>
              <select id="est" className="input" value={f.estimate ?? ""} disabled={lockedTime} onChange={(e) => set({ estimate: e.target.value ? Number(e.target.value) : null })}>
                <option value="">Non précisée</option>
                {ESTIMATES.map((m) => <option key={m} value={m}>{formatDuration(m)}</option>)}
              </select>
            </div>
          </div>
          {f.startTime && !f.endTime && <p className="text-sm text-ink-3">Fin calculée : début + {f.estimate ? formatDuration(f.estimate) : "30 min"}.</p>}
        </Group>

        <Group title="Échéance" hint="date limite, distincte du jour prévu">
          <div className="grid grid-cols-2 gap-3 sm:w-1/2">
            <Field label="Jour limite" type="date" value={f.deadlineDate} disabled={lockedTime} onChange={(e) => set({ deadlineDate: e.target.value })} />
            <Field label="Heure" hint="(facultatif)" type="time" step={300} value={f.deadlineTime} disabled={lockedTime || !f.deadlineDate} onChange={(e) => set({ deadlineTime: e.target.value })} />
          </div>
        </Group>

        <Group title="Étiquettes" hint={f.teamId ? "celles de l'équipe" : canLabel ? "les vôtres" : `celles de ${task?.ownerName ?? "son propriétaire"} (lecture seule)`}>
          {!canLabel ? (
            <div className="flex flex-wrap gap-2" title="Seul le propriétaire d'un calendrier personnel choisit ses étiquettes">
              {task!.labels.map((l) => <LabelBadge key={l.id} label={l} size="md" />)}
              {task!.labels.length === 0 && <p className="text-sm text-ink-3">Aucune étiquette.</p>}
            </div>
          ) : (
          <div className="flex flex-wrap gap-2">
            {labels.data?.map((l) => {
              const on = f.labelIds.includes(l.id);
              return (
                <button key={l.id} type="button" disabled={readOnly} aria-pressed={on} onClick={() => toggleLabel(l.id)}
                  className={`rounded-lg p-0.5 transition-[box-shadow,opacity] duration-200 ${on ? "shadow-[0_0_0_2px_var(--color-ink)]" : "opacity-60 hover:opacity-100"}`}>
                  <LabelBadge label={l} size="md" />
                </button>
              );
            })}
            {labels.isSuccess && labels.data.length === 0 && <p className="text-sm text-ink-3">Aucune étiquette.</p>}
            <Link to={manageLabels} className="btn-ghost h-8 px-2 text-sm"
              onClick={(e) => { e.preventDefault(); if (guard) setLeave(() => () => { onClose(); navigate(manageLabels); }); else { onClose(); navigate(manageLabels); } }}><Plus aria-hidden />Gérer</Link>
          </div>
          )}
        </Group>

        <Group title="Rappels" hint="visibles de vous seul">
          {f.reminders.map((r, i) => (
            <div key={i} className="space-y-2 rounded-lg border hairline bg-field/60 p-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <Bell aria-hidden className="size-4 text-ink-3" strokeWidth={1.5} />
                <select aria-label="Quand" className="input h-9 w-auto" value={r.anchor}
                  onChange={(e) => {
                    const anchor = e.target.value as ReminderInput["anchor"];
                    editReminder(i, { anchor, ...(anchor === "date" ? { at: r.at ?? defaultAt(f.date) } : {}), ...(anchor === "debut" || anchor === "echeance" ? { repeat: null, until: null } : {}) });
                  }}>
                  <option value="maintenant">Maintenant</option>
                  <option value="date">À une date précise</option>
                  <option value="debut">Avant le début</option>
                  <option value="echeance">Avant l'échéance</option>
                </select>
                {(r.anchor === "debut" || r.anchor === "echeance") && (
                  <select aria-label="Délai" className="input h-9 w-auto" value={r.offsetMinutes ?? 0} onChange={(e) => editReminder(i, { offsetMinutes: Number(e.target.value) })}>
                    {REMINDER_PRESETS.map((p) => <option key={p.minutes} value={p.minutes}>{p.label}</option>)}
                    {!REMINDER_PRESETS.some((p) => p.minutes === r.offsetMinutes) && <option value={r.offsetMinutes}>{formatDuration(r.offsetMinutes ?? 0)} avant</option>}
                  </select>
                )}
                {r.anchor === "date" && (
                  <input type="datetime-local" aria-label="Date et heure du rappel" className="input h-9 w-auto" step={300} value={r.at ?? ""} onChange={(e) => editReminder(i, { at: e.target.value.slice(0, 16) || null })} />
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
                    onChange={(e) => editReminder(i, { repeat: (e.target.value || null) as ReminderInput["repeat"], until: e.target.value ? (r.until ?? f.deadlineDate ?? null) : null })}>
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
              <button type="button" className="btn-ghost h-8 px-2 text-sm"
                onClick={() => set({ reminders: [...f.reminders, f.date || f.deadlineDate ? { anchor: f.deadlineDate ? "echeance" : "debut", offsetMinutes: f.deadlineDate ? 10080 : 60, urgency: "normal" } : { anchor: "date", at: defaultAt(null), urgency: "normal" }] })}>
                <Plus aria-hidden />Ajouter un rappel
              </button>
              <button type="button" className="btn-ghost h-8 px-2 text-sm" onClick={() => set({ reminders: [...f.reminders, { anchor: "maintenant", urgency: "normal" }] })}>
                <Bell aria-hidden />Me le rappeler maintenant
              </button>
            </div>
          )}
          <p className="text-sm text-ink-3">Plusieurs dates précises (ce jour-là et ce jour-là) : un rappel par date, 10 au plus. Un rappel répété revient à chaque « Vu » jusqu'à sa date de fin.</p>
          <p className="text-sm text-ink-3">Sans heure, le rappel se cale sur 9 h le jour concerné. Il apparaît dans la cloche en haut du menu.</p>
        </Group>

        {mine && addable.length > 0 && !(draft?.lockTeam && !task) && (
          <div>
            <label className="label" htmlFor="cal">Calendrier</label>
            <select id="cal" className="input" value={f.teamId ?? ""} onChange={(e) => set({ teamId: e.target.value ? Number(e.target.value) : null, assigneeIds: [], labelIds: [] })}>
              <option value="">Le mien (privé)</option>
              {addable.map((t) => <option key={t.id} value={t.id}>Équipe {t.name}</option>)}
            </select>
          </div>
        )}
        {canAssign && (
          <fieldset>
            <legend className="label">Attribuer à <span className="font-normal text-ink-3">(facultatif, {MAX_ASSIGNEES} personnes au plus)</span></legend>
            <input type="search" className="input h-9" placeholder="Rechercher un membre" aria-label="Rechercher un membre de l'équipe" value={who} disabled={!members.data} onChange={(e) => setWho(e.target.value)} />
            <ul className="mt-1.5 max-h-44 space-y-0.5 overflow-y-auto rounded-md border hairline p-1.5">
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
            <p className="mt-1.5 text-sm text-ink-3">
              {f.assigneeIds.length === 0 ? "Personne en particulier." : `${f.assigneeIds.length} personne${f.assigneeIds.length > 1 ? "s" : ""} choisie${f.assigneeIds.length > 1 ? "s" : ""}.`}
              {f.assigneeIds.some((id) => id !== meId) && " Chacune accepte, met en attente ou propose une autre date ; le jour indiqué ci-dessus lui est proposé."}
            </p>
          </fieldset>
        )}
        <div>
          <label className="label" htmlFor="desc">Notes <span className="font-normal text-ink-3">(facultatif)</span></label>
          <textarea id="desc" className="input h-20 py-2" maxLength={10000} value={f.description} disabled={readOnly} onChange={(e) => set({ description: e.target.value })} />
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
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
        <ErrorText error={save.error ?? del.error} />
        {asking ? (
          <div role="alertdialog" aria-label="Quitter sans enregistrer ?" className="pop sticky bottom-0 -mx-6 -mb-6 space-y-3 border-t-2 border-accent bg-accent-soft px-6 py-4">
            <p className="flex items-center gap-2 font-medium text-ink"><TriangleAlert aria-hidden className="size-5 text-accent" strokeWidth={1.75} />
              {blocker.state === "blocked" ? "Changer de page ?" : "Quitter sans enregistrer ?"}</p>
            <p className="text-sm text-ink-2">Vos modifications ne seront pas enregistrées.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-primary" autoFocus onClick={stay}><Check aria-hidden />Continuer la saisie</button>
              <button type="button" className="btn-ghost text-danger" onClick={quit}><X aria-hidden />Quitter sans enregistrer</button>
            </div>
          </div>
        ) : (
        <div className="sticky bottom-0 -mx-6 -mb-6 flex flex-wrap items-center gap-2 border-t hairline bg-surface px-6 py-4">
          <button className="btn-primary" disabled={save.isPending || !f.title.trim() || !!problem}><Save aria-hidden />{task ? "Enregistrer" : "Ajouter"}</button>
          <button type="button" className="btn-ghost" onClick={requestClose}><X aria-hidden />Annuler</button>
          {task?.canDelete && (
            <button type="button" className="btn-danger ml-auto" disabled={del.isPending} onClick={() => del.mutate()}><Trash2 aria-hidden />Supprimer</button>
          )}
        </div>
        )}
      </form>
    </dialog>
  );
}
