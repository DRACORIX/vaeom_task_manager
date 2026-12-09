import { type AssignInput, ASSIGN_STATES, type Assignment, type Task, slotsText, taskSlots } from "@vaeom/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Check, Hourglass, Send, Undo2, X } from "lucide-react";
import { useState } from "react";
import { api } from "../api";
import { useToast } from "./Toast";

const when = (date: string, start: string | null, end: string | null) =>
  `${new Date(`${date}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}${start ? ` · ${start}${end ? `–${end}` : ""}` : ""}`;

/** Jour et heures de la tâche : tous ses créneaux s'il en a plusieurs (ADR-011). */
const taskWhen = (t: Task) => {
  const list = taskSlots(t);
  return list.length > 1 ? `${when(t.date!, null, null)} · ${slotsText(list)}` : when(t.date!, t.startTime, t.endTime);
};

/** « le 22 nov. à 21:30 » : moment de l'attribution (enregistré par le serveur). */
export const assignedOn = (iso: string | null) =>
  iso ? ` le ${new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })} à ${new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}` : "";

/** Libellé d'un état d'attribution ; null quand le serveur ne me le montre pas (réponse d'une autre personne). */
export const stateLabel = (a: Assignment) =>
  a.state === null ? null : a.state === "proposee" && a.proposal ? "autre date proposée" : (ASSIGN_STATES.find((s) => s.id === a.state)?.label ?? a.state);

/** « Vous, Julie Martin et Paul Durand » */
export const namesOf = (list: Assignment[], meId: number) => {
  const names = list.map((a) => (a.assigneeId === meId ? "vous" : a.assigneeName));
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} et ${names.at(-1)}` : (names[0] ?? "");
};

const DONE: Record<AssignInput["action"], string> = {
  accepter: "Accepté",
  attente: "Mis en attente",
  proposer: "Autre date proposée",
  refuser: "Tâche rendue : elle ne vous est plus attribuée",
};

/**
 * Attributions d'une tâche d'équipe (une ou plusieurs personnes). Chaque attribution que le serveur me montre en détail
 * (la mienne, celles que j'ai faites, toutes si j'ai « Modifier ») a sa boîte ; les autres sont seulement nommées.
 * `compact` (tableau de bord, « À décider ») : seulement celles qui attendent ma réponse.
 */
