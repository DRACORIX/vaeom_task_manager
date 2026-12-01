import { ISO_DAYS, MAX_OCCURRENCES, RECURRENCE_INTERVAL_MAX, Recurrence, type RecurrenceFreq, type RecurrenceInput, recurrenceSummary } from "@vaeom/shared";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, Repeat, Trash2, TriangleAlert, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { api } from "../api";

// Tâches récurrentes (ADR-009) : l'éditeur ne produit qu'une règle fermée (schéma Recurrence) ; le serveur la revalide,
// cale la tâche sur sa première date et calcule l'aperçu (jours non travaillés, jours fériés).

const FREQS: { id: RecurrenceFreq; label: string; unit: [string, string] }[] = [
  { id: "jour", label: "Chaque jour", unit: ["jour", "jours"] },
  { id: "semaine", label: "Chaque semaine", unit: ["semaine", "semaines"] },
  { id: "mois", label: "Chaque mois", unit: ["mois", "mois"] },
  { id: "an", label: "Chaque année", unit: ["an", "ans"] },
];
const LETTERS = ["L", "M", "M", "J", "V", "S", "D"];
const NTHS = [{ v: 1, l: "1er" }, { v: 2, l: "2e" }, { v: 3, l: "3e" }, { v: 4, l: "4e" }, { v: -1, l: "dernier" }] as const;
const isoDayOf = (date: string) => ((new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(Number.isFinite(n) ? n : lo)));
/** « jeu. 3 déc. 2026 » (date civile, sans fuseau du navigateur). */
export const longDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** Règle proposée à l'ajout de « Répéter » : chaque semaine, le jour de la tâche, sans fin. */
export const defaultRecurrence = (date: string): RecurrenceInput => ({ freq: "semaine", interval: 1, weekdays: [isoDayOf(date || new Date().toISOString().slice(0, 10))], end: { type: "jamais" } });

/** Règle de la même fréquence avec ses valeurs par défaut (changement de fréquence : on garde l'intervalle borné et la fin). */
function withFreq(r: RecurrenceInput, freq: RecurrenceFreq, date: string): RecurrenceInput {
  const interval = clamp(r.interval, 1, RECURRENCE_INTERVAL_MAX[freq]);
  const day = Number((date || "2026-01-01").slice(8, 10));
  if (freq === "jour") return { freq, interval, workdaysOnly: false, end: r.end };
  if (freq === "semaine") return { freq, interval, weekdays: [isoDayOf(date)], end: r.end };
  if (freq === "mois") return { freq, interval, monthly: { mode: "jour", day }, end: r.end };
  return { freq, interval, end: r.end };
}

/** Problème de la règle (message à afficher), ou null. */
export function ruleProblem(r: RecurrenceInput | null): string | null {
  if (!r) return null;
  const p = Recurrence.safeParse(r);
  return p.success ? null : `Répétition : ${p.error.issues[0]?.message ?? "règle invalide"}`;
}

/**
 * Éditeur de règle : fréquence, intervalle, jours de la semaine (boutons-bascule L M M J V S D), options mensuelles,
 * jours ouvrés, fin ; résumé en français et aperçu des 5 prochaines dates (calculé par le serveur).
 */
