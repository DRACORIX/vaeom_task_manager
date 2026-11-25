import type { Preferences, WeekStart } from "@vaeom/shared";
import { Check, Save } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { usePrefs } from "../lib/prefs";
import { ErrorText, Field } from "./Form";

type Draft = Pick<Preferences, "weekends" | "weekStart" | "todayIndex" | "dayStart" | "dayEnd" | "workHoursOnly" | "confirmMoves">;

const STARTS: { id: WeekStart; label: string; hint: string }[] = [
  { id: "lundi", label: "Semaine par semaine", hint: "du lundi au vendredi (ou dimanche)" },
  { id: "jour", label: "Aujourd'hui à une place fixe", hint: "la colonne de votre choix ; les jours suivent" },
];
const ORDINAL = ["1re", "2e", "3e", "4e", "5e", "6e", "7e"];

/** Réglages d'affichage : utilisés après l'inscription (questionnaire facultatif) et dans Compte. Validés par le serveur.
 *  La mutation et l'état « Enregistré » vivent ici, hors du formulaire : celui-ci est recréé (clé) dès que les préférences
 *  changent, y compris par la mise à jour optimiste de son propre envoi. S'ils vivaient dans le formulaire recréé, le rappel
 *  de réussite (onSaved) et l'erreur seraient perdus : « Enregistrer et commencer » semblait refusé au premier clic. */
export function PreferencesForm({ submitLabel = "Enregistrer", onSaved, extra }: { submitLabel?: string; onSaved?: () => void; extra?: ReactNode }) {
  const { prefs, ready, save, saving, error } = usePrefs();
  const [saved, setSaved] = useState(false);
  if (!ready) return <p className="text-sm text-ink-3">Chargement…</p>;
  const submit = (d: Draft) => save({ ...d, onboarded: true }, { onSuccess: () => { setSaved(true); onSaved?.(); } });
  return <Inner key={JSON.stringify(prefs)} initial={prefs} submitLabel={submitLabel} extra={extra}
    onSubmit={submit} saving={saving} error={error} saved={saved} onEdit={() => setSaved(false)} />;
}

type InnerProps = { initial: Draft; submitLabel: string; extra?: ReactNode; onSubmit: (d: Draft) => void; saving: boolean; error: unknown; saved: boolean; onEdit: () => void };

function Inner({ initial, submitLabel, extra, onSubmit, saving, error, saved, onEdit }: InnerProps) {
  const [f, setF] = useState<Draft>({ weekends: initial.weekends, weekStart: initial.weekStart, todayIndex: initial.todayIndex, dayStart: initial.dayStart, dayEnd: initial.dayEnd, workHoursOnly: initial.workHoursOnly, confirmMoves: initial.confirmMoves });
  const problem = f.dayEnd <= f.dayStart ? "La fin de journée doit être après le début" : null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (problem || saving) return; // double clic : un seul envoi
    onSubmit(f);
  };
  const set = (p: Partial<Draft>) => {
    onEdit();
    setF((x) => ({ ...x, ...p }));
  };
  return (
    <form className="space-y-4" onSubmit={submit} noValidate>
      <fieldset className="space-y-2">
        <legend className="label">Votre journée habituelle</legend>
        <div className="grid grid-cols-2 gap-3 sm:w-80">
          <Field label="Début" type="time" step={900} value={f.dayStart} onChange={(e) => e.target.value && set({ dayStart: e.target.value })} />
          <Field label="Fin" type="time" step={900} value={f.dayEnd} onChange={(e) => e.target.value && set({ dayEnd: e.target.value })} />
        </div>
        <p className="text-sm text-ink-3">Sert de repère au « temps prévu » du tableau de bord et à l'agenda.</p>
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="label">Vue semaine</legend>
        <div role="radiogroup" aria-label="Vue semaine" className="grid gap-2 sm:grid-cols-2">
          {STARTS.map((o) => (
            <label key={o.id} className={`flex items-start gap-2.5 rounded-lg border p-2.5 transition-colors duration-200 ${f.weekStart === o.id ? "border-accent bg-accent-soft/40" : "hairline hover:bg-surface-2/50"}`}>
              <input type="radio" name="weekStart" className="mt-1 size-4 accent-accent" checked={f.weekStart === o.id} onChange={() => set({ weekStart: o.id })} />
              <span><span className="block text-ink">{o.label}</span><span className="block text-sm text-ink-3">{o.hint}</span></span>
            </label>
          ))}
        </div>
        {f.weekStart === "jour" && (
          <label className="flex items-center gap-2 text-sm text-ink-2">
            Aujourd'hui en
            <select className="input h-9 w-auto" value={Math.min(f.todayIndex, f.weekends ? 6 : 4)} onChange={(e) => set({ todayIndex: Number(e.target.value) })}>
              {Array.from({ length: f.weekends ? 7 : 5 }, (_, i) => <option key={i} value={i}>{ORDINAL[i]} colonne</option>)}
            </select>
            <span className="text-ink-3">ex. 2e : hier, aujourd'hui, puis les jours suivants</span>
          </label>
        )}
        <p className="text-sm text-ink-3">Agenda et tableau de bord. Les week-ends masqués sont sautés.</p>
      </fieldset>
      <Check2 checked={f.weekends} onChange={(v) => set({ weekends: v })} label="Afficher les week-ends" hint="dans l'agenda et le tableau de bord" />
      <Check2 checked={f.workHoursOnly} onChange={(v) => set({ workHoursOnly: v })} label="Agenda : seulement mes heures habituelles" hint="vues Semaine et Jour, sans les heures vides de la nuit" />
      <Check2 checked={f.confirmMoves} onChange={(v) => set({ confirmMoves: v })} label="Demander confirmation avant de déplacer une tâche" hint="glisser-déposer dans la liste des tâches" />
      {problem && <ErrorText error={new Error(problem)} />}
      <ErrorText error={error} />
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn-primary" disabled={saving || !!problem}><Save aria-hidden />{submitLabel}</button>
        {extra}
        {saved && <span role="status" className="flex items-center gap-1.5 text-sm text-ok"><Check aria-hidden className="size-4" strokeWidth={2} />Enregistré</span>}
      </div>
    </form>
  );
}

function Check2({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <label className="flex items-start gap-2.5">
      <input type="checkbox" className="mt-1 size-4 accent-accent" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span><span className="block text-ink">{label}</span><span className="block text-sm text-ink-3">{hint}</span></span>
    </label>
  );
}
