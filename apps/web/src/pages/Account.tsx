import { useMutation } from "@tanstack/react-query";
import { Check, Save } from "lucide-react";
import { type FormEvent, useState } from "react";
import { api } from "../api";
import { ErrorText, Field, PageHeader } from "../components/Form";
import { PasswordFields, passwordReady } from "../components/PasswordFields";

export function Account() {
  const empty = { current: "", next: "", confirm: "" };
  const [f, setF] = useState(empty);
  const m = useMutation({ mutationFn: api.changePassword, onSuccess: () => setF(empty) });
  const ready = f.current.length > 0 && passwordReady(f.next, f.confirm);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ready) m.mutate({ current: f.current, next: f.next });
  };
  return (
    <>
      <PageHeader title="Compte" intro="Changer de mot de passe ferme vos autres sessions ouvertes." />
      <form className="card max-w-md space-y-4" onSubmit={submit} noValidate>
        <h2>Mot de passe</h2>
        <Field label="Mot de passe actuel" type="password" autoComplete="current-password" required value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} />
        <PasswordFields label="Nouveau mot de passe" value={f.next} confirm={f.confirm} onChange={(next) => setF({ ...f, next })} onConfirm={(confirm) => setF({ ...f, confirm })} />
        <ErrorText error={m.error} />
        {m.isSuccess && (
          <p role="status" className="flex items-center gap-2 text-sm text-ok"><Check aria-hidden className="size-4" strokeWidth={2} />Mot de passe changé, autres sessions fermées</p>
        )}
        <button className="btn-primary" disabled={!ready || m.isPending}><Save aria-hidden />Enregistrer</button>
      </form>
    </>
  );
}
