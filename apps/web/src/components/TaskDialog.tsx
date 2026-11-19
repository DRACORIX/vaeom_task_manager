import type { MyTeam, Task } from "@vaeom/shared";
import { hasPerm } from "@vaeom/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Flame, Save, Trash2, X } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { ErrorText, Field } from "./Form";

export type Draft = { date: string | null; startTime?: string | null; endTime?: string | null; teamId?: number | null };

/** Création (draft) ou modification (task) d'une tâche, dans une boîte de dialogue native (Échap = Annuler). */
export function TaskDialog({ task, draft, teams, meId, onClose }: { task?: Task; draft?: Draft; teams: MyTeam[]; meId: number; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const qc = useQueryClient();
  const init = task ?? { title: "", description: "", important: false, status: "a_faire" as const, ...draft };
  const [f, setF] = useState({
    title: init.title ?? "",
    description: init.description ?? "",
    important: !!init.important,
    date: init.date ?? "",
    startTime: init.startTime ?? "",
    endTime: init.endTime ?? "",
    teamId: init.teamId ?? null,
    done: task?.status === "fait",
  });
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const done = () => {
    qc.invalidateQueries({ queryKey: ["tasks"] });
    onClose();
  };
  const body = () => ({
    title: f.title,
    description: f.description,
    important: f.important,
    date: f.date || null,
    startTime: f.date && f.startTime ? f.startTime : null,
    endTime: f.date && f.endTime ? f.endTime : null,
  });
  const save = useMutation({
    mutationFn: () => {
      if (!task) return api.createTask({ ...body(), teamId: f.teamId });
      const p: Record<string, unknown> = {};
      if (task.canEdit) Object.assign(p, { title: f.title, description: f.description, important: f.important, status: f.done ? "fait" : task.status === "fait" ? "a_faire" : task.status });
      if (task.canReschedule) Object.assign(p, { date: body().date, startTime: body().startTime, endTime: body().endTime });
      if (task.ownerId === meId && f.teamId !== task.teamId) p.teamId = f.teamId;
      return api.patchTask(task.id, p);
    },
    onSuccess: done,
  });
  const del = useMutation({ mutationFn: () => api.deleteTask(task!.id), onSuccess: done });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (f.title.trim()) save.mutate();
  };
  const readOnly = !!task && !task.canEdit;
  const lockedTime = !!task && !task.canReschedule;
  const addable = teams.filter((t) => hasPerm(t.perms, "ajouter"));
  const mine = !task || task.ownerId === meId;

  return (
    <dialog ref={ref} onClose={onClose} className="m-auto w-[min(560px,calc(100vw-2rem))] rounded-xl border hairline bg-surface p-0 text-ink shadow-xl backdrop:bg-ink/25">
      <form onSubmit={submit} className="space-y-4 p-6">
        <div className="flex items-start justify-between gap-4">
          <h2>{task ? (readOnly ? "Tâche" : "Modifier la tâche") : "Nouvelle tâche"}</h2>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="Fermer" title="Fermer"><X aria-hidden /></button>
        </div>
        {task && task.ownerName && <p className="-mt-2 text-sm text-ink-2">Par {task.ownerName}</p>}
        <Field label="Titre" required maxLength={200} autoFocus value={f.title} disabled={readOnly} onChange={(e) => setF({ ...f, title: e.target.value })} />
        <div>
          <label className="label" htmlFor="desc">Notes <span className="font-normal text-ink-3">(facultatif)</span></label>
          <textarea id="desc" className="input h-24 py-2" maxLength={10000} value={f.description} disabled={readOnly} onChange={(e) => setF({ ...f, description: e.target.value })} />
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Date" type="date" value={f.date} disabled={lockedTime} onChange={(e) => setF({ ...f, date: e.target.value })} />
          <Field label="Début" type="time" step={900} value={f.startTime} disabled={lockedTime || !f.date} onChange={(e) => setF({ ...f, startTime: e.target.value })} />
          <Field label="Fin" type="time" step={900} value={f.endTime} disabled={lockedTime || !f.date} onChange={(e) => setF({ ...f, endTime: e.target.value })} />
        </div>
        <p className="-mt-2 text-sm text-ink-3">Sans heure : la tâche occupe la journée. Sans date : elle reste « à planifier ».</p>
        {mine && addable.length > 0 && (
          <div>
            <label className="label" htmlFor="cal">Calendrier</label>
            <select id="cal" className="input" value={f.teamId ?? ""} onChange={(e) => setF({ ...f, teamId: e.target.value ? Number(e.target.value) : null })}>
              <option value="">Le mien (privé)</option>
              {addable.map((t) => <option key={t.id} value={t.id}>Équipe {t.name}</option>)}
            </select>
          </div>
        )}
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <label className="flex items-center gap-2">
            <input type="checkbox" className="size-4 accent-danger" checked={f.important} disabled={readOnly} onChange={(e) => setF({ ...f, important: e.target.checked })} />
            <Flame aria-hidden className="size-4 text-danger" strokeWidth={1.5} />Importante
          </label>
          {task && (
            <label className="flex items-center gap-2">
              <input type="checkbox" className="size-4 accent-ok" checked={f.done} disabled={readOnly} onChange={(e) => setF({ ...f, done: e.target.checked })} />
              <Check aria-hidden className="size-4 text-ok" strokeWidth={1.5} />Faite
            </label>
          )}
        </div>
        <ErrorText error={save.error ?? del.error} />
        <div className="flex flex-wrap items-center gap-2 border-t hairline pt-4">
          {(!readOnly || !lockedTime || !task) && (
            <button className="btn-primary" disabled={save.isPending || !f.title.trim()}><Save aria-hidden />{task ? "Enregistrer" : "Ajouter"}</button>
          )}
          <button type="button" className="btn-ghost" onClick={onClose}><X aria-hidden />Annuler</button>
          {task?.canDelete && (
            <button type="button" className="btn-danger ml-auto" disabled={del.isPending} onClick={() => del.mutate()}><Trash2 aria-hidden />Supprimer</button>
          )}
        </div>
      </form>
    </dialog>
  );
}
