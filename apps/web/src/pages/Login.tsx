import type { Me } from "@vaeom/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, Clock3, LogIn, ShieldCheck } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import { api, needsCode } from "../api";
import { AuthShell, ErrorText, Field } from "../components/Form";

export function Login({ onDone, expired = false }: { onDone: (m: Me) => void; expired?: boolean }) {
  const [f, setF] = useState({ username: "", password: "" });
  // Double authentification : le serveur n'ouvre la session qu'après le code (ticket valable 5 minutes, en mémoire).
  const [ticket, setTicket] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: api.login,
    onSuccess: (r) => {
      if (needsCode(r)) {
        setTicket(r.ticket);
        setF((x) => ({ ...x, password: "" }));
      } else onDone(r);
    },
  });
  const reg = useQuery({ queryKey: ["registration"], queryFn: api.registration });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    m.mutate(f);
  };
  if (ticket) return <CodeStep ticket={ticket} onDone={onDone} onBack={() => { setTicket(null); m.reset(); }} />;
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

/** Seconde étape : code à 6 chiffres de l'application d'authentification, ou un code de secours. */
function CodeStep({ ticket, onDone, onBack }: { ticket: string; onDone: (m: Me) => void; onBack: () => void }) {
  const [code, setCode] = useState("");
  const m = useMutation({ mutationFn: api.loginCode, onSuccess: onDone });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (code.trim()) m.mutate({ ticket, code: code.trim() });
  };
  // Étape expirée ou trop de codes faux : le serveur l'a oubliée, il faut redonner le mot de passe.
  const restart = m.error instanceof Error && /reconnectez-vous/.test(m.error.message);
  return (
    <AuthShell title="Double authentification" intro="Saisissez le code à 6 chiffres affiché par votre application d'authentification. Téléphone perdu : un code de secours fonctionne aussi.">
      <form className="space-y-4" onSubmit={submit} noValidate>
        <Field label="Code" autoComplete="one-time-code" inputMode="text" autoFocus required maxLength={40} value={code} onChange={(e) => setCode(e.target.value)} />
        <ErrorText error={m.error} />
        {!restart && <button className="btn-primary w-full" disabled={m.isPending || !code.trim()}><ShieldCheck aria-hidden />Valider</button>}
      </form>
      <button className="btn-ghost w-full" onClick={onBack}><ArrowLeft aria-hidden />{restart ? "Recommencer la connexion" : "Annuler"}</button>
    </AuthShell>
  );
}
