import type { AdminUser, CreatedUser, Me } from "@vaeom/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Check, ChevronLeft, ChevronRight, Copy, Lock, LockOpen, RotateCcw, Search, UserPlus, X } from "lucide-react";
import { type FormEvent, useState } from "react";
import { api } from "../api";
import { ErrorText, Field, PageHeader } from "../components/Form";

const PAGE = 25;

export function Users({ me }: { me: Me }) {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const list = useQuery({
    queryKey: ["users", search, offset],
    queryFn: () => api.users(search, offset, PAGE),
    placeholderData: keepPreviousData,
  });
  const settings = useQuery({ queryKey: ["settings"], queryFn: api.settings });
  const toggle = useMutation({ mutationFn: api.saveSettings, onSuccess: (s) => qc.setQueryData(["settings"], s) });

  const [form, setForm] = useState<{ firstName: string; lastName: string; email: string } | null>(null);
  const [created, setCreated] = useState<CreatedUser | null>(null);
  const create = useMutation({
    mutationFn: api.createUser,
    onSuccess: (r) => {
      setCreated(r);
      setForm(null);
      qc.invalidateQueries({ queryKey: ["users"] });
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (form) create.mutate(form);
  };

  const total = list.data?.total ?? 0;
  return (
    <>
      <PageHeader
        title="Utilisateurs"
        intro="Les administrateurs gèrent les comptes ; ils ne voient pas les tâches des personnes."
        actions={!form && <button className="btn-primary" onClick={() => { setCreated(null); setForm({ firstName: "", lastName: "", email: "" }); }}><UserPlus aria-hidden />Nouveau compte</button>}
      />

      {form && (
        <form onSubmit={submit} className="card mb-6 max-w-3xl space-y-4">
          <h2>Nouveau compte</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Prénom" required maxLength={60} value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} />
            <Field label="Nom" required maxLength={60} value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} />
            <Field label="E-mail" hint="(facultatif)" type="email" maxLength={254} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </div>
          <p className="text-sm text-ink-2">Un identifiant prénom.nom et un mot de passe temporaire seront générés.</p>
          <ErrorText error={create.error} />
          <div className="flex gap-2">
            <button className="btn-primary" disabled={create.isPending || !form.firstName.trim() || !form.lastName.trim()}><UserPlus aria-hidden />Créer</button>
            <button type="button" className="btn-ghost" onClick={() => setForm(null)}><X aria-hidden />Annuler</button>
          </div>
        </form>
      )}

      {created && <CreatedCard created={created} onClose={() => setCreated(null)} />}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="card p-0">
          <div className="flex flex-wrap items-center gap-3 border-b hairline p-4">
            <div className="relative w-full max-w-sm">
              <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" strokeWidth={1.5} />
              <input className="input pl-9" type="search" placeholder="Rechercher un nom, un identifiant, un e-mail" aria-label="Rechercher un utilisateur"
                value={search} onChange={(e) => { setSearch(e.target.value); setOffset(0); }} />
            </div>
            <span className="meta ml-auto">{total} compte{total > 1 ? "s" : ""}</span>
          </div>
          <ErrorText error={list.error} />
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[0.9375rem]">
              <thead className="border-b hairline text-sm text-ink-2">
                <tr>
                  <th scope="col" className="px-5 py-3 font-medium">Nom</th>
                  <th scope="col" className="px-5 py-3 font-medium">Identifiant</th>
                  <th scope="col" className="px-5 py-3 font-medium">E-mail</th>
                  <th scope="col" className="px-5 py-3 font-medium">Rôle</th>
                  <th scope="col" className="px-5 py-3 font-medium">Créé le</th>
                  <th scope="col"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {list.data?.items.map((u) => (
                  <tr key={u.id} className="border-b hairline transition-colors duration-200 last:border-0 hover:bg-surface-2/50">
                    <td className="px-5 py-2.5">
                      <span className="flex items-center gap-2">
                        {u.displayName}
                        {u.disabled && <span title="Désactivé par un administrateur : connexion impossible" className="inline-flex items-center gap-1 rounded bg-[#f5e1dc] px-1.5 text-sm text-danger"><Ban aria-hidden className="size-3.5" strokeWidth={1.5} />désactivé</span>}
                        {u.locked && <span title="Verrouillé 15 min après trop d'échecs de connexion" className="inline-flex items-center gap-1 text-sm text-danger"><Lock aria-hidden className="size-3.5" strokeWidth={1.5} />verrouillé</span>}
                      </span>
                    </td>
                    <td className="px-5 py-2.5 text-ink-2">{u.username}</td>
                    <td className="px-5 py-2.5 text-ink-2">{u.email ?? "—"}</td>
                    <td className="px-5 py-2.5">{u.role === "admin" ? "Administrateur" : "Utilisateur"}</td>
                    <td className="px-5 py-2.5 text-ink-2 tabular-nums">{new Date(u.createdAt).toLocaleDateString("fr-FR")}</td>
                    <td className="px-3 py-2 text-right whitespace-nowrap"><UserActions u={u} self={u.id === me.id} /></td>
                  </tr>
                ))}
                {list.isSuccess && total === 0 && (
                  <tr><td colSpan={6} className="px-5 py-8 text-center text-ink-3">Aucun compte ne correspond</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {total > PAGE && (
            <div className="flex items-center justify-end gap-2 border-t hairline p-3">
              <span className="meta mr-2">{offset + 1}–{Math.min(offset + PAGE, total)} sur {total}</span>
              <button className="btn-icon" aria-label="Page précédente" disabled={offset === 0} onClick={() => setOffset(offset - PAGE)}><ChevronLeft aria-hidden /></button>
              <button className="btn-icon" aria-label="Page suivante" disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)}><ChevronRight aria-hidden /></button>
            </div>
          )}
        </div>

        <div className="card space-y-3">
          <h2>Inscription libre</h2>
          <p className="text-sm text-ink-2">Permet à toute personne qui accède au serveur de créer son compte depuis la page de connexion.</p>
          <label className="flex cursor-pointer items-center justify-between gap-3">
            <span>{settings.data?.registrationOpen ? "Ouverte" : "Fermée"}</span>
            <input type="checkbox" role="switch" className="peer sr-only" checked={!!settings.data?.registrationOpen} disabled={!settings.data || toggle.isPending}
              onChange={(e) => toggle.mutate({ registrationOpen: e.target.checked })} />
            <span aria-hidden className="relative h-6 w-11 rounded-full bg-control transition-colors duration-300 peer-checked:bg-accent peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent after:absolute after:top-0.5 after:left-0.5 after:size-5 after:rounded-full after:bg-white after:transition-transform after:duration-300 peer-checked:after:translate-x-5" />
          </label>
          <ErrorText error={toggle.error} />
        </div>
      </div>
    </>
  );
}

function CreatedCard({ created, onClose }: { created: CreatedUser; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const text = `Identifiant : ${created.user.username}\nMot de passe temporaire : ${created.password}`;
  const copy = async () => {
    await navigator.clipboard.writeText(text).catch(() => {});
    setCopied(true);
  };
  return (
    <div role="status" className="card mb-6 max-w-3xl space-y-3 border-l-4 border-l-accent">
      <h2>Compte créé : {created.user.displayName}</h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">
        <dt className="text-ink-2">Identifiant</dt><dd>{created.user.username}</dd>
        <dt className="text-ink-2">Mot de passe temporaire</dt><dd className="tabular-nums">{created.password}</dd>
      </dl>
      <p className="text-sm text-ink-2">Affiché une seule fois. Transmettez-le en main propre ou par téléphone, jamais par e-mail ; la personne le change ensuite dans Compte.</p>
      <div className="flex gap-2">
        <button className="btn-secondary" onClick={copy}>{copied ? <Check aria-hidden /> : <Copy aria-hidden />}{copied ? "Copié" : "Copier"}</button>
        <button className="btn-ghost" onClick={onClose}><X aria-hidden />Fermer</button>
      </div>
    </div>
  );
}

/** Actions sur un compte : désactiver (avec confirmation), réactiver, déverrouiller. Le serveur revérifie tout. */
function UserActions({ u, self }: { u: AdminUser; self: boolean }) {
  const qc = useQueryClient();
  const [ask, setAsk] = useState(false);
  const act = useMutation({
    mutationFn: (a: "desactiver" | "reactiver" | "deverrouiller") => api.userAction(u.id, a),
    onSuccess: () => { setAsk(false); qc.invalidateQueries({ queryKey: ["users"] }); },
  });
  if (ask)
    return (
      <span role="group" aria-label={`Désactiver ${u.displayName}`} className="pop inline-flex items-center gap-1.5 rounded-lg bg-[#f5e1dc] p-1 pl-2 text-sm text-ink">
        Désactiver ? Ses sessions seront fermées.
        <button className="btn-danger h-7 px-2 text-xs" disabled={act.isPending} onClick={() => act.mutate("desactiver")}><Ban aria-hidden />Désactiver</button>
        <button className="btn-ghost h-7 px-2 text-xs" onClick={() => setAsk(false)}><X aria-hidden />Annuler</button>
        {act.error && <span className="text-danger">{(act.error as Error).message}</span>}
      </span>
    );
  return (
    <span className="inline-flex items-center gap-0.5">
      {u.locked && (
        <button className="btn-icon" title="Déverrouiller maintenant (sinon automatique après 15 min)" aria-label={`Déverrouiller ${u.displayName}`} onClick={() => act.mutate("deverrouiller")}><LockOpen aria-hidden /></button>
      )}
      {u.disabled ? (
        <button className="btn-ghost h-8 px-2 text-sm" onClick={() => act.mutate("reactiver")}><RotateCcw aria-hidden />Réactiver</button>
      ) : (
        <button className="btn-icon hover:text-danger" disabled={self} title={self ? "Vous ne pouvez pas désactiver votre propre compte" : "Désactiver le compte"}
          aria-label={`Désactiver ${u.displayName}`} onClick={() => setAsk(true)}><Ban aria-hidden /></button>
      )}
      {act.error && !ask && <span className="text-sm text-danger">{(act.error as Error).message}</span>}
    </span>
  );
}
