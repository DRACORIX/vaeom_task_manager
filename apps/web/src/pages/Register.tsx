import { ISO_DAYS, type Me, type Preferences } from "@vaeom/shared";
import { useMutation } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Check, SkipForward, UserPlus } from "lucide-react";
import { type FormEvent, useRef, useState } from "react";
import { Link } from "react-router";
import { api, setCsrf } from "../api";
import { AuthShell, ErrorText, Field } from "../components/Form";
import { MiniAgenda } from "../components/MiniAgenda";
import { PasswordFields, passwordReady } from "../components/PasswordFields";
import { usePrefs } from "../lib/prefs";

export function Register({ onDone }: { onDone: (m: Me) => void }) {
  const [f, setF] = useState({ firstName: "", lastName: "", email: "", password: "", confirm: "" });
  const [created, setCreated] = useState<Me | null>(null);
  // La session existe dès la création : le jeton CSRF sert à enregistrer les réglages de l'assistant.
  const m = useMutation({ mutationFn: api.register, onSuccess: (me) => { setCsrf(me.csrfToken); setCreated(me); } });
  const ready = f.firstName.trim() && f.lastName.trim() && passwordReady(f.password, f.confirm);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    m.mutate({ firstName: f.firstName, lastName: f.lastName, email: f.email, password: f.password });
  };

  if (created) return <Welcome me={created} email={f.email} onDone={() => onDone(created)} />;

  return (
    <AuthShell
      title="Créer un compte"
      intro="Quatre informations, et c'est prêt."
      footer={<Link to="/" className="inline-flex items-center gap-1.5 font-medium text-accent underline-offset-4 hover:underline"><ArrowLeft aria-hidden className="size-4" strokeWidth={1.5} />J'ai déjà un compte</Link>}
    >
      <form className="space-y-4" onSubmit={submit} noValidate>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Prénom" autoComplete="given-name" required maxLength={60} value={f.firstName} onChange={(e) => setF({ ...f, firstName: e.target.value })} />
          <Field label="Nom" autoComplete="family-name" required maxLength={60} value={f.lastName} onChange={(e) => setF({ ...f, lastName: e.target.value })} />
        </div>
        <Field label="E-mail" hint="(facultatif)" type="email" autoComplete="email" maxLength={254} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        <PasswordFields value={f.password} confirm={f.confirm} onChange={(password) => setF({ ...f, password })} onConfirm={(confirm) => setF({ ...f, confirm })} />
        <ErrorText error={m.error} />
        <button className="btn-primary w-full" disabled={!ready || m.isPending}><UserPlus aria-hidden />Créer mon compte</button>
      </form>
    </AuthShell>
  );
}

type Draft = Pick<Preferences, "dayStart" | "dayEnd" | "nonWorkingDays" | "firstDayOfWeek" | "workdaysOnly" | "workHoursOnly">;
const STEPS = ["Journée type", "Affichage", "C'est prêt"] as const;
const hm = (t: string) => t.replace(":", " h ");

/**
 * Assistant de premier réglage (3 étapes). Un seul enregistrement, à « Terminer » ; « Passer » garde les valeurs par défaut.
 * La mutation vit ICI (composant stable) et le brouillon dans <Steps>, jamais recréé par la mise à jour optimiste des
 * préférences : le rappel de réussite arrive donc au premier clic (bogue corrigé en v0.16.0, à ne pas réintroduire).
 */
export function Welcome({ me, email, onDone }: { me: Me; email: string; onDone: () => void }) {
  const { prefs, ready, save, saving, error } = usePrefs();
  const finish = (d: Draft) => {
    if (saving) return; // double clic : un seul envoi
    save({ ...d, onboarded: true }, { onSuccess: onDone });
  };
  return (
    <AuthShell wide title="Compte créé" intro={`Bienvenue, ${me.displayName}. Trois réglages rapides pour un agenda à votre image.`}>
      <div className="card flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-sm text-ink-2">Votre identifiant de connexion</span>
        <span className="font-display text-xl text-ink">{me.username}</span>
        {/* Adresse déjà utilisée par un autre compte : non enregistrée, sans que la réponse le dise (S-25). */}
        {email && <span className="w-full text-sm text-ink-2">Si l'adresse {email.toLowerCase()} n'était pas déjà associée à un autre compte, vous pouvez aussi vous connecter avec elle : vérifiez-la dans Compte.</span>}
      </div>
      {ready ? <Steps initial={prefs} saving={saving} error={error} onFinish={finish} onSkip={onDone} /> : <p className="text-sm text-ink-3">Chargement…</p>}
    </AuthShell>
  );
}

