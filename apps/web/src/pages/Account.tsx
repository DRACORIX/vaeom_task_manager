import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Palette, Save, Download } from "lucide-react";
import { SecurityCard, SessionsCard } from "../components/AccountSecurity";
import { type Profile, THEMES } from "@vaeom/shared";
import { usePrefs } from "../lib/prefs";
import { applyTheme } from "../lib/theme";
import { type FormEvent, useState } from "react";
import { api, setCsrf } from "../api";
import { useToast } from "../components/Toast";
import { downloadJson, exportName } from "../lib/download";
import { ErrorText, Field, PageHeader } from "../components/Form";
import { PasswordFields, passwordReady } from "../components/PasswordFields";
import { PreferencesForm } from "../components/PreferencesForm";
import { AvatarCard } from "../components/Avatar";

export function Account() {
  return (
    <>
      <PageHeader title="Compte" intro="Vos informations, votre mot de passe et vos réglages d'affichage." />
      <div className="grid max-w-5xl items-start gap-5 lg:grid-cols-2">
        <ProfileCard />
        <AvatarCard />
        <PasswordCard />
        <SecurityCard />
        <SessionsCard />
        <section className="card space-y-3 lg:col-span-2" aria-labelledby="h-affichage">
          <h2 id="h-affichage">Affichage</h2>
          <PreferencesForm full />
        </section>
        <ExportCard />
        <ThemeCard />
      </div>
    </>
  );
}

function ProfileCard() {
  const q = useQuery({ queryKey: ["profile"], queryFn: api.profile });
  if (!q.data) return <div className="card"><ErrorText error={q.error} />{q.isLoading && <p className="text-ink-3">Chargement…</p>}</div>;
  return <ProfileForm key={JSON.stringify(q.data)} profile={q.data} />;
}

function ProfileForm({ profile }: { profile: Profile }) {
  const qc = useQueryClient();
  const q = { data: profile, error: null };
  const [f, setF] = useState({ firstName: profile.firstName, lastName: profile.lastName, email: profile.email ?? "" });
  // Changer d'adresse e-mail (elle sert à se connecter) : mot de passe actuel, et code si la double authentification est
  // active. Le serveur l'exige ; ces champs n'apparaissent que si l'adresse change.
  const [proof, setProof] = useState({ currentPassword: "", code: "" });
  const sec = useQuery({ queryKey: ["securite"], queryFn: api.accountSecurity });
  const emailChanged = f.email.trim().toLowerCase() !== (profile.email ?? "");
  const m = useMutation({
    mutationFn: () => api.saveProfile({ ...f, ...(emailChanged ? { currentPassword: proof.currentPassword, ...(sec.data?.totp ? { code: proof.code } : {}) } : {}) }),
    onSuccess: (p) => {
      setProof({ currentPassword: "", code: "" });
      qc.setQueryData(["profile"], p);
      qc.invalidateQueries({ queryKey: ["me"] });
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (f.firstName.trim() && f.lastName.trim()) m.mutate();
  };
  const changed = !!q.data && (f.firstName !== q.data.firstName || f.lastName !== q.data.lastName || f.email !== (q.data.email ?? ""));
  return (
    <form className="card space-y-4" onSubmit={submit} noValidate>
      <h2>Profil</h2>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Prénom" required maxLength={60} value={f.firstName} onChange={(e) => setF({ ...f, firstName: e.target.value })} />
        <Field label="Nom" required maxLength={60} value={f.lastName} onChange={(e) => setF({ ...f, lastName: e.target.value })} />
      </div>
      <Field label="E-mail" hint="(facultatif, permet de se connecter avec)" type="email" maxLength={254} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
      {emailChanged && (
        <div className="space-y-3 rounded-lg border hairline bg-field p-3">
          <p className="text-sm text-ink-2">L'adresse e-mail sert à vous connecter : confirmez qu'il s'agit bien de vous.</p>
          <Field label="Mot de passe actuel" type="password" autoComplete="current-password" required maxLength={128} value={proof.currentPassword} onChange={(e) => setProof({ ...proof, currentPassword: e.target.value })} />
          {sec.data?.totp && <Field label="Code de double authentification" autoComplete="one-time-code" required maxLength={40} value={proof.code} onChange={(e) => setProof({ ...proof, code: e.target.value })} />}
        </div>
      )}
      <p className="text-sm text-ink-3">Identifiant de connexion : <span className="text-ink-2">{q.data?.username}</span> (il ne change pas).</p>
      <ErrorText error={q.error ?? m.error} />
      {m.isSuccess && !changed && <p role="status" className="flex items-center gap-2 text-sm text-ok"><Check aria-hidden className="size-4" strokeWidth={2} />Profil enregistré</p>}
      <button className="btn-primary" disabled={!changed || m.isPending || !f.firstName.trim() || !f.lastName.trim() || (emailChanged && (!proof.currentPassword || (!!sec.data?.totp && !proof.code.trim())))}><Save aria-hidden />Enregistrer</button>
    </form>
  );
}

function PasswordCard() {
  const empty = { current: "", next: "", confirm: "" };
  const [f, setF] = useState(empty);
  const qc = useQueryClient();
  // Le serveur ferme TOUTES les sessions et en ouvre une nouvelle : nouveau jeton CSRF à utiliser dès maintenant.
  const m = useMutation({
    mutationFn: api.changePassword,
    onSuccess: (r) => {
      setCsrf(r.csrfToken);
      setF(empty);
      qc.invalidateQueries({ queryKey: ["me"] });
      qc.invalidateQueries({ queryKey: ["sessions"] });
    },
  });
  const ready = f.current.length > 0 && passwordReady(f.next, f.confirm);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ready) m.mutate({ current: f.current, next: f.next });
  };
  return (
    <form className="card space-y-4" onSubmit={submit} noValidate>
      <h2>Mot de passe</h2>
      <Field label="Mot de passe actuel" type="password" autoComplete="current-password" required value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} />
      <PasswordFields label="Nouveau mot de passe" value={f.next} confirm={f.confirm} onChange={(next) => setF({ ...f, next })} onConfirm={(confirm) => setF({ ...f, confirm })} />
      <ErrorText error={m.error} />
      {m.isSuccess && <p role="status" className="flex items-center gap-2 text-sm text-ok"><Check aria-hidden className="size-4" strokeWidth={2} />Mot de passe changé, autres sessions fermées</p>}
      <p className="text-sm text-ink-3">Changer de mot de passe ferme vos autres sessions ouvertes. Les mots de passe courants et ceux qui contiennent votre nom ou votre identifiant sont refusés.</p>
      <button className="btn-primary" disabled={!ready || m.isPending}><Save aria-hidden />Enregistrer</button>
    </form>
  );
}