export function Assignments({ task, meId, compact = false }: { task: Task; meId: number; compact?: boolean }) {
  const list = compact ? task.assignees.filter((a) => a.myTurn) : task.assignees;
  if (!list.length) return null;
  const detailed = list.filter((a) => a.state !== null);
  const others = list.filter((a) => a.state === null);
  return (
    <div className="space-y-2">
      {!compact && list.length > 1 && <p className="text-sm text-ink-2">Attribuée à {namesOf(list, meId)}</p>}
      {detailed.map((a) => <AssignBox key={a.assigneeId} task={task} a={a} meId={meId} compact={compact} />)}
      {others.length > 0 && <p className="text-sm text-ink-3">{detailed.length ? "Également attribuée à" : "Attribuée à"} {namesOf(others, meId)} : leurs réponses ne sont visibles que d'eux et de qui a attribué.</p>}
    </div>
  );
}

/**
 * Une attribution : qui, état, date proposée, et les réponses que le serveur me permet sur CETTE attribution
 * (accepter, mettre en attente, proposer une autre date, refuser). Confirmé seulement d'après la réponse du serveur.
 */
export function AssignBox({ task, a, meId, compact = false }: { task: Task; a: Assignment; meId: number; compact?: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [proposing, setProposing] = useState(false);
  // Plusieurs créneaux : la proposition reste un seul horaire, l'heure du premier créneau ; tous suivent à l'acceptation.
  const multi = taskSlots(task).length > 1;
  const [p, setP] = useState({ date: task.date ?? "", startTime: task.startTime ?? "", endTime: multi ? "" : (task.endTime ?? "") });
  const answer = useMutation({
    mutationFn: (b: AssignInput) => api.assign(task.id, { ...b, assigneeId: a.assigneeId }),
    onSuccess: (r, b) => {
      for (const k of ["tasks", "a-decider", "semaine"]) void qc.invalidateQueries({ queryKey: [k] });
      setProposing(false);
      const mine = r.assignees.find((x) => x.assigneeId === a.assigneeId);
      const ok = b.action === "refuser" ? !mine : b.action === "proposer" ? mine?.proposal?.date === b.date : b.action === "attente" ? mine?.state === "en_attente" : mine?.state === "acceptee";
      toast({ message: ok ? DONE[b.action] : "Le serveur n'a pas enregistré la réponse : rechargez la page" });
    },
  });
  const forMe = a.assigneeId === meId;
  const can = (x: AssignInput["action"]) => a.actions.includes(x);
  const timeProblem = !p.date ? "Choisissez un jour" : p.endTime && !p.startTime ? "Indiquez l'heure de début" : p.startTime && p.endTime && p.endTime <= p.startTime ? "La fin doit être après le début" : null;
  return (
    <div className={`space-y-2 rounded-lg border hairline p-3 text-sm ${a.myTurn ? "border-accent/40 bg-accent-soft/40" : "bg-surface-2/40"}`}>
      <p>
        {forMe ? <>Attribuée <strong className="font-medium">à vous</strong></> : <>Attribuée à <strong className="font-medium">{a.assigneeName}</strong></>}
        {a.byId !== a.assigneeId && <> par {a.byId === meId ? "vous" : a.byName}</>}{assignedOn(a.assignedAt)} · <span className="text-ink-2">{stateLabel(a)}</span>
      </p>
      {a.proposal && (
        <p className="flex items-center gap-1.5"><CalendarClock aria-hidden className="size-4 shrink-0 text-accent" strokeWidth={1.5} />
          {a.proposal.byId === meId ? "Vous proposez" : `${a.proposal.byName} propose`} : <strong className="font-medium">{when(a.proposal.date, a.proposal.startTime, a.proposal.endTime)}</strong>
          {!compact && task.date && <span className="text-ink-3">(au lieu de {taskWhen(task)})</span>}
        </p>
      )}
      {a.myTurn && !a.proposal && task.date && <p className="text-ink-2">Prévue {taskWhen(task)}</p>}
      {a.actions.length > 0 && !proposing && (
        <div className="flex flex-wrap gap-1.5">
          {can("accepter") && <button type="button" className="btn-primary h-8 px-3 text-sm" disabled={answer.isPending} onClick={() => answer.mutate({ action: "accepter" })}><Check aria-hidden />{a.proposal ? "Accepter cette date" : "Accepter"}</button>}
          {can("attente") && <button type="button" className="btn-secondary h-8 px-3 text-sm" disabled={answer.isPending} title="Ni oui ni non pour l'instant" onClick={() => answer.mutate({ action: "attente" })}><Hourglass aria-hidden />En attente</button>}
          {can("proposer") && <button type="button" className="btn-ghost h-8 px-2 text-sm" disabled={answer.isPending} onClick={() => setProposing(true)}><CalendarClock aria-hidden />Proposer une autre date</button>}
          {can("refuser") && <button type="button" className="btn-ghost h-8 px-2 text-sm hover:text-danger" disabled={answer.isPending} title="La tâche reste dans l'équipe ; elle ne vous est plus attribuée" onClick={() => answer.mutate({ action: "refuser" })}><Undo2 aria-hidden />Refuser</button>}
        </div>
      )}
      {proposing && (
        <div className="space-y-2">
          <div className="grid grid-cols-3 gap-2">
            <input type="date" className="input h-9" aria-label="Jour proposé" value={p.date} onChange={(e) => setP({ ...p, date: e.target.value })} />
            <input type="time" step={300} className="input h-9" aria-label={multi ? "Début du premier créneau proposé (facultatif)" : "Début proposé (facultatif)"} value={p.startTime} onChange={(e) => setP({ ...p, startTime: e.target.value })} />
            {!multi && <input type="time" step={300} className="input h-9" aria-label="Fin proposée (facultatif)" value={p.endTime} disabled={!p.startTime} title={!p.startTime ? "Indiquez d'abord l'heure de début" : undefined} onChange={(e) => setP({ ...p, endTime: e.target.value })} />}
          </div>
          {multi && <p className="text-ink-3">La tâche a {taskSlots(task).length} créneaux : acceptée, l'heure proposée devient le début du premier et les autres suivent (durées et écarts conservés).</p>}
          <div className="flex gap-1.5">
            <button type="button" className="btn-primary h-8 px-3 text-sm" disabled={!!timeProblem || answer.isPending} title={timeProblem ?? undefined}
              onClick={() => answer.mutate({ action: "proposer", date: p.date, startTime: p.startTime || null, endTime: p.startTime && p.endTime ? p.endTime : null })}><Send aria-hidden />Proposer</button>
            <button type="button" className="btn-ghost h-8 px-2 text-sm" onClick={() => setProposing(false)}><X aria-hidden />Annuler</button>
          </div>
          <p className="text-ink-3">{forMe ? `${a.byName} devra l'accepter.` : `${a.assigneeName} devra l'accepter.`}</p>
        </div>
      )}
      {answer.error && <p role="alert" className="text-danger">{(answer.error as Error).message}</p>}
    </div>
  );
}
