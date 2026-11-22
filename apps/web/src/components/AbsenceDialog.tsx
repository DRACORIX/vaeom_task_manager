import { ABSENCE_PERIODS, ABSENCE_TYPES, type Absence, type AbsenceInput } from "@vaeom/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Save, Trash2, X } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { ErrorText, Field } from "./Form";
import { useToast } from "./Toast";

export const absenceTypeLabel = (t: Absence["type"]) => ABSENCE_TYPES.find((x) => x.id === t)?.label ?? "Absent";
export const periodLabel = (p: Absence["period"]) => (p === "journee" ? "" : p === "matin" ? " · matin" : " · après-midi");
/** Libellé d'une absence : le motif s'il est à moi ou partagé avec moi ; sinon « absent » (le serveur ne l'envoie pas). */
export const absenceText = (a: Absence) => (a.mine ? absenceTypeLabel(a.type) : `${a.userName} · ${a.type ? absenceTypeLabel(a.type).toLowerCase() : "absent"}`) + periodLabel(a.period);

/** Poser ou modifier une absence : congé, RTT, arrêt, temps bloqué… sur une journée, une demi-journée ou une période. */
export function AbsenceDialog({ absence, date, onClose }: { absence?: Absence; date: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState<AbsenceInput>({
    type: absence?.type ?? "conge", startDate: absence?.startDate ?? date, endDate: absence?.endDate ?? date, period: absence?.period ?? "journee", note: absence?.note ?? "",
    reasonTeams: absence?.reasonTeams ?? [], reasonUsers: absence?.reasonUsers ?? [],
  });
  // Destinataires possibles du motif : mes équipes, et les personnes avec qui je partage mon calendrier.
  const teams = useQuery({ queryKey: ["my-teams"], queryFn: api.myTeams });
  const shares = useQuery({ queryKey: ["shares"], queryFn: api.shares });
  const toggle = (k: "reasonTeams" | "reasonUsers", id: number, on: boolean) =>
    setF((x) => ({ ...x, [k]: on ? [...(x[k] ?? []), id] : (x[k] ?? []).filter((v) => v !== id) }));
  useEffect(() => ref.current?.showModal(), []);
  const set = (p: Partial<AbsenceInput>) => setF((x) => {
    const n = { ...x, ...p };
    if (p.startDate && n.endDate < p.startDate) n.endDate = p.startDate;
    return n;
  });
  const half = f.period !== "journee";
  const problem = f.endDate < f.startDate ? "La fin doit être après le début" : half && f.startDate !== f.endDate ? "Une demi-journée porte sur un seul jour" : null;
  const done = (msg: string) => {
    qc.invalidateQueries({ queryKey: ["absences"] });
    toast({ message: msg });
    onClose();
  };
  const save = useMutation({ mutationFn: () => (absence ? api.updateAbsence(absence.id, f) : api.createAbsence(f)), onSuccess: () => done(absence ? "Absence modifiée" : "Absence ajoutée") });
  const del = useMutation({ mutationFn: () => api.deleteAbsence(absence!.id), onSuccess: () => done("Absence supprimée") });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!problem) save.mutate();
  };
  return (
    <dialog ref={ref} onClose={onClose} className="m-auto w-[min(520px,calc(100vw-2rem))] rounded-xl border hairline bg-surface p-0 text-ink shadow-xl backdrop:bg-ink/25">
      <form onSubmit={submit} className="space-y-5 p-6" noValidate>
        <div className="flex items-start justify-between gap-4">
          <h2>{absence ? "Modifier l'absence" : "Poser une absence"}</h2>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="Fermer" title="Fermer"><X aria-hidden /></button>
        </div>
        <fieldset>
          <legend className="label">Motif</legend>
          <div className="flex flex-wrap gap-1.5">
            {ABSENCE_TYPES.map((t) => (
              <button key={t.id} type="button" aria-pressed={f.type === t.id} onClick={() => set({ type: t.id })}
                className={`h-8 rounded-lg border px-3 text-sm transition-colors duration-200 ${f.type === t.id ? "border-ink bg-ink text-paper" : "hairline bg-field text-ink-2 hover:text-ink"}`}>{t.label}</button>
            ))}
          </div>
          <p className="mt-1.5 text-sm text-ink-3">Par défaut, vos collègues voient seulement « absent ».</p>
        </fieldset>
        {((teams.data?.length ?? 0) > 0 || (shares.data?.given.filter((g) => g.accepted).length ?? 0) > 0) && (
          <fieldset>
            <legend className="label">Rendre le motif visible pour</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {teams.data?.map((t) => (
                <label key={`t${t.id}`} className="flex cursor-pointer items-center gap-1.5 text-sm">
                  <input type="checkbox" className="size-4 accent-accent" checked={(f.reasonTeams ?? []).includes(t.id)} onChange={(e) => toggle("reasonTeams", t.id, e.target.checked)} />Équipe {t.name}
                </label>
              ))}
              {shares.data?.given.filter((g) => g.accepted).map((g) => (
                <label key={`u${g.userId}`} className="flex cursor-pointer items-center gap-1.5 text-sm">
                  <input type="checkbox" className="size-4 accent-accent" checked={(f.reasonUsers ?? []).includes(g.userId)} onChange={(e) => toggle("reasonUsers", g.userId, e.target.checked)} />{g.userName}
                </label>
              ))}
            </div>
            <p className="mt-1.5 text-sm text-ink-3">Seuls les cochés voient le motif (une équipe : dans le calendrier de l'équipe). La note reste privée.</p>
          </fieldset>
        )}
        <fieldset>
          <legend className="label">Durée</legend>
          <div role="radiogroup" aria-label="Durée" className="flex w-fit rounded-lg border hairline bg-surface p-0.5">
            {ABSENCE_PERIODS.map((p) => (
              <button key={p.id} type="button" role="radio" aria-checked={f.period === p.id} onClick={() => set({ period: p.id, ...(p.id !== "journee" ? { endDate: f.startDate } : {}) })}
                className={`h-8 rounded-md px-3 text-sm transition-colors duration-200 ${f.period === p.id ? "bg-surface-2 text-ink" : "text-ink-2 hover:text-ink"}`}>{p.label}</button>
            ))}
          </div>
        </fieldset>
        <div className="grid grid-cols-2 gap-3">
          <Field label={half ? "Jour" : "Du"} type="date" required value={f.startDate} onChange={(e) => e.target.value && set({ startDate: e.target.value })} />
          <Field label="Au" hint={half ? "(même jour)" : "(inclus)"} type="date" required value={f.endDate} disabled={half} min={f.startDate}
            title={half ? "Une demi-journée porte sur un seul jour : choisissez « Journée » pour une période" : undefined}
            onChange={(e) => e.target.value && set({ endDate: e.target.value })} />
        </div>
        <Field label="Note" hint="(facultatif, visible de vous seul)" maxLength={200} value={f.note ?? ""} onChange={(e) => set({ note: e.target.value })} />
        {problem && <ErrorText error={new Error(problem)} />}
        <ErrorText error={save.error ?? del.error} />
        <div className="flex flex-wrap items-center gap-2">
          <button className="btn-primary" disabled={save.isPending || !!problem}><Save aria-hidden />{absence ? "Enregistrer" : "Ajouter"}</button>
          <button type="button" className="btn-ghost" onClick={onClose}><X aria-hidden />Annuler</button>
          {absence && <button type="button" className="btn-danger ml-auto" disabled={del.isPending} onClick={() => del.mutate()}><Trash2 aria-hidden />Supprimer</button>}
        </div>
      </form>
    </dialog>
  );
}
