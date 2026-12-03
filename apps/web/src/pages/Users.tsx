import { type AdminUser, type CreatedUser, type Me, ROLE_LABEL } from "@vaeom/shared";
import { useToast } from "../components/Toast";
import { downloadJson, exportName } from "../lib/download";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, ChevronLeft, ChevronRight, Download, KeyRound, Lock, LockOpen, RotateCcw, Search, ShieldCheck, ShieldOff, Trash2, UserPlus, X } from "lucide-react";
import { CopyButton } from "../components/CopyButton";
import { type FormEvent, useEffect, useRef, useState } from "react";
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
  const admin = me.role === "admin";
  const settings = useQuery({ queryKey: ["settings"], queryFn: api.settings, enabled: admin });
  const toggle = useMutation({ mutationFn: api.saveSettings, onSuccess: (s) => qc.setQueryData(["settings"], s) });

  const [form, setForm] = useState<{ firstName: string; lastName: string; email: string } | null>(null);
  const [created, setCreated] = useState<(CreatedUser & { reset?: boolean }) | null>(null);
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
        intro={admin ? "Les administrateurs gèrent les comptes ; ils ne voient pas les tâches des personnes." : "Sous-administrateur : vous gérez les comptes utilisateurs (pas ceux d'administration) ; vous ne voyez pas les tâches des personnes."}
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

      <div className={`grid items-start gap-5 grid-cols-[minmax(0,1fr)] ${admin ? "xl:grid-cols-[minmax(0,1fr)_300px]" : ""}`}>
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
                        {u.disabled && <span title="Désactivé par un administrateur : connexion impossible" className="inline-flex items-center gap-1 rounded bg-danger-soft px-1.5 text-sm text-danger"><Ban aria-hidden className="size-3.5" strokeWidth={1.5} />désactivé</span>}
                        {u.tempPassword && !u.disabled && <span title="Mot de passe temporaire : la personne le changera à sa prochaine connexion" className="inline-flex items-center gap-1 text-sm text-ink-3"><KeyRound aria-hidden className="size-3.5" strokeWidth={1.5} />temporaire</span>}
                        {u.locked && <span title="Connexions ralenties depuis au moins une adresse après des échecs récents ; la personne peut toujours se connecter depuis un autre appareil ou réseau" className="inline-flex items-center gap-1 text-sm text-danger"><Lock aria-hidden className="size-3.5" strokeWidth={1.5} />ralenti</span>}
                      </span>
                    </td>
                    <td className="px-5 py-2.5 text-ink-2">{u.username}</td>
                    <td className="px-5 py-2.5 text-ink-2">{u.email ?? "aucun"}</td>
                    <td className="px-5 py-2.5">{ROLE_LABEL[u.role]}</td>
                    <td className="px-5 py-2.5 text-ink-2 tabular-nums">{new Date(u.createdAt).toLocaleDateString("fr-FR")}</td>
                    <td className="px-3 py-2 text-right whitespace-nowrap"><UserActions u={u} self={u.id === me.id} admin={admin} onPassword={(r) => { setForm(null); setCreated({ ...r, reset: true }); }} /></td>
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

        {admin && <div className="card space-y-3">
          <h2>Inscription libre</h2>
          <p className="text-sm text-ink-2">Permet à toute personne qui accède au serveur de créer son compte depuis la page de connexion. Fermée par défaut : ne l'ouvrez que si seules les personnes concernées peuvent joindre le serveur.</p>
          <label className="flex cursor-pointer items-center justify-between gap-3">
            <span>{settings.data?.registrationOpen ? "Ouverte" : "Fermée"}</span>
            <input type="checkbox" role="switch" className="peer sr-only" checked={!!settings.data?.registrationOpen} disabled={!settings.data || toggle.isPending}
              onChange={(e) => toggle.mutate({ registrationOpen: e.target.checked })} />
            <span aria-hidden className="relative h-6 w-11 rounded-full bg-control transition-colors duration-300 peer-checked:bg-accent peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent after:absolute after:top-0.5 after:left-0.5 after:size-5 after:rounded-full after:bg-white after:transition-transform after:duration-300 peer-checked:after:translate-x-5" />
          </label>
          <ErrorText error={toggle.error} />
        </div>}
      </div>
    </>
  );
}

