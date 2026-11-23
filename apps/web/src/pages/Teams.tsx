import { ALL_PERMS, type Me, PERM, TEAM_PERMS, type TeamDetail, type TeamMember, hasPerm, isStaff } from "@vaeom/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Crown, MailPlus, Plus, Search, Trash2, UserMinus, UserPlus, Users as UsersIcon, X } from "lucide-react";
import { Link } from "react-router";
import { type FormEvent, useState } from "react";
import { api } from "../api";
import { ErrorText, Field, PageHeader } from "../components/Form";
import { InvitationsBanner } from "./Dashboard";

// Droits proposés à l'ajout d'un membre : voir + ajouter (modifiable ensuite).
const DEFAULT_PERMS = PERM.voir | PERM.ajouter;

export function Teams({ me }: { me: Me }) {
  const admin = isStaff(me.role); // administrateur ou sous-administrateur
  const qc = useQueryClient();
  const all = useQuery({ queryKey: ["teams"], queryFn: api.teams, enabled: admin });
  const mine = useQuery({ queryKey: ["my-teams"], queryFn: api.myTeams, enabled: !admin });
  // Administration : toutes les équipes. Sinon : toutes celles dont je suis membre (gérées ou non).
  const list = admin ? (all.data ?? []).map((t) => ({ id: t.id, name: t.name, sub: `${t.members} membre${t.members > 1 ? "s" : ""}`, manage: true }))
    : (mine.data ?? []).map((t) => ({ id: t.id, name: t.name, manage: hasPerm(t.perms, "gerer"), sub: t.role === "responsable" ? "Responsable" : hasPerm(t.perms, "gerer") ? "Membre · gestion des membres" : "Membre" }));
  const [selected, setSelected] = useState<number | null>(null);
  const current = selected ?? list[0]?.id ?? null;

  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const create = useMutation({
    mutationFn: () => api.createTeam({ name }),
    onSuccess: (t) => {
      qc.invalidateQueries({ queryKey: ["teams"] });
      setCreating(false);
      setName("");
      setSelected(t.id);
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) create.mutate();
  };

  return (
    <>
      <PageHeader
        title={admin ? "Équipes" : "Mes équipes"}
        intro={admin ? "Regroupez les comptes par service et réglez ce que chacun peut faire sur le calendrier de l'équipe." : "Les équipes dont vous êtes membre, leurs membres et vos droits sur leur calendrier."}
        actions={admin && !creating && <button className="btn-primary" onClick={() => setCreating(true)}><Plus aria-hidden />Nouvelle équipe</button>}
      />
      {creating && (
        <form onSubmit={submit} className="card mb-6 flex max-w-2xl flex-wrap items-end gap-3">
          <div className="min-w-60 flex-1"><Field label="Nom de l'équipe" required maxLength={80} autoFocus placeholder="Service juridique" value={name} onChange={(e) => setName(e.target.value)} /></div>
          <button className="btn-primary" disabled={create.isPending || !name.trim()}><Plus aria-hidden />Créer</button>
          <button type="button" className="btn-ghost" onClick={() => setCreating(false)}><X aria-hidden />Annuler</button>
          <div className="w-full"><ErrorText error={create.error} /></div>
        </form>
      )}
      <InvitationsBanner />
      <ErrorText error={all.error ?? mine.error} />
      {list.length === 0 && (all.isSuccess || mine.isSuccess) ? (
        <div className="card max-w-2xl text-ink-2">{admin ? "Aucune équipe pour l'instant : créez la première." : <>Vous ne gérez aucune équipe et n'êtes rattaché(e) à aucune équipe pour l'instant.<span className="mt-1 block text-sm text-ink-3">Quand un responsable ou un administrateur vous invite, l'invitation apparaît ici, sur le tableau de bord et dans la cloche des notifications.</span></>}</div>
      ) : (
        <div className="grid items-start gap-5 lg:grid-cols-[260px_minmax(0,1fr)]">
          <nav aria-label="Équipes" className="card p-2">
            {list.map((t) => (
              <button key={t.id} onClick={() => setSelected(t.id)}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors duration-200 ${current === t.id ? "bg-surface-2" : "hover:bg-surface-2/60"}`}>
                <UsersIcon aria-hidden className="size-[18px] shrink-0 text-ink-2" strokeWidth={1.5} />
                <span className="min-w-0"><span className="block truncate">{t.name}</span><span className="block text-sm text-ink-3">{t.sub}</span></span>
              </button>
            ))}
          </nav>
          {current && <TeamPanel key={current} id={current} admin={admin} manage={list.find((t) => t.id === current)?.manage ?? false} chief={me.role === "admin"} meId={me.id} onDeleted={() => setSelected(null)} />}
        </div>
      )}
    </>
  );
}

export function TeamPanel({ id, admin, manage, chief, meId, onDeleted }: { id: number; admin: boolean; manage: boolean; chief: boolean; meId: number; onDeleted: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["team", id], queryFn: () => api.team(id) });
  const set = (t: TeamDetail) => {
    qc.setQueryData(["team", id], t);
    qc.invalidateQueries({ queryKey: ["teams"] });
    qc.invalidateQueries({ queryKey: ["my-teams"] });
  };
  const member = useMutation({ mutationFn: (m: { userId: number; role: "responsable" | "membre"; perms: number }) => api.setMember(id, m.userId, m), onSuccess: set });
  const remove = useMutation({ mutationFn: (userId: number) => api.removeMember(id, userId), onSuccess: set });
  const invitations = useQuery({ queryKey: ["team-invitations", id], queryFn: () => api.teamInvitations(id), enabled: manage });
  const refreshInv = () => qc.invalidateQueries({ queryKey: ["team-invitations", id] });
  const invite = useMutation({ mutationFn: (b: { userId: number; role: "responsable" | "membre" }) => api.invite(id, { ...b, perms: b.role === "responsable" ? ALL_PERMS : DEFAULT_PERMS }), onSuccess: refreshInv });
  const revoke = useMutation({ mutationFn: (invId: number) => api.revokeInvitation(id, invId), onSuccess: refreshInv });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const del = useMutation({
    mutationFn: () => api.deleteTeam(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["teams"] });
      onDeleted();
    },
  });
  const t = q.data;
  if (!t) return <div className="card"><ErrorText error={q.error} />{q.isLoading && <p className="text-ink-3">Chargement…</p>}</div>;
  const toggle = (m: TeamMember, bit: number) => member.mutate({ userId: m.userId, role: m.role, perms: m.perms ^ bit });

  return (
    <section className="card space-y-5 p-0" aria-labelledby="team-title">
      <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-5">
        <div>
          <h2 id="team-title">{t.name}</h2>
          <p className="text-sm text-ink-2">{t.members} membre{t.members > 1 ? "s" : ""}{t.managers.length ? ` · responsable : ${t.managers.join(", ")}` : " · aucun responsable"}</p>
        </div>
        {t.list.some((m) => m.userId === meId) && (
          <Link to={`/equipes/${id}`} className="btn-secondary"><CalendarDays aria-hidden />Ouvrir l'espace de l'équipe</Link>
        )}
        {admin && !confirmDelete && <button className="btn-danger" onClick={() => setConfirmDelete(true)}><Trash2 aria-hidden />Supprimer l'équipe</button>}
        {confirmDelete && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-surface-2 p-2 text-sm">
            Les tâches de l'équipe reviendront à leurs auteurs.
            <button className="btn-danger h-8" onClick={() => del.mutate()}><Trash2 aria-hidden />Confirmer</button>
            <button className="btn-ghost h-8" onClick={() => setConfirmDelete(false)}><X aria-hidden />Annuler</button>
          </div>
        )}
      </div>
      {manage && <AddMember existing={[...t.list.map((m) => m.userId), ...(invitations.data ?? []).map((i) => i.userId)]} admin={admin} onAdd={(userId, role) => invite.mutate({ userId, role })} />}
      <ErrorText error={member.error ?? remove.error ?? del.error ?? invite.error ?? revoke.error} />
      {(invitations.data?.length ?? 0) > 0 && (
        <div className="px-5">
          <h3 className="mb-1.5 text-sm font-medium text-ink-2">Invitations en attente · {invitations.data!.length}</h3>
          <ul className="stagger space-y-1">
            {invitations.data!.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-surface-2/50 px-3 py-1.5 text-sm">
                <MailPlus aria-hidden className="size-4 text-ink-3" strokeWidth={1.5} />
                <span className="text-ink">{i.displayName}</span>
                <span className="text-ink-3">{i.role === "responsable" ? "comme responsable" : "comme membre"} · par {i.invitedBy} · le {new Date(i.createdAt).toLocaleDateString("fr-FR")}</span>
                <button className="btn-ghost ml-auto h-7 px-2 text-sm hover:text-danger" disabled={revoke.isPending} onClick={() => revoke.mutate(i.id)}><X aria-hidden />Retirer</button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="overflow-x-auto border-t hairline">
        <table className="w-full text-left text-[0.9375rem]">
          <caption className="sr-only">Membres et droits sur le calendrier de l'équipe</caption>
          <thead className="border-b hairline text-sm text-ink-2">
            <tr>
              <th scope="col" className="px-5 py-3 font-medium">Membre</th>
              {TEAM_PERMS.map((p) => <th key={p.id} scope="col" className="px-2 py-3 text-center font-medium">{p.label}</th>)}
              <th scope="col"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {t.list.map((m) => {
              const locked = !manage || m.role === "responsable" || (!chief && m.userId === meId); // sous-admin : pas ses propres droits ; simple membre : lecture seule
              return (
                <tr key={m.userId} className="border-b hairline last:border-0">
                  <td className="px-5 py-2.5">
                    <span className="flex items-center gap-2">
                      {m.role === "responsable" && <Crown aria-label="Responsable" className="size-4 text-accent" strokeWidth={1.5} />}
                      <span><span className="block">{m.displayName}</span><span className="block text-sm text-ink-3">{m.role === "responsable" ? "Responsable · tous les droits" : m.username}</span></span>
                    </span>
                  </td>
                  {TEAM_PERMS.map((p) => (
                    <td key={p.id} className="px-2 py-2.5 text-center">
                      <input type="checkbox" className="size-4 accent-accent disabled:opacity-60" aria-label={`${p.label} pour ${m.displayName}`}
                        checked={hasPerm(m.perms, p.id)} disabled={locked || member.isPending || (p.id === "voir" && m.perms !== PERM.voir && m.perms !== 0)}
                        title={!manage ? "Seul un responsable ou un administrateur change les droits" : undefined}
                        onChange={() => toggle(m, p.bit)} />
                    </td>
                  ))}
                  <td className="px-3 py-2.5 text-right whitespace-nowrap">
                    {admin && (
                      <button className="btn-icon" title={m.role === "responsable" ? "Repasser membre" : "Nommer responsable"} aria-label={m.role === "responsable" ? `Repasser ${m.displayName} membre` : `Nommer ${m.displayName} responsable`}
                        onClick={() => member.mutate({ userId: m.userId, role: m.role === "responsable" ? "membre" : "responsable", perms: m.role === "responsable" ? DEFAULT_PERMS : ALL_PERMS })}>
                        <Crown aria-hidden />
                      </button>
                    )}
                    {manage && (admin || m.role !== "responsable") && (
                      <button className="btn-icon hover:text-danger" title="Retirer de l'équipe" aria-label={`Retirer ${m.displayName}`} onClick={() => remove.mutate(m.userId)}>
                        <UserMinus aria-hidden />
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
            {t.list.length === 0 && <tr><td colSpan={TEAM_PERMS.length + 2} className="px-5 py-8 text-center text-ink-3">Aucun membre : invitez-en ci-dessus</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="px-5 pb-5 text-sm text-ink-3">
        {!manage && <>Vous consultez cette équipe en tant que membre : seuls ses responsables et les administrateurs changent les membres et les droits. </>}
        Une personne invitée rejoint l'équipe quand elle accepte (sur son tableau de bord). Les droits portent sur le <strong className="font-medium text-ink-2">calendrier de l'équipe</strong>. Les tâches personnelles restent privées : ni l'administrateur ni le responsable ne les voient.
      </p>
    </section>
  );
}

function AddMember({ existing, admin, onAdd }: { existing: number[]; admin: boolean; onAdd: (userId: number, role: "responsable" | "membre") => void }) {
  const [q, setQ] = useState("");
  const [role, setRole] = useState<"responsable" | "membre">("membre");
  const res = useQuery({ queryKey: ["user-search", q], queryFn: () => api.searchUsers(q), enabled: q.trim().length >= 2 });
  const found = (res.data ?? []).filter((u) => !existing.includes(u.id));
  return (
    <div className="px-5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-64 flex-1">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" strokeWidth={1.5} />
          <input className="input pl-9" type="search" placeholder="Inviter quelqu'un : nom ou identifiant" aria-label="Rechercher une personne à inviter" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {admin && (
          <select aria-label="Rôle" className="input w-auto" value={role} onChange={(e) => setRole(e.target.value as "responsable" | "membre")}>
            <option value="membre">Membre</option>
            <option value="responsable">Responsable</option>
          </select>
        )}
      </div>
      {q.trim().length >= 2 && (
        <ul className="mt-2 max-h-56 overflow-y-auto rounded-lg border hairline bg-field">
          {found.map((u) => (
            <li key={u.id}>
              <button className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left transition-colors duration-200 hover:bg-surface-2" onClick={() => { onAdd(u.id, role); setQ(""); }}>
                <span>{u.displayName} <span className="text-sm text-ink-3">{u.username}</span></span>
                <span className="flex items-center gap-1.5 text-sm text-ink-2"><UserPlus aria-hidden className="size-4" strokeWidth={1.5} />Inviter</span>
              </button>
            </li>
          ))}
          {res.isSuccess && found.length === 0 && <li className="px-3 py-2 text-sm text-ink-3">Personne à inviter pour « {q} » (déjà membre ou déjà invitée ?)</li>}
        </ul>
      )}
    </div>
  );
}
