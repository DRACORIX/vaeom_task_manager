import type { Me } from "@vaeom/shared";
import { useMutation } from "@tanstack/react-query";
import { LogOut, Save } from "lucide-react";
import { type FormEvent, useState } from "react";
import { api } from "../api";
import { AuthShell, ErrorText, Field } from "../components/Form";
import { PasswordFields, passwordReady } from "../components/PasswordFields";

/**
 * Mot de passe temporaire (donné par un administrateur) : à remplacer avant tout le reste.
 * Le serveur refuse les autres routes tant que ce n'est pas fait ; cet écran n'est que l'affichage de cette règle.
 */
export function ForcePassword({ me, onDone, onLogout }: { me: Me; onDone: () => void; onLogout: () => void }) {
  const [f, setF] = useState({ current: "", next: "", confirm: "" });
  const m = useMutation({ mutationFn: api.changePassword, onSuccess: onDone });
  const out = useMutation({ mutationFn: api.logout, onSuccess: onLogout });
  const ready = f.current.length > 0 && passwordReady(f.next, f.confirm) && f.next !== f.current;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ready) m.mutate({ current: f.current, next: f.next });
  };
  return (
    <AuthShell title="Choisissez votre mot de passe" intro={`Bonjour ${me.displayName}. Le mot de passe reçu est temporaire : remplacez-le pour accéder à Vaeom.`}>
      <form className="space-y-4" onSubmit={submit} noValidate>
        <Field label="Mot de passe temporaire" type="password" autoComplete="current-password" required value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} />
        <PasswordFields label="Nouveau mot de passe" value={f.next} confirm={f.confirm} onChange={(next) => setF({ ...f, next })} onConfirm={(confirm) => setF({ ...f, confirm })} />
        {f.next && f.next === f.current && <p className="text-sm text-danger">Le nouveau mot de passe doit être différent du temporaire.</p>}
        <ErrorText error={m.error ?? out.error} />
        <button className="btn-primary w-full" disabled={!ready || m.isPending} title={ready ? undefined : "Remplissez les trois champs : le nouveau mot de passe doit respecter les règles"}>
          <Save aria-hidden />Enregistrer et continuer
        </button>
      </form>
      <button className="btn-ghost w-full" disabled={out.isPending} onClick={() => out.mutate()}><LogOut aria-hidden />Se déconnecter</button>
    </AuthShell>
  );
}