export function RecurrenceEditor({ value, onChange, date, teamId, disabled }: {
  value: RecurrenceInput; onChange: (r: RecurrenceInput) => void; date: string; teamId: number | null; disabled?: boolean;
}) {
  const id = useId();
  const r = value;
  const set = (p: Partial<RecurrenceInput>) => onChange({ ...r, ...p } as RecurrenceInput);
  const unit = FREQS.find((f) => f.id === r.freq)!.unit;
  const parsed = Recurrence.safeParse(r);
  const problem = ruleProblem(r);
  // Aperçu : demandé au serveur 300 ms après la dernière modification.
  const json = JSON.stringify(r);
  const [key, setKey] = useState(json);
  useEffect(() => {
    const h = setTimeout(() => setKey(json), 300);
    return () => clearTimeout(h);
  }, [json]);
  const preview = useQuery({
    queryKey: ["serie-apercu", key, date, teamId],
    queryFn: () => api.seriesPreview({ recurrence: JSON.parse(key) as RecurrenceInput, date, teamId }),
    enabled: !!date && Recurrence.safeParse(JSON.parse(key)).success,
    retry: false,
  });
  const end = r.end;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <div>
          <label className="label" htmlFor={`${id}-f`}>Fréquence</label>
          <select id={`${id}-f`} className="input h-9 w-auto" value={r.freq} disabled={disabled} onChange={(e) => onChange(withFreq(r, e.target.value as RecurrenceFreq, date))}>
            {FREQS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor={`${id}-i`}>Tous les</label>
          <div className="flex items-center gap-1.5">
            <input id={`${id}-i`} type="number" inputMode="numeric" className="input h-9 w-16" min={1} max={RECURRENCE_INTERVAL_MAX[r.freq]} value={r.interval} disabled={disabled}
              onChange={(e) => set({ interval: clamp(Number(e.target.value), 1, RECURRENCE_INTERVAL_MAX[r.freq]) })} />
            <span className="text-sm text-ink-2">{r.interval > 1 ? unit[1] : unit[0]}</span>
          </div>
        </div>
      </div>

      {r.freq === "semaine" && (
        <div className="space-y-1.5">
          <div role="group" aria-label="Jours de la semaine" className="flex flex-wrap gap-1">
            {ISO_DAYS.map((d, i) => {
              const on = r.weekdays.includes(d.id);
              return (
                <button key={d.id} type="button" aria-pressed={on} aria-label={d.label} title={d.label} disabled={disabled}
                  className={`btn size-9 rounded-full border p-0 text-sm font-medium ${on ? "border-accent bg-accent text-on-accent" : "border-control text-ink-2 hover:bg-surface-2"}`}
                  onClick={() => set({ weekdays: on ? r.weekdays.filter((x) => x !== d.id) : [...r.weekdays, d.id].sort((a, b) => a - b) })}>
                  {LETTERS[i]}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap gap-1">
            <button type="button" className="btn-ghost h-8 px-2 text-sm" disabled={disabled} onClick={() => set({ weekdays: [1, 2, 3, 4, 5] })}>Du lundi au vendredi</button>
            <button type="button" className="btn-ghost h-8 px-2 text-sm" disabled={disabled} onClick={() => set({ weekdays: [1, 2, 3, 4, 5, 6, 7] })}>Tous les jours</button>
          </div>
        </div>
      )}

      {r.freq === "jour" && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4" checked={!!r.workdaysOnly} disabled={disabled} onChange={(e) => set({ workdaysOnly: e.target.checked })} />
          Jours ouvrés seulement <span className="text-ink-3">(sans jours non travaillés ni fériés)</span>
        </label>
      )}

      {r.freq === "mois" && (
        <fieldset className="space-y-1.5" disabled={disabled}>
          <legend className="label">Quel jour du mois</legend>
          <label className="flex flex-wrap items-center gap-2 text-sm">
            <input type="radio" name={`${id}-m`} checked={r.monthly.mode === "jour"} onChange={() => set({ monthly: { mode: "jour", day: Number((date || "2026-01-01").slice(8, 10)) } })} />
            Le
            <select aria-label="Jour du mois" className="input h-8 w-auto py-0 text-sm" disabled={disabled || r.monthly.mode !== "jour"}
              value={r.monthly.mode === "jour" ? r.monthly.day : ""} onChange={(e) => set({ monthly: { mode: "jour", day: Number(e.target.value) } })}>
              {r.monthly.mode !== "jour" && <option value="">Choisir</option>}
              {Array.from({ length: 31 }, (_, i) => <option key={i + 1} value={i + 1}>{i ? i + 1 : "1er"}</option>)}
            </select>
            {r.monthly.mode === "jour" && r.monthly.day > 28 && <span className="text-ink-3">(ou le dernier jour d'un mois plus court)</span>}
          </label>
          <label className="flex flex-wrap items-center gap-2 text-sm">
            <input type="radio" name={`${id}-m`} checked={r.monthly.mode === "rang"} onChange={() => set({ monthly: { mode: "rang", nth: 1, weekday: isoDayOf(date) } })} />
            Le
            <select aria-label="Rang dans le mois" className="input h-8 w-auto py-0 text-sm" disabled={disabled || r.monthly.mode !== "rang"}
              value={r.monthly.mode === "rang" ? r.monthly.nth : 1} onChange={(e) => r.monthly.mode === "rang" && set({ monthly: { ...r.monthly, nth: Number(e.target.value) as 1 | 2 | 3 | 4 | -1 } })}>
              {NTHS.map((n) => <option key={n.v} value={n.v}>{n.l}</option>)}
            </select>
            <select aria-label="Jour de la semaine" className="input h-8 w-auto py-0 text-sm" disabled={disabled || r.monthly.mode !== "rang"}
              value={r.monthly.mode === "rang" ? r.monthly.weekday : isoDayOf(date)} onChange={(e) => r.monthly.mode === "rang" && set({ monthly: { ...r.monthly, weekday: Number(e.target.value) } })}>
              {ISO_DAYS.map((d) => <option key={d.id} value={d.id}>{d.label.toLowerCase()}</option>)}
            </select>
          </label>
          {(["premier", "dernier"] as const).map((w) => (
            <label key={w} className="flex items-center gap-2 text-sm">
              <input type="radio" name={`${id}-m`} checked={r.monthly.mode === "ouvre" && r.monthly.which === w} onChange={() => set({ monthly: { mode: "ouvre", which: w } })} />
              Le {w} jour ouvré
            </label>
          ))}
        </fieldset>
      )}

      <fieldset className="space-y-1.5" disabled={disabled}>
        <legend className="label">Fin</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm">
          <label className="flex items-center gap-2">
            <input type="radio" name={`${id}-e`} checked={end.type === "jamais"} onChange={() => set({ end: { type: "jamais" } })} />Jamais
          </label>
          <label className="flex flex-wrap items-center gap-2">
            <input type="radio" name={`${id}-e`} checked={end.type === "date"} onChange={() => set({ end: { type: "date", until: date || new Date().toISOString().slice(0, 10) } })} />Jusqu'au
            <input type="date" aria-label="Date de fin de la répétition" className="input h-8 w-auto min-w-0 py-0 text-sm" min={date || undefined} disabled={disabled || end.type !== "date"}
              value={end.type === "date" ? end.until : ""} onChange={(e) => e.target.value && set({ end: { type: "date", until: e.target.value } })} />
          </label>
          <label className="flex flex-wrap items-center gap-2">
            <input type="radio" name={`${id}-e`} checked={end.type === "nombre"} onChange={() => set({ end: { type: "nombre", count: 10 } })} />Après
            <input type="number" inputMode="numeric" aria-label="Nombre d'occurrences" className="input h-8 w-20 py-0 text-sm" min={1} max={MAX_OCCURRENCES} disabled={disabled || end.type !== "nombre"}
              value={end.type === "nombre" ? end.count : ""} onChange={(e) => set({ end: { type: "nombre", count: clamp(Number(e.target.value), 1, MAX_OCCURRENCES) } })} />
            fois
          </label>
        </div>
      </fieldset>

      <div className="rounded-lg border hairline bg-field/60 p-2.5 text-sm" aria-live="polite">
        {problem ? (
          <p className="flex items-center gap-1.5 text-danger"><TriangleAlert aria-hidden className="size-4 shrink-0" strokeWidth={1.5} />{problem}</p>
        ) : (
          <p className="flex items-start gap-1.5 font-medium text-ink"><Repeat aria-hidden className="mt-0.5 size-4 shrink-0" strokeWidth={1.5} />
            {parsed.success ? recurrenceSummary(parsed.data, preview.data?.dates[0] ?? date) : ""}</p>
        )}
        {!problem && preview.data && (
          <div className="mt-1.5">
            <p className="text-ink-3">{preview.data.dates.length ? "Prochaines dates :" : "Aucune date ne correspond à cette règle."}</p>
            <ul className="mt-1 flex flex-wrap gap-1.5" aria-label="Prochaines dates">
              {preview.data.dates.map((d) => (
                <li key={d} className="flex items-center gap-1 rounded-md bg-surface px-1.5 py-0.5 text-ink-2"><CalendarDays aria-hidden className="size-3.5" strokeWidth={1.5} />{longDate(d)}</li>
              ))}
            </ul>
            {preview.data.dates[0] && date && preview.data.dates[0] !== date && (
              <p className="mt-1 text-ink-3">La tâche sera placée au {longDate(preview.data.dates[0])}, première date de la règle.</p>
            )}
          </div>
        )}
        {!problem && preview.error && <p className="mt-1 text-danger">{preview.error instanceof Error ? preview.error.message : "Aperçu indisponible"}</p>}
      </div>
    </div>
  );
}

/**
 * Choix de portée pour une occurrence d'une série, dans la page (pas de confirm()) : enregistrer ou supprimer
 * « cette occurrence seulement » ou « cette occurrence et les suivantes ».
 */
export function ScopePrompt({ action, onlyThis, onThis, onFollowing, onCancel, pending }: {
  action: "enregistrer" | "supprimer"; onlyThis: string | null; onThis: () => void; onFollowing: (() => void) | null; onCancel: () => void; pending: boolean;
}) {
  const del = action === "supprimer";
  return (
    <div role="alertdialog" aria-label={del ? "Supprimer une tâche récurrente" : "Modifier une tâche récurrente"}
      className="pop sticky bottom-0 -mx-4 -mb-4 space-y-3 border-t-2 border-accent bg-accent-soft px-4 py-4 sm:-mx-6 sm:-mb-6 sm:px-6">
      <p className="flex items-center gap-2 font-medium text-ink"><Repeat aria-hidden className="size-5 text-accent" strokeWidth={1.75} />
        {del ? "Supprimer une tâche récurrente" : "Modifier une tâche récurrente"}</p>
      {!del && onFollowing && <p className="text-sm text-ink-2">« Et les suivantes » recrée les occurrences à venir non commencées ; celles déjà commencées ou modifiées restent telles quelles.</p>}
      {onlyThis && <p className="text-sm text-ink-2">{onlyThis}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={del ? "btn-danger" : "btn-primary"} autoFocus disabled={pending || !!onlyThis} onClick={onThis}>
          {del && <Trash2 aria-hidden />}Cette occurrence seulement
        </button>
        {onFollowing && (
          <button type="button" className={del ? "btn-danger" : "btn-primary"} disabled={pending} onClick={onFollowing}>
            {del && <Trash2 aria-hidden />}Cette occurrence et les suivantes
          </button>
        )}
        <button type="button" className="btn-ghost" onClick={onCancel}><X aria-hidden />Annuler</button>
      </div>
    </div>
  );
}
