import type { Me } from "@vaeom/shared";
import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { api } from "../api";
import { AuthCard, ErrorText, Field } from "../components/Form";

export function Login({ onDone }: { onDone: (m: Me) => void }) {
  const [f, setF] = useState({ username: "", password: "" });
  const m = useMutation({ mutationFn: api.login, onSuccess: onDone });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    m.mutate(f);
  };
  return (
    <AuthCard title="Connexion">
      <form className="space-y-3" onSubmit={submit}>
        <Field label="Identifiant" autoComplete="username" required value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} />
        <Field label="Mot de passe" type="password" autoComplete="current-password" required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
        <ErrorText error={m.error} />
        <button className="btn-primary w-full" disabled={m.isPending}>Se connecter</button>
      </form>
      <p className="mt-4 text-xs text-zinc-500">
        Premier accès : identifiant et mot de passe fournis à l'installation (commande <code>premier-acces</code> sur le serveur).
      </p>
    </AuthCard>
  );
}
