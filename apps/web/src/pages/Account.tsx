import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { api } from "../api";
import { ErrorText, Field } from "../components/Form";

export function Account() {
  const [f, setF] = useState({ current: "", next: "", confirm: "" });
  const [local, setLocal] = useState<Error | null>(null);
  const m = useMutation({ mutationFn: api.changePassword, onSuccess: () => setF({ current: "", next: "", confirm: "" }) });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (f.next !== f.confirm) return setLocal(new Error("Les mots de passe diffèrent."));
    setLocal(null);
    m.mutate({ current: f.current, next: f.next });
  };
  return (
    <div className="max-w-sm space-y-4">
      <h1 className="text-lg font-semibold">Changer de mot de passe</h1>
      <form className="card space-y-3" onSubmit={submit}>
        <Field label="Mot de passe actuel" type="password" autoComplete="current-password" required value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} />
        <Field label="Nouveau (12 caractères minimum)" type="password" autoComplete="new-password" required minLength={12} maxLength={128} value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} />
        <Field label="Confirmation" type="password" autoComplete="new-password" required value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} />
        <ErrorText error={local ?? m.error} />
        {m.isSuccess && <p role="status" className="text-sm text-green-700 dark:text-green-400">Mot de passe changé, autres sessions fermées.</p>}
        <button className="btn-primary" disabled={m.isPending}>Enregistrer</button>
      </form>
    </div>
  );
}
