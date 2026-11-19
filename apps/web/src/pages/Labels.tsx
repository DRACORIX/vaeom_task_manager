import { LABEL_ICONS, LABEL_PATTERNS, type Label } from "@vaeom/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Save, Trash2, X } from "lucide-react";
import { type FormEvent, useState } from "react";
import { api } from "../api";
import { ErrorText, Field, PageHeader } from "../components/Form";
import { ICONS, LabelBadge, patternStyle } from "../components/LabelBadge";

// Teintes proposées (décor uniquement : le texte reste à l'encre, contraste garanti).
const SWATCHES = ["#A8410E", "#E0773A", "#C99A2E", "#2E6538", "#3F8A7A", "#3368A0", "#5B5FA8", "#8A4D8F", "#B3261E", "#6B5B4B", "#1F1A15", "#8A7D6E"];
type Draft = Omit<Label, "id">;
const EMPTY: Draft = { name: "", color: "#3368A0", icon: "tag", pattern: "plein" };

export function Labels() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["labels"], queryFn: api.labels });
  const [edit, setEdit] = useState<{ id: number | null; d: Draft } | null>(null);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["labels"] });
    qc.invalidateQueries({ queryKey: ["tasks"] });
  };
  const save = useMutation({
    mutationFn: () => (edit!.id ? api.updateLabel(edit!.id, edit!.d) : api.createLabel(edit!.d)),
    onSuccess: () => {
      refresh();
      setEdit(null);
    },
  });
  const del = useMutation({ mutationFn: api.deleteLabel, onSuccess: refresh });
  const [confirm, setConfirm] = useState<number | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (edit?.d.name.trim()) save.mutate();
  };
  const d = edit?.d;
  const set = (p: Partial<Draft>) => setEdit((x) => x && { ...x, d: { ...x.d, ...p } });

  return (
    <>
      <PageHeader title="Étiquettes" intro="Classez vos tâches à votre façon : nom, couleur, icône et motif. Elles sont personnelles."
        actions={!edit && <button className="btn-primary" onClick={() => setEdit({ id: null, d: EMPTY })}><Plus aria-hidden />Nouvelle étiquette</button>} />

      {edit && d && (
        <form onSubmit={submit} className="card mb-6 grid max-w-4xl gap-6 md:grid-cols-[minmax(0,1fr)_220px]">
          <div className="space-y-5">
            <h2>{edit.id ? "Modifier l'étiquette" : "Nouvelle étiquette"}</h2>
            <Field label="Nom" required maxLength={40} autoFocus placeholder="Client, Urgent, Juridique…" value={d.name} onChange={(e) => set({ name: e.target.value })} />
            <fieldset>
              <legend className="label">Couleur</legend>
              <div className="flex flex-wrap items-center gap-2">
                {SWATCHES.map((c) => (
                  <button key={c} type="button" aria-label={`Couleur ${c}`} aria-pressed={d.color.toUpperCase() === c} onClick={() => set({ color: c })}
                    className={`size-8 rounded-full transition-shadow duration-200 ${d.color.toUpperCase() === c ? "shadow-[0_0_0_2px_var(--color-surface),0_0_0_4px_var(--color-ink)]" : ""}`}
                    style={{ backgroundColor: c }} />
                ))}
                <label className="ml-2 flex items-center gap-2 text-sm text-ink-2">
                  Autre
                  <input type="color" className="h-8 w-10 cursor-pointer rounded border hairline bg-field" value={d.color} onChange={(e) => set({ color: e.target.value })} />
                </label>
              </div>
            </fieldset>
            <fieldset>
              <legend className="label">Icône</legend>
              <div className="grid grid-cols-10 gap-1.5">
                {LABEL_ICONS.map((i) => {
                  const Icon = ICONS[i];
                  return (
                    <button key={i} type="button" aria-label={`Icône ${i}`} aria-pressed={d.icon === i} onClick={() => set({ icon: i })}
                      className={`grid size-9 place-items-center rounded-lg transition-colors duration-200 ${d.icon === i ? "bg-ink text-paper" : "text-ink-2 hover:bg-surface-2"}`}>
                      <Icon aria-hidden className="size-[18px]" strokeWidth={1.5} />
                    </button>
                  );
                })}
              </div>
            </fieldset>
            <fieldset>
              <legend className="label">Motif</legend>
              <div className="flex flex-wrap gap-2">
                {LABEL_PATTERNS.map((p) => (
                  <button key={p.id} type="button" aria-pressed={d.pattern === p.id} onClick={() => set({ pattern: p.id })}
                    className={`flex flex-col items-center gap-1 rounded-lg p-1.5 text-xs transition-colors duration-200 ${d.pattern === p.id ? "bg-surface-2 text-ink" : "text-ink-2 hover:bg-surface-2/60"}`}>
                    <span className="block h-8 w-14 rounded-md border hairline" style={patternStyle(d.color, p.id)} />
                    {p.label}
                  </button>
                ))}
              </div>
            </fieldset>
            <ErrorText error={save.error} />
            <div className="flex gap-2">
              <button className="btn-primary" disabled={save.isPending || !d.name.trim()}><Save aria-hidden />Enregistrer</button>
              <button type="button" className="btn-ghost" onClick={() => setEdit(null)}><X aria-hidden />Annuler</button>
            </div>
          </div>
          <div className="space-y-3">
            <p className="label">Aperçu</p>
            <LabelBadge label={{ ...d, name: d.name || "Nom" }} size="md" />
            <div className="rounded-md border hairline px-2 py-1.5 text-[0.8125rem] text-ink" style={patternStyle(d.color, d.pattern, 0.8)}>
              <span className="tabular-nums text-ink-2">10:00</span> Réunion client
            </div>
            <p className="text-sm text-ink-3">Le motif sert de fond aux tâches dans l'agenda. Le texte reste toujours lisible.</p>
          </div>
        </form>
      )}

      <ErrorText error={q.error ?? del.error} />
      {q.isSuccess && q.data.length === 0 && !edit && (
        <div className="card max-w-xl text-ink-2">Aucune étiquette. Exemples utiles : « Client », « Administratif », « À relire ».</div>
      )}
      <ul className="grid max-w-4xl gap-2 sm:grid-cols-2">
        {q.data?.map((l) => (
          <li key={l.id} className="card flex items-center gap-3 p-3">
            <LabelBadge label={l} size="md" />
            <span className="meta ml-auto">{LABEL_PATTERNS.find((p) => p.id === l.pattern)?.label}</span>
            {confirm === l.id ? (
              <span className="flex items-center gap-1">
                <button className="btn-danger h-8 px-2 text-sm" onClick={() => { del.mutate(l.id); setConfirm(null); }}><Trash2 aria-hidden />Supprimer</button>
                <button className="btn-ghost h-8 px-2 text-sm" onClick={() => setConfirm(null)}><X aria-hidden />Annuler</button>
              </span>
            ) : (
              <>
                <button className="btn-icon" aria-label={`Modifier ${l.name}`} title="Modifier" onClick={() => setEdit({ id: l.id, d: { name: l.name, color: l.color, icon: l.icon, pattern: l.pattern } })}><Pencil aria-hidden /></button>
                <button className="btn-icon hover:text-danger" aria-label={`Supprimer ${l.name}`} title="Supprimer (les tâches sont conservées)" onClick={() => setConfirm(l.id)}><Trash2 aria-hidden /></button>
              </>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