function Steps({ initial, saving, error, onFinish, onSkip }: { initial: Preferences; saving: boolean; error: unknown; onFinish: (d: Draft) => void; onSkip: () => void }) {
  const [step, setStepState] = useState(0);
  // Double clic sur « Suivant » : le second clic tomberait sur « Terminer » (même place). Ignoré juste après un changement d'étape.
  const changedAt = useRef(0);
  const setStep = (n: number) => { changedAt.current = performance.now(); setStepState(n); };
  const [d, setD] = useState<Draft>({
    dayStart: initial.dayStart, dayEnd: initial.dayEnd, nonWorkingDays: initial.nonWorkingDays,
    firstDayOfWeek: initial.firstDayOfWeek, workdaysOnly: initial.workdaysOnly, workHoursOnly: initial.workHoursOnly,
  });
  const set = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));
  const problem = d.dayEnd <= d.dayStart ? "La fin de journée doit être après le début" : null;
  const last = step === STEPS.length - 1;
  const next = (e: FormEvent) => {
    e.preventDefault();
    if (problem || performance.now() - changedAt.current < 400) return;
    if (last) onFinish(d);
    else setStep(step + 1);
  };
  const toggleDay = (day: number, off: boolean) => set({ nonWorkingDays: off ? [...d.nonWorkingDays, day].sort((a, b) => a - b) : d.nonWorkingDays.filter((x) => x !== day) });
  const workDays = ISO_DAYS.filter((x) => !d.nonWorkingDays.includes(x.id)).map((x) => x.label.toLowerCase());

  return (
    <form className="card space-y-5" onSubmit={next} noValidate aria-labelledby="h-step">
      <ol className="flex flex-wrap gap-x-4 gap-y-1 text-sm" aria-label="Étapes">
        {STEPS.map((s, i) => (
          <li key={s} aria-current={i === step ? "step" : undefined} className={`flex items-center gap-1.5 ${i === step ? "font-medium text-ink" : "text-ink-3"}`}>
            <span aria-hidden className={`grid size-5 place-items-center rounded-full text-xs ${i < step ? "bg-ok text-on-accent" : i === step ? "bg-accent text-on-accent" : "bg-surface-2"}`}>{i < step ? <Check className="size-3" strokeWidth={3} /> : i + 1}</span>
            {s}
          </li>
        ))}
      </ol>
      <p className="sr-only" aria-live="polite">Étape {step + 1} sur {STEPS.length} : {STEPS[step]}</p>

      {step === 0 && (
        <section className="space-y-3">
          <h2 id="h-step">Votre journée type</h2>
          <p className="text-ink-2">Les heures où vous travaillez d'habitude. Elles servent de repère : le tableau de bord calcule le <strong className="font-medium text-ink">temps prévu</strong> sur cette plage, et l'agenda la surligne (ou n'affiche qu'elle, si vous le choisissez à l'étape suivante).</p>
          <div className="grid grid-cols-2 gap-3 sm:w-80">
            <Field label="Début" type="time" step={900} value={d.dayStart} onChange={(e) => e.target.value && set({ dayStart: e.target.value })} />
            <Field label="Fin" type="time" step={900} value={d.dayEnd} onChange={(e) => e.target.value && set({ dayEnd: e.target.value })} />
          </div>
          <p className="rounded-lg bg-surface-2/60 px-3 py-2 text-sm text-ink-2">
            <span className="font-medium text-ink">Exemple :</span> journée de 8 h 30 à 17 h 30 et trois tâches de 2 heures prévues aujourd'hui : le tableau de bord indique 6 h prévues sur 9 h disponibles. Vous voyez d'un coup d'œil s'il reste de la place.
          </p>
        </section>
      )}

      {step === 1 && (
        <section className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,18rem)]">
          <div className="space-y-4">
            <h2 id="h-step">Affichage de l'agenda</h2>
            <fieldset className="space-y-2">
              <legend className="label">Jours non travaillés</legend>
              <div className="grid grid-cols-4 gap-x-3 gap-y-2 sm:grid-cols-7">
                {ISO_DAYS.map((x) => {
                  const off = d.nonWorkingDays.includes(x.id);
                  const lastDay = !off && d.nonWorkingDays.length >= 6; // au moins un jour travaillé (le serveur le refuse aussi)
                  return (
                    <label key={x.id} className={`flex items-center gap-1.5 text-sm ${lastDay ? "text-ink-3" : "text-ink"}`} title={lastDay ? "Gardez au moins un jour travaillé" : x.label}>
                      <input type="checkbox" className="size-4 accent-accent" checked={off} disabled={lastDay} onChange={(e) => toggleDay(x.id, e.target.checked)} aria-label={x.label} />{x.short}
                    </label>
                  );
                })}
              </div>
              <p className="text-sm text-ink-3">Ex. samedi et dimanche, ou vendredi et samedi : grisés dans l'agenda.</p>
            </fieldset>
            <label className="flex flex-wrap items-center gap-2 text-sm text-ink-2">
              La semaine commence le
              <select className="input h-9 w-auto" value={d.firstDayOfWeek} onChange={(e) => set({ firstDayOfWeek: Number(e.target.value) })}>
                {ISO_DAYS.map((x) => <option key={x.id} value={x.id}>{x.label.toLowerCase()}</option>)}
              </select>
            </label>
            <Toggle checked={d.workHoursOnly} onChange={(v) => set({ workHoursOnly: v })} label="Seulement mes heures habituelles"
              hint={`vues Semaine et Jour : de ${hm(d.dayStart)} à ${hm(d.dayEnd)}, sans les heures vides`} />
            <Toggle checked={d.workdaysOnly} onChange={(v) => set({ workdaysOnly: v })} label="Jours ouvrables seulement"
              hint="les jours non travaillés disparaissent de l'agenda et du tableau de bord" />
          </div>
          <div className="space-y-1.5 lg:pt-9">
            <p className="text-sm font-medium text-ink-2">Aperçu d'une semaine</p>
            <MiniAgenda {...d} />
          </div>
        </section>
      )}

      {step === 2 && (
        <section className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,18rem)]">
          <div className="space-y-3">
            <h2 id="h-step">C'est prêt</h2>
            <ul className="space-y-1.5 text-ink-2">
              <li>Journée type : <span className="text-ink">{hm(d.dayStart)} – {hm(d.dayEnd)}</span></li>
              <li>Jours travaillés : <span className="text-ink">{workDays.join(", ")}</span></li>
              <li>Semaine commençant le <span className="text-ink">{ISO_DAYS[d.firstDayOfWeek - 1]!.label.toLowerCase()}</span></li>
              <li>{d.workHoursOnly ? "Agenda limité à vos heures habituelles" : "Agenda sur toute la journée"} · {d.workdaysOnly ? "jours ouvrables seulement" : "jours non travaillés grisés"}</li>
            </ul>
            <p className="text-sm text-ink-3">Tout reste modifiable à tout moment dans Compte.</p>
          </div>
          <MiniAgenda {...d} />
        </section>
      )}

      {problem && <ErrorText error={new Error(problem)} />}
      <ErrorText error={error} />
      <div className="flex flex-wrap items-center gap-2 border-t hairline pt-4">
        {step > 0 && <button type="button" className="btn-ghost" onClick={() => setStep(step - 1)} disabled={saving}><ArrowLeft aria-hidden />Précédent</button>}
        <button className="btn-primary" disabled={!!problem || saving}>
          {last ? <><Check aria-hidden />{saving ? "Enregistrement…" : "Terminer"}</> : <>Suivant<ArrowRight aria-hidden /></>}
        </button>
        <button type="button" className="btn-ghost ml-auto" onClick={onSkip} disabled={saving} title="Garder les réglages par défaut"><SkipForward aria-hidden />Passer</button>
      </div>
      {!last && <p className="text-sm text-ink-3">« Passer » garde les réglages par défaut. Modifiable à tout moment dans Compte.</p>}
    </form>
  );
}

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <label className="flex items-start gap-2.5">
      <input type="checkbox" className="mt-1 size-4 accent-accent" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span><span className="block text-ink">{label}</span><span className="block text-sm text-ink-3">{hint}</span></span>
    </label>
  );
}