/** Export RGPD : toutes mes données, en un fichier JSON, produit par le serveur. */
function ExportCard() {
  const toast = useToast();
  const m = useMutation({
    mutationFn: api.exportMe,
    onSuccess: (data) => {
      downloadJson(data, exportName((data as { profile: { username: string } }).profile.username));
      toast({ message: "Export prêt : fichier enregistré dans vos téléchargements" });
    },
  });
  return (
    <section className="card space-y-3 lg:col-span-2" aria-labelledby="h-export">
      <h2 id="h-export" className="flex items-center gap-2"><Download aria-hidden className="size-5 text-ink-2" strokeWidth={1.5} />Mes données</h2>
      <p className="text-sm text-ink-2">Téléchargez tout ce que Vaeom conserve sur vous : profil, préférences, étiquettes, tâches (avec rappels), absences, demandes de support. Format JSON, lisible par d'autres outils.</p>
      <ErrorText error={m.error} />
      <button className="btn-secondary" disabled={m.isPending} onClick={() => m.mutate()}><Download aria-hidden />{m.isPending ? "Préparation…" : "Exporter mes données"}</button>
    </section>
  );
}

/** Thème : aperçu immédiat ; « enregistré » seulement quand le serveur a confirmé (sinon retour au thème précédent). */
function ThemeCard() {
  const { prefs, save, error } = usePrefs();
  const toast = useToast();
  const choose = (id: (typeof THEMES)[number]["id"]) => {
    const prev = prefs.theme;
    applyTheme(id);
    save({ theme: id }, {
      onSuccess: (p) => { applyTheme(p.theme); toast({ message: p.theme === id ? `Thème « ${THEMES.find((t) => t.id === id)!.label} » enregistré` : "Le serveur n'a pas enregistré le thème" }); },
      onError: () => applyTheme(prev),
    });
  };
  return (
    <section className="card space-y-3 lg:col-span-2" aria-labelledby="h-theme">
      <h2 id="h-theme" className="flex items-center gap-2"><Palette aria-hidden className="size-5 text-ink-2" strokeWidth={1.5} />Thème</h2>
      <div role="radiogroup" aria-labelledby="h-theme" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {THEMES.map((t) => {
          const on = prefs.theme === t.id;
          return (
            <button key={t.id} type="button" role="radio" aria-checked={on} onClick={() => !on && choose(t.id)}
              className={`flex items-center gap-3 rounded-lg border p-3 text-left transition-colors duration-200 ${on ? "border-accent bg-accent-soft/40" : "hairline hover:bg-surface-2"}`}>
              <span aria-hidden className="flex h-10 w-14 shrink-0 overflow-hidden rounded-md border hairline">
                {t.swatch.map((c) => <span key={c} className="flex-1" style={{ background: c }} />)}
              </span>
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 font-medium">{t.label}{on && <Check aria-hidden className="size-4 text-accent" />}</span>
                <span className="block text-sm text-ink-3">{t.hint}</span>
              </span>
            </button>
          );
        })}
      </div>
      <p className="text-sm text-ink-3">Le thème vous suit sur tous vos appareils. Tous respectent les contrastes de lisibilité (WCAG AA).</p>
      <ErrorText error={error} />
    </section>
  );
}
