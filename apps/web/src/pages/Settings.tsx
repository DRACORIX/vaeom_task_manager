import { type HolidayConfig, legalHolidays } from "@vaeom/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Plus, Save, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { api } from "../api";
import { ErrorText, Field, PageHeader } from "../components/Form";

const fmt = (d: string) => new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "short", day: "numeric", month: "long", year: "numeric" }).format(new Date(`${d}T00:00:00Z`));

export function Settings() {
  return (
    <>
      <PageHeader title="Paramètres" intro="Réglages communs à toute l'installation." />
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Holidays />
        <Timezone />
      </div>
    </>
  );
}

function Holidays() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["holiday-config"], queryFn: api.holidayConfig });
  const [draft, setDraft] = useState<HolidayConfig | null>(null);
  const cfg = draft ?? q.data?.config;
  const saveM = useMutation({
    mutationFn: (c: HolidayConfig) => api.saveHolidayConfig(c),
    onSuccess: (r) => {
      qc.setQueryData(["holiday-config"], { ...q.data!, config: r.config });
      qc.invalidateQueries({ queryKey: ["holidays"] });
      setDraft(null);
    },
  });
  const [custom, setCustom] = useState({ date: "", label: "" });
  if (!cfg) return <div className="card"><ErrorText error={q.error} /></div>;
  const year = new Date().getUTCFullYear();
  const legal = legalHolidays(year, { country: cfg.country, alsaceMoselle: cfg.alsaceMoselle });
  const edit = (c: Partial<HolidayConfig>) => setDraft({ ...cfg, ...c });
  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!custom.date || !custom.label.trim() || cfg.custom.some((c) => c.date === custom.date)) return;
    edit({ custom: [...cfg.custom, { date: custom.date, label: custom.label.trim() }].sort((a, b) => a.date.localeCompare(b.date)) });
    setCustom({ date: "", label: "" });
  };

  return (
    <section className="card space-y-5" aria-labelledby="h-feries">
      <div>
        <h2 id="h-feries">Jours fériés</h2>
        <p className="text-sm text-ink-2">Affichés dans l'agenda de tout le monde. Décochez ceux que l'entreprise travaille, ajoutez ses jours de fermeture.</p>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-3">
        <label className="flex items-center gap-2">
          <span className="text-ink-2">Pays</span>
          <select className="input w-auto" value={cfg.country} onChange={(e) => edit({ country: e.target.value as HolidayConfig["country"] })}>
            <option value="FR">France</option>
            <option value="aucun">Aucun (jours personnalisés seulement)</option>
          </select>
        </label>
        {cfg.country === "FR" && (
          <label className="flex items-center gap-2">
            <input type="checkbox" className="size-4 accent-accent" checked={cfg.alsaceMoselle} onChange={(e) => edit({ alsaceMoselle: e.target.checked })} />
            Alsace-Moselle (Vendredi saint, Saint-Étienne)
          </label>
        )}
      </div>
      {legal.length > 0 && (
        <fieldset>
          <legend className="label">Jours légaux {year}</legend>
          <ul className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
            {legal.map((h) => (
              <li key={h.id}>
                <label className="flex items-center gap-2 rounded-md px-1 py-1 hover:bg-surface-2/50">
                  <input type="checkbox" className="size-4 accent-accent" checked={!cfg.disabled.includes(h.id)}
                    onChange={(e) => edit({ disabled: e.target.checked ? cfg.disabled.filter((x) => x !== h.id) : [...cfg.disabled, h.id] })} />
                  <span className="flex-1">{h.label}</span>
                  <span className="meta">{fmt(h.date)}</span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      )}
      <div>
        <h3 className="label">Jours de l'entreprise (ponts, fermetures)</h3>
        <ul className="mb-3 space-y-1">
          {cfg.custom.map((c) => (
            <li key={c.date} className="flex items-center gap-3 rounded-md px-1 py-1 hover:bg-surface-2/50">
              <span className="flex-1">{c.label}</span>
              <span className="meta">{fmt(c.date)}</span>
              <button className="btn-icon hover:text-danger" aria-label={`Retirer ${c.label}`} title="Retirer" onClick={() => edit({ custom: cfg.custom.filter((x) => x.date !== c.date) })}><Trash2 aria-hidden /></button>
            </li>
          ))}
          {cfg.custom.length === 0 && <li className="text-sm text-ink-3">Aucun jour personnalisé</li>}
        </ul>
        <form onSubmit={add} className="flex flex-wrap items-end gap-2">
          <div className="w-44"><Field label="Date" type="date" required value={custom.date} onChange={(e) => setCustom({ ...custom, date: e.target.value })} /></div>
          <div className="min-w-48 flex-1"><Field label="Libellé" required maxLength={80} placeholder="Pont de l'Ascension" value={custom.label} onChange={(e) => setCustom({ ...custom, label: e.target.value })} /></div>
          <button className="btn-secondary"><Plus aria-hidden />Ajouter</button>
        </form>
      </div>
      <ErrorText error={saveM.error} />
      <div className="flex items-center gap-3 border-t hairline pt-4">
        <button className="btn-primary" disabled={!draft || saveM.isPending} onClick={() => draft && saveM.mutate(draft)}><Save aria-hidden />Enregistrer</button>
        {draft && <button className="btn-ghost" onClick={() => setDraft(null)}>Annuler les changements</button>}
        {saveM.isSuccess && !draft && <span role="status" className="flex items-center gap-1.5 text-sm text-ok"><Check aria-hidden className="size-4" strokeWidth={2} />Enregistré</span>}
      </div>
    </section>
  );
}

function Timezone() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["settings"], queryFn: api.settings });
  const zones = Intl.supportedValuesOf("timeZone");
  const [tz, setTz] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: (z: string) => api.saveTimezone(z),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["settings"] });
      qc.invalidateQueries({ queryKey: ["calendar-context"] });
      qc.invalidateQueries({ queryKey: ["tasks"] });
      setTz(null);
    },
  });
  const value = tz ?? q.data?.timezone ?? "";
  return (
    <section className="card space-y-4" aria-labelledby="h-tz">
      <div>
        <h2 id="h-tz">Fuseau horaire</h2>
        <p className="text-sm text-ink-2">Celui du pays de l'installation. Les changements d'heure sont gérés : une réunion à 9 h reste à 9 h toute l'année.</p>
      </div>
      <select aria-label="Fuseau horaire" className="input" value={value} onChange={(e) => setTz(e.target.value)}>
        {zones.map((z) => <option key={z} value={z}>{z.replaceAll("_", " ")}</option>)}
      </select>
      <ErrorText error={m.error ?? q.error} />
      <button className="btn-primary" disabled={!tz || tz === q.data?.timezone || m.isPending} onClick={() => tz && m.mutate(tz)}><Save aria-hidden />Enregistrer</button>
    </section>
  );
}