function CreatedCard({ created, onClose }: { created: CreatedUser & { reset?: boolean }; onClose: () => void }) {
  const text = `Identifiant : ${created.user.username}\nMot de passe temporaire : ${created.password}`;
  return (
    <div role="status" className="card mb-6 max-w-3xl space-y-3 border-l-4 border-l-accent">
      <h2>{created.reset ? "Mot de passe réinitialisé" : "Compte créé"} : {created.user.displayName}</h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">
        <dt className="text-ink-2">Identifiant</dt><dd>{created.user.username}</dd>
        <dt className="text-ink-2">Mot de passe temporaire</dt><dd className="tabular-nums">{created.password}</dd>
      </dl>
      <p className="text-sm text-ink-2">Affiché une seule fois. Transmettez-le en main propre ou par téléphone, jamais par e-mail ; la personne devra le changer à sa prochaine connexion{created.reset ? " (ses sessions ouvertes ont été fermées et sa double authentification retirée : elle pourra la réactiver)" : ""}.</p>
      <div className="flex gap-2">
        <CopyButton text={text} />
        <button className="btn-ghost" onClick={onClose}><X aria-hidden />Fermer</button>
      </div>
    </div>
  );
}

/** Actions sur un compte : désactiver, réactiver, déverrouiller, mot de passe, export, suppression. Le serveur revérifie tout. */
function UserActions({ u, self, admin, onPassword }: { u: AdminUser; self: boolean; admin: boolean; onPassword: (r: CreatedUser) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [ask, setAsk] = useState(false);
  const [askReset, setAskReset] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const reset = useMutation({ mutationFn: () => api.resetPassword(u.id), onSuccess: (r) => { setAskReset(false); onPassword(r); qc.invalidateQueries({ queryKey: ["users"] }); } });
  const exp = useMutation({ mutationFn: () => api.exportUser(u.id), onSuccess: (d) => { downloadJson(d, exportName(u.username)); toast({ message: `Export de ${u.displayName} enregistré dans vos téléchargements` }); } });
  const role = useMutation({
    mutationFn: (r: "sous_admin" | "user") => api.setRole(u.id, r),
    onSuccess: (x) => { qc.invalidateQueries({ queryKey: ["users"] }); toast({ message: `${x.displayName} est maintenant ${ROLE_LABEL[x.role].toLowerCase()}` }); },
  });
  // Un sous-admin ne gère pas un compte d'administration : boutons grisés, le serveur refuse de toute façon.
  const blocked = !admin && u.role !== "user" ? "Compte d'administration : seul un administrateur le gère" : undefined;
  const act = useMutation({
    mutationFn: (a: "desactiver" | "reactiver" | "deverrouiller") => api.userAction(u.id, a),
    onSuccess: () => { setAsk(false); qc.invalidateQueries({ queryKey: ["users"] }); },
  });
  if (askReset)
    return (
      <span role="group" aria-label={`Réinitialiser le mot de passe de ${u.displayName}`} className="pop inline-flex items-center gap-1.5 rounded-lg bg-accent-soft/60 p-1 pl-2 text-sm text-ink">
        Nouveau mot de passe temporaire ? Ses sessions seront fermées.
        <button className="btn-primary h-7 px-2 text-xs" disabled={reset.isPending} onClick={() => reset.mutate()}><KeyRound aria-hidden />Réinitialiser</button>
        <button className="btn-ghost h-7 px-2 text-xs" onClick={() => setAskReset(false)}><X aria-hidden />Annuler</button>
        {reset.error && <span className="text-danger">{(reset.error as Error).message}</span>}
      </span>
    );
  if (ask)
    return (
      <span role="group" aria-label={`Désactiver ${u.displayName}`} className="pop inline-flex items-center gap-1.5 rounded-lg bg-danger-soft p-1 pl-2 text-sm text-ink">
        Désactiver ? Ses sessions seront fermées.
        <button className="btn-danger h-7 px-2 text-xs" disabled={act.isPending} onClick={() => act.mutate("desactiver")}><Ban aria-hidden />Désactiver</button>
        <button className="btn-ghost h-7 px-2 text-xs" onClick={() => setAsk(false)}><X aria-hidden />Annuler</button>
        {act.error && <span className="text-danger">{(act.error as Error).message}</span>}
      </span>
    );
  return (
    <span className="inline-flex items-center gap-0.5">
      {admin && u.role !== "admin" && (
        <button className="btn-icon" disabled={self || role.isPending} title={self ? "Vous ne pouvez pas changer votre propre rôle" : u.role === "sous_admin" ? "Retirer le rôle de sous-administrateur" : "Nommer sous-administrateur (comptes utilisateurs, équipes, journal)"}
          aria-label={u.role === "sous_admin" ? `Retirer le rôle de sous-administrateur à ${u.displayName}` : `Nommer ${u.displayName} sous-administrateur`}
          onClick={() => role.mutate(u.role === "sous_admin" ? "user" : "sous_admin")}>{u.role === "sous_admin" ? <ShieldOff aria-hidden /> : <ShieldCheck aria-hidden />}</button>
      )}
      {u.locked && (
        <button className="btn-icon" disabled={!!blocked} title="Lever le ralentissement maintenant (sinon automatique en 15 min au plus)" aria-label={`Déverrouiller ${u.displayName}`} onClick={() => act.mutate("deverrouiller")}><LockOpen aria-hidden /></button>
      )}
      <button className="btn-icon" disabled={self || !!blocked} title={self ? "Votre mot de passe se change dans Compte" : blocked ?? "Nouveau mot de passe temporaire"}
        aria-label={`Réinitialiser le mot de passe de ${u.displayName}`} onClick={() => setAskReset(true)}><KeyRound aria-hidden /></button>
      <button className="btn-icon" disabled={exp.isPending || !!blocked} title={self && blocked ? "Vos données s'exportent dans Compte" : blocked ?? "Exporter ses données (JSON)"} aria-label={`Exporter les données de ${u.displayName}`} onClick={() => exp.mutate()}><Download aria-hidden /></button>
      {u.disabled ? (
        <button className="btn-ghost h-8 px-2 text-sm" disabled={!!blocked} title={blocked} onClick={() => act.mutate("reactiver")}><RotateCcw aria-hidden />Réactiver</button>
      ) : (
        <button className="btn-icon hover:text-danger" disabled={self || !!blocked} title={self ? "Vous ne pouvez pas désactiver votre propre compte" : blocked ?? "Désactiver le compte"}
          aria-label={`Désactiver ${u.displayName}`} onClick={() => setAsk(true)}><Ban aria-hidden /></button>
      )}
      <button className="btn-icon hover:text-danger" disabled={self || !!blocked} title={self ? "Vous ne pouvez pas supprimer votre propre compte" : blocked ?? "Supprimer le compte"}
        aria-label={`Supprimer ${u.displayName}`} onClick={() => setDeleting(true)}><Trash2 aria-hidden /></button>
      {(act.error ?? exp.error ?? role.error) && !ask && <span className="text-sm text-danger">{((act.error ?? exp.error ?? role.error) as Error).message}</span>}
      {deleting && <DeleteUser u={u} onClose={() => setDeleting(false)} />}
    </span>
  );
}

/**
 * Suppression définitive. Le serveur indique ce qu'elle emporte et qui peut reprendre les tâches d'équipe ;
 * il exige l'identifiant en confirmation. Rien n'est annoncé supprimé avant sa réponse.
 */
function DeleteUser({ u, onClose }: { u: AdminUser; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const ref = useRef<HTMLDialogElement>(null);
  const [confirm, setConfirm] = useState("");
  const [to, setTo] = useState<number | null>(null);
  useEffect(() => ref.current?.showModal(), []);
  const im = useQuery({ queryKey: ["deletion", u.id], queryFn: () => api.deletionImpact(u.id) });
  const exp = useMutation({ mutationFn: () => api.exportUser(u.id), onSuccess: (d) => downloadJson(d, exportName(u.username)) });
  const del = useMutation({
    mutationFn: () => api.deleteUser(u.id, { confirm, ...(to ? { transferTo: to } : {}) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["users"] }); onClose(); toast({ message: `Compte de ${u.displayName} supprimé` }); },
  });
  const team = im.data?.teamTasks.reduce((n, x) => n + x.count, 0) ?? 0;
  const ok = im.isSuccess && confirm === u.username && (team === 0 || to !== null);
  const why = !im.isSuccess ? "Chargement…" : team > 0 && to === null ? "Choisissez qui reprend ses tâches d'équipe" : confirm !== u.username ? `Saisissez « ${u.username} » pour confirmer` : undefined;
  return (
    <dialog ref={ref} onClose={onClose} className="m-auto w-[min(34rem,calc(100vw-2rem))] rounded-xl border hairline bg-surface p-6 text-left whitespace-normal text-ink shadow-xl backdrop:bg-ink/25">
      <h2 className="mb-1">Supprimer le compte de {u.displayName} ?</h2>
      <p className="mb-4 text-sm text-ink-2">Définitif : le compte, ses étiquettes, rappels, absences et préférences disparaissent. Ses demandes de support restent, sans son nom.</p>
      {im.error && <ErrorText error={im.error} />}
      {im.data && (
        <div className="space-y-3 text-sm">
          <p><strong className="font-medium">{im.data.personalTasks}</strong> tâche{im.data.personalTasks > 1 ? "s" : ""} personnelle{im.data.personalTasks > 1 ? "s" : ""} {im.data.personalTasks > 1 ? "seront supprimées" : "sera supprimée"}.</p>
          {team > 0 && (
            <div className="space-y-2 rounded-lg border hairline bg-field p-3">
              <p>{team} tâche{team > 1 ? "s" : ""} d'équipe ({im.data.teamTasks.map((x) => `${x.team} : ${x.count}`).join(", ")}) à confier à une personne qui a le droit « Modifier » dans chaque équipe. Elles perdent ses étiquettes personnelles.</p>
              {im.data.candidates.length ? (
                <select className="input" value={to ?? ""} onChange={(e) => setTo(e.target.value ? Number(e.target.value) : null)} aria-label="Personne qui reprend les tâches d'équipe">
                  <option value="">Choisir une personne…</option>
                  {im.data.candidates.map((c) => <option key={c.id} value={c.id}>{c.displayName}</option>)}
                </select>
              ) : (
                <p className="text-danger">Personne d'autre n'a le droit « Modifier » dans toutes ces équipes : ajoutez d'abord quelqu'un, ou donnez-lui ce droit.</p>
              )}
            </div>
          )}
          <button className="btn-secondary h-8 px-3 text-sm" disabled={exp.isPending} onClick={() => exp.mutate()}><Download aria-hidden />{exp.isSuccess ? "Export enregistré" : "Exporter ses données d'abord"}</button>
          <Field label={`Pour confirmer, saisissez « ${u.username} »`} autoComplete="off" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </div>
      )}
      <ErrorText error={del.error ?? exp.error} />
      <div className="mt-5 flex gap-2">
        <button className="btn-danger" disabled={!ok || del.isPending} title={why} onClick={() => del.mutate()}><Trash2 aria-hidden />Supprimer définitivement</button>
        <button className="btn-ghost" autoFocus onClick={onClose}><X aria-hidden />Annuler</button>
      </div>
    </dialog>
  );
}
