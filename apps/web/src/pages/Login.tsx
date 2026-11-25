import type { Me } from "@vaeom/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Clock3, LogIn } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import { api } from "../api";
import { AuthShell, ErrorText, Field } from "../components/Form";

export function Login({ onDone, expired = false }: { onDone: (m: Me) => void; expired?: boolean }) {
  const [f, setF] = useState({ username: "", password: "" });
  const m = useMutation({ mutationFn: api.login, onSuccess: onDone });
  const reg = useQuery({ queryKey: ["registration"], queryFn: api.registration });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    m.mutate(f);
  };
  return (
    <AuthShell
      title="Connexion"
      intro="Identifiant ou adresse e-mail, puis mot de passe."
      footer={
        reg.data?.open ? (
          <p>Pas encore de compte ? <Link to="/inscription" className="font-medium text-accent underline-offset-4 hover:underline">Créer un compte</Link></p>
        ) : (
          <p>Pas encore de compte ? Demandez-le à un administrateur.</p>
        )
      }
    >
      {expired && (
        <p role="status" className="flex items-start gap-2 rounded-lg border hairline bg-accent-soft/50 px-3 py-2.5 text-sm text-ink">
          <Clock3 aria-hidden className="mt-0.5 size-4 shrink-0 text-accent" strokeWidth={1.75} />
          Votre session a expiré (inactivité ou durée maximale). Reconnectez-vous pour continuer.
        </p>
      )}
      <form className="space-y-4" onSubmit={submit}>
        <Field label="Identifiant ou e-mail" autoComplete="username" required value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} />
        <Field label="Mot de passe" type="password" autoComplete="current-password" required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
        <ErrorText error={m.error} />
        <button className="btn-primary w-full" disabled={m.isPending}><LogIn aria-hidden />Se connecter</button>
      </form>
      {/* Seulement tant que l'admin local ne s'est jamais connecté (calculé par le serveur). */}
      {reg.data?.firstAccess && (
        <p className="text-sm text-ink-3">
          Administrateur, premier accès : identifiant et mot de passe affichés à l'installation (commande <code>premier-acces</code>).
        </p>
      )}
    </AuthShell>
  );
}
