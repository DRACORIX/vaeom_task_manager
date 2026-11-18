import type { Me } from "@vaeom/shared";
import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { api } from "../api";
import { AuthCard, ErrorText, Field } from "../components/Form";

export function Setup({ onDone }: { onDone: (m: Me) => void }) {
  const [f, setF] = useState({ setupToken: "", username: "", password: "", confirm: "" });
  const [local, setLocal] = useState<Error | null>(null);
  const m = useMutation({ mutationFn: api.setup, onSuccess: onDone });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (f.password !== f.confirm) return setLocal(new Error("Les mots de passe diffèrent."));
    setLocal(null);
    m.mutate({ setupToken: f.setupToken, username: f.username, password: f.password });
  };
  return (
    <AuthCard title="Installation : compte administrateur">
      <p className="text-sm text-zinc-500">Le jeton d'installation est dans le fichier <code>.env</code> du serveur (<code>SETUP_TOKEN</code>).</p>
      <form className="space-y-3" onSubmit={submit}>
        <Field label="Jeton d'installation" type="password" autoComplete="off" required value={f.setupToken} onChange={(e) => setF({ ...f, setupToken: e.target.value })} />
        <Field label="Identifiant" autoComplete="username" required minLength={3} maxLength={64} pattern="[a-zA-Z0-9._-]+" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} />
        <Field label="Mot de passe (12 caractères minimum)" type="password" autoComplete="new-password" required minLength={12} maxLength={128} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
        <Field label="Confirmation" type="password" autoComplete="new-password" required value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} />
        <ErrorText error={local ?? m.error} />
        <button className="btn-primary w-full" disabled={m.isPending}>Créer le compte</button>
      </form>
    </AuthCard>
  );
}
