import type { Me } from "@vaeom/shared";
import { useMutation } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, UserPlus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import { api, setCsrf } from "../api";
import { PreferencesForm } from "../components/PreferencesForm";
import { AuthShell, ErrorText, Field } from "../components/Form";
import { PasswordFields, passwordReady } from "../components/PasswordFields";

export function Register({ onDone }: { onDone: (m: Me) => void }) {
  const [f, setF] = useState({ firstName: "", lastName: "", email: "", password: "", confirm: "" });
  const [created, setCreated] = useState<Me | null>(null);
  // La session existe dès la création : le jeton CSRF sert à enregistrer le questionnaire.
  const m = useMutation({ mutationFn: api.register, onSuccess: (me) => { setCsrf(me.csrfToken); setCreated(me); } });
  const ready = f.firstName.trim() && f.lastName.trim() && passwordReady(f.password, f.confirm);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    m.mutate({ firstName: f.firstName, lastName: f.lastName, email: f.email, password: f.password });
  };

  if (created) {
    return (
      <AuthShell wide title="Compte créé" intro={`Bienvenue, ${created.displayName}.`}>
        <div className="card space-y-2">
          <p className="text-ink-2">Votre identifiant de connexion</p>
          <p className="font-display text-2xl text-ink">{created.username}</p>
          {f.email && <p className="text-sm text-ink-2">Vous pouvez aussi vous connecter avec {f.email.toLowerCase()}.</p>}
        </div>
        <section className="card space-y-3" aria-labelledby="h-perso">
          <div>
            <h2 id="h-perso">Personnaliser l'affichage</h2>
            <p className="text-sm text-ink-2">Facultatif : trois réponses pour un agenda à votre image. Modifiable à tout moment dans Compte.</p>
          </div>
          <PreferencesForm submitLabel="Enregistrer et commencer" onSaved={() => onDone(created)}
            extra={<button type="button" className="btn-ghost" onClick={() => onDone(created)}>Passer<ArrowRight aria-hidden /></button>} />
        </section>
      </AuthShell>
    );
  }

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
