import { ALL_PERMS, DEFAULT_MEMBER_PERMS, type Me, PERM, TEAM_PERMS, type TeamDetail, type TeamMember, hasPerm, isStaff } from "@vaeom/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Check, Crown, MailPlus, Plus, Search, Send, Tags, Trash2, UserMinus, UserPlus, UserRound, Users as UsersIcon, X } from "lucide-react";
import { Link } from "react-router";
import { type FormEvent, Fragment, useState } from "react";
import { api } from "../api";
import { ConfirmCountdown } from "../components/ConfirmCountdown";
import { ErrorText, Field, PageHeader } from "../components/Form";
import { DiffText, RightsBar, togglePerm } from "../components/PermsReview";
import { useToast } from "../components/Toast";
import { InvitationsBanner } from "./Dashboard";

/**
 * Droits proposés à un nouveau membre (invitation) et rendus à un responsable qui repasse membre : voir, ajouter et
 * modifier (modifiables ensuite). Une personne qui invite ne peut pas donner un droit qu'elle n'a pas : le masque est
 * croisé avec ses propres droits, et le serveur revérifie.
 */
const DEFAULT_PERMS = DEFAULT_MEMBER_PERMS; // voir + ajouter + modifier (défini dans @vaeom/shared)

/** Délai avant de pouvoir confirmer une action qui retire l'accès (suppression d'équipe, retrait d'un membre). */
const DANGER_DELAY = 5;

type RoleAsk = { kind: "chef" | "membre" | "retirer"; m: TeamMember };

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
  const toast = useToast();
  const q = useQuery({ queryKey: ["team", id], queryFn: () => api.team(id) });
  const set = (t: TeamDetail) => {
    qc.setQueryData(["team", id], t);
    qc.invalidateQueries({ queryKey: ["teams"] });
    qc.invalidateQueries({ queryKey: ["my-teams"] });
  };
  // Rôle et retrait : demandés par les icônes de la ligne, envoyés seulement après la confirmation (récapitulatif).
  const [ask, setAsk] = useState<RoleAsk | null>(null);
  const member = useMutation({
    mutationFn: (m: { userId: number; role: "responsable" | "membre"; perms: number; name: string }) => api.setMember(id, m.userId, { role: m.role, perms: m.perms }),
    onSuccess: (t, m) => {
      set(t);
      setAsk(null);
      const now = t.list.find((x) => x.userId === m.userId);
      toast({ message: now?.role === m.role ? (m.role === "responsable" ? `${m.name} est responsable de l'équipe` : `${m.name} est repassé(e) membre`) : "Le serveur n'a pas enregistré le changement : rechargez la page" });
    },
  });
  const remove = useMutation({
    mutationFn: (m: { userId: number; name: string }) => api.removeMember(id, m.userId),
    onSuccess: (t, m) => {
      set(t);
      setAsk(null);
      toast({ message: t.list.some((x) => x.userId === m.userId) ? "Le serveur n'a pas retiré la personne : rechargez la page" : `${m.name} ne fait plus partie de l'équipe` });
    },
  });
  const invitations = useQuery({ queryKey: ["team-invitations", id], queryFn: () => api.teamInvitations(id), enabled: manage });
  const refreshInv = () => qc.invalidateQueries({ queryKey: ["team-invitations", id] });
  const invite = useMutation({
    mutationFn: (b: { userId: number; role: "responsable" | "membre"; perms: number; name: string }) => api.invite(id, { userId: b.userId, role: b.role, perms: b.perms }),
    onSuccess: (_r, b) => { refreshInv(); toast({ message: `Invitation envoyée à ${b.name}` }); },
  });
  const revoke = useMutation({ mutationFn: (invId: number) => api.revokeInvitation(id, invId), onSuccess: refreshInv });
  // Droits : cocher ou décocher ne change qu'un brouillon local ; l'envoi se fait après confirmation (« Enregistrer les droits »).
  const [draft, setDraft] = useState<Record<number, number>>({});
  const [confirming, setConfirming] = useState(false);
  const saveRights = useMutation({
    mutationFn: async (changes: { userId: number; role: "responsable" | "membre"; perms: number }[]) => {
      let last: TeamDetail | undefined;
      for (const c of changes) last = await api.setMember(id, c.userId, c); // un envoi par personne ; le serveur revérifie chacun
      return last;
    },
    onSuccess: (t, changes) => {
      if (t) set(t);
      setDraft({});
      setConfirming(false);
      toast({ message: changes.length > 1 ? `Droits de ${changes.length} personnes enregistrés` : "Droits enregistrés" });
    },
    onError: () => qc.invalidateQueries({ queryKey: ["team", id] }), // envoi partiel : ce qui est passé n'apparaît plus comme modifié
  });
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
  const permsOf = (m: TeamMember) => draft[m.userId] ?? m.perms;
  const changed = t.list.filter((m) => m.role !== "responsable" && permsOf(m) !== m.perms);
  const toggle = (m: TeamMember, bit: number) => {
    setConfirming(false);
    setDraft((d) => ({ ...d, [m.userId]: togglePerm(d[m.userId] ?? m.perms, bit) }));
  };
  // Mes propres droits dans l'équipe : un responsable délégué ne peut pas donner un droit qu'il n'a pas (le serveur le refuse aussi).
  const mine = admin ? ALL_PERMS : (t.list.find((m) => m.userId === meId)?.perms ?? 0);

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
      </div>
      {manage && (
        <AddMember existing={[...t.list.map((m) => m.userId), ...(invitations.data ?? []).map((i) => i.userId)]} admin={admin} grantable={mine}
          sending={invite.isPending} sent={invite.isSuccess ? invite.variables.name : null} onReset={() => invite.reset()}
          onInvite={(b) => invite.mutateAsync(b)} />
      )}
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
              {TEAM_PERMS.map((p) => (
                <th key={p.id} scope="col" className={`min-w-20 px-2 py-3 text-center leading-tight font-medium ${p.id === "etiquettes" ? "text-ink" : ""}`}>
                  {p.id === "etiquettes" && <Tags aria-hidden className="mx-auto mb-0.5 size-4 text-accent" strokeWidth={1.5} />}{p.label}
                </th>
              ))}
              <th scope="col"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {t.list.map((m) => {
              const locked = !manage || m.role === "responsable" || (!chief && m.userId === meId); // sous-admin : pas ses propres droits ; simple membre : lecture seule
              const perms = permsOf(m);
              const dirty = perms !== m.perms;
              const asking = ask?.m.userId === m.userId ? ask.kind : null;
              return (
                <Fragment key={m.userId}>
                <tr className={`border-b hairline last:border-0 ${dirty ? "bg-accent-soft/30" : ""}`}>
                  <td className="px-5 py-2.5">
                    <span className="flex items-center gap-2">
                      {m.role === "responsable" && <Crown aria-label="Responsable" className="size-4 text-accent" strokeWidth={1.5} />}
                      <span><span className="block">{m.displayName}{dirty && <span className="ml-1.5 text-sm text-accent">· modifié</span>}</span><span className="block text-sm text-ink-3">{m.role === "responsable" ? "Responsable · tous les droits" : m.username}</span></span>
                    </span>
                  </td>
                  {TEAM_PERMS.map((p) => {
                    const cannotGive = !hasPerm(perms, p.id) && (mine & p.bit) !== p.bit;
                    return (
                      <td key={p.id} className="px-2 py-2.5 text-center">
                        <input type="checkbox" className="size-4 accent-accent disabled:opacity-60" aria-label={`${p.label} pour ${m.displayName}`}
                          checked={hasPerm(perms, p.id)} disabled={locked || saveRights.isPending || cannotGive || (p.id === "voir" && perms !== PERM.voir && perms !== 0)}
                          title={!manage ? "Seul un responsable ou un administrateur change les droits" : cannotGive ? "Vous ne pouvez pas donner un droit que vous n'avez pas" : undefined}
                          onChange={() => toggle(m, p.bit)} />
                      </td>
                    );
                  })}
                  <td className="px-3 py-2.5 text-right whitespace-nowrap">
                    {admin && (
                      <button className="btn-icon" title={m.role === "responsable" ? "Repasser membre" : "Nommer responsable"} aria-label={m.role === "responsable" ? `Repasser ${m.displayName} membre` : `Nommer ${m.displayName} responsable`}
                        aria-expanded={asking === "chef" || asking === "membre"}
                        onClick={() => { member.reset(); setAsk({ kind: m.role === "responsable" ? "membre" : "chef", m }); }}>
                        {m.role === "responsable" ? <UserRound aria-hidden /> : <Crown aria-hidden />}
                      </button>
                    )}
                    {manage && (admin || m.role !== "responsable") && (
                      <button className="btn-icon hover:text-danger" title="Retirer de l'équipe" aria-label={`Retirer ${m.displayName}`} aria-expanded={asking === "retirer"}
                        onClick={() => { remove.reset(); setAsk({ kind: "retirer", m }); }}>
                        <UserMinus aria-hidden />
                      </button>
                    )}
                  </td>
                </tr>
                {asking && (
                  <tr className="border-b hairline">
                    <td colSpan={TEAM_PERMS.length + 2} className="px-5 py-3">
                      <RoleConfirm key={asking} ask={{ kind: asking, m }} team={t.name} pending={member.isPending || remove.isPending}
                        onCancel={() => setAsk(null)}
                        onConfirm={() => asking === "retirer"
                          ? remove.mutate({ userId: m.userId, name: m.displayName })
                          : member.mutate({ userId: m.userId, role: asking === "chef" ? "responsable" : "membre", perms: asking === "chef" ? ALL_PERMS : DEFAULT_PERMS, name: m.displayName })} />
                    </td>
                  </tr>
                )}
                </Fragment>
              );
            })}
            {t.list.length === 0 && <tr><td colSpan={TEAM_PERMS.length + 2} className="px-5 py-8 text-center text-ink-3">Aucun membre : invitez-en ci-dessus</td></tr>}
          </tbody>
        </table>
      </div>
      {manage && changed.length > 0 && (
        <div className="space-y-2 px-5">
          <RightsBar count={changed.length} confirming={confirming} pending={saveRights.isPending}
            onAsk={() => setConfirming(true)} onBack={() => setConfirming(false)}
            onCancel={() => { setDraft({}); setConfirming(false); saveRights.reset(); }}
            onConfirm={() => saveRights.mutate(changed.map((m) => ({ userId: m.userId, role: m.role, perms: permsOf(m) })))}
            summary={(
              <ul className="space-y-1.5">
                {changed.map((m) => <li key={m.userId}><span className="font-medium text-ink">{m.displayName}</span><DiffText before={m.perms} after={permsOf(m)} defs={TEAM_PERMS} /></li>)}
              </ul>
            )} />
          <ErrorText error={saveRights.error} />
        </div>
      )}
      <p className="px-5 pb-5 text-sm text-ink-3">
        {!manage && <>Vous consultez cette équipe en tant que membre : seuls ses responsables et les administrateurs changent les membres et les droits. </>}
        {manage && <>Cochez ou décochez les droits, puis « Enregistrer les droits » : rien n'est envoyé avant votre confirmation. </>}
        Une personne invitée rejoint l'équipe quand elle accepte (sur son tableau de bord). Les droits portent sur le <strong className="font-medium text-ink-2">calendrier de l'équipe</strong>. Les tâches personnelles restent privées : ni l'administrateur ni le responsable ne les voient.
      </p>
      {admin && (
        <div className="flex flex-col items-end gap-2 border-t hairline px-5 py-4">
          {confirmDelete && (
            <ConfirmCountdown className="w-full max-w-xl" danger seconds={DANGER_DELAY} title={`Supprimer l'équipe « ${t.name} » ?`}
              confirmLabel="Supprimer" confirmIcon={Trash2} pending={del.isPending}
              onCancel={() => setConfirmDelete(false)} onConfirm={() => del.mutate()}>
              <p>{t.members > 1 ? `Ses ${t.members} membres perdent` : t.members === 1 ? "Son membre perd" : "Personne ne perd"} l'accès à son calendrier ; les tâches de l'équipe reviennent à leurs auteurs. Cette action est définitive.</p>
            </ConfirmCountdown>
          )}
          <button type="button" className="btn-danger" aria-expanded={confirmDelete} onClick={() => { del.reset(); setConfirmDelete(true); }}>
            <Trash2 aria-hidden />Supprimer l'équipe
          </button>
        </div>
      )}
    </section>
  );
}

/** Récapitulatif avant un changement de rôle ou un retrait (retrait : compte à rebours, comme une suppression). */
function RoleConfirm({ ask, team, pending, onConfirm, onCancel }: { ask: RoleAsk; team: string; pending: boolean; onConfirm: () => void; onCancel: () => void }) {
  const { m } = ask;
  if (ask.kind === "retirer") {
    return (
      <ConfirmCountdown danger seconds={DANGER_DELAY} title={`Retirer ${m.displayName} de l'équipe « ${team} » ?`} confirmLabel="Retirer" confirmIcon={UserMinus}
        pending={pending} onConfirm={onConfirm} onCancel={onCancel}>
        <p>{m.displayName} ne verra plus le calendrier de l'équipe. Pour revenir, il faudra une nouvelle invitation.</p>
      </ConfirmCountdown>
    );
  }
  const chef = ask.kind === "chef";
  return (
    <ConfirmCountdown title={chef ? `Nommer ${m.displayName} responsable de l'équipe « ${team} » ?` : `Repasser ${m.displayName} membre de l'équipe « ${team} » ?`}
      confirmLabel={chef ? "Nommer responsable" : "Repasser membre"} confirmIcon={chef ? Crown : UserRound} pending={pending} onConfirm={onConfirm} onCancel={onCancel}>
      <p>{chef ? `${m.displayName} aura tous les droits sur le calendrier de l'équipe, y compris gérer ses membres.` : `${m.displayName} perd le rôle de responsable et garde des droits de membre, modifiables ensuite.`}</p>
      <DiffText before={chef ? m.perms : ALL_PERMS} after={chef ? ALL_PERMS : DEFAULT_PERMS} defs={TEAM_PERMS} />
      <p className="mt-1">La personne sera prévenue.</p>
    </ConfirmCountdown>
  );
}

type Found = { id: number; username: string; displayName: string };

/**
 * Inviter : rechercher une personne, choisir son rôle et ses droits, puis « Inviter » (récapitulatif : personne, rôle, droits).
 * Rien n'est envoyé avant ce bouton. L'invitation arrive aussitôt chez la personne (temps réel) ; elle accepte ou refuse.
 */
function AddMember({ existing, admin, grantable, sending, sent, onReset, onInvite }: {
  existing: number[]; admin: boolean; grantable: number; sending: boolean; sent: string | null; onReset: () => void;
  onInvite: (b: { userId: number; role: "responsable" | "membre"; perms: number; name: string }) => Promise<unknown>;
}) {
  const [q, setQ] = useState("");
  const [who, setWho] = useState<Found | null>(null);
  const [role, setRole] = useState<"responsable" | "membre">("membre");
  const [perms, setPerms] = useState(DEFAULT_PERMS & grantable || PERM.voir);
  const res = useQuery({ queryKey: ["user-search", q], queryFn: () => api.searchUsers(q), enabled: q.trim().length >= 2 && !who });
  const found = (res.data ?? []).filter((u) => !existing.includes(u.id));
  const finalPerms = role === "responsable" ? ALL_PERMS : perms;
  const pick = (u: Found) => {
    onReset();
    setWho(u);
    setQ("");
  };
  const cancel = () => {
    setWho(null);
    setRole("membre");
    setPerms(DEFAULT_PERMS & grantable || PERM.voir);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!who || sending || finalPerms === 0) return;
    // Récapitulatif refermé seulement une fois l'invitation acceptée par le serveur (sinon l'erreur s'affiche et le choix reste).
    onInvite({ userId: who.id, role, perms: finalPerms, name: who.displayName }).then(cancel, () => {});
  };
  return (
    <div className="space-y-2 px-5">
      {!who && (
        <>
          <div className="relative max-w-xl">
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" strokeWidth={1.5} />
            <input className="input pl-9" type="search" placeholder="Inviter quelqu'un : nom ou identifiant" aria-label="Rechercher une personne à inviter" value={q} onChange={(e) => { setQ(e.target.value); if (sent) onReset(); }} />
          </div>
          {q.trim().length >= 2 && (
            <ul className="max-h-56 max-w-xl overflow-y-auto rounded-lg border hairline bg-field">
              {found.map((u) => (
                <li key={u.id}>
                  <button className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left transition-colors duration-200 hover:bg-surface-2" onClick={() => pick(u)}>
                    <span>{u.displayName} <span className="text-sm text-ink-3">{u.username}</span></span>
                    <span className="flex items-center gap-1.5 text-sm text-ink-2"><UserPlus aria-hidden className="size-4" strokeWidth={1.5} />Choisir</span>
                  </button>
                </li>
              ))}
              {res.isSuccess && found.length === 0 && <li className="px-3 py-2 text-sm text-ink-3">Personne à inviter pour « {q} » (déjà membre ou déjà invitée ?)</li>}
            </ul>
          )}
          {sent && <p role="status" className="flex items-center gap-1.5 text-sm text-ok"><Check aria-hidden className="size-4" strokeWidth={2} />Invitation envoyée à {sent}. Elle la verra aussitôt et pourra l'accepter ou la refuser.</p>}
        </>
      )}
      {who && (
        <form onSubmit={submit} className="max-w-2xl space-y-3 rounded-lg border border-accent bg-surface-2/60 p-3" aria-label={`Inviter ${who.displayName}`}>
          <p className="text-ink"><span className="font-medium">Inviter {who.displayName}</span> <span className="text-sm text-ink-3">{who.username}</span></p>
          {admin && (
            <label className="flex flex-wrap items-center gap-2 text-sm text-ink-2">
              Rôle
              <select className="input h-9 w-auto" value={role} onChange={(e) => setRole(e.target.value as "responsable" | "membre")}>
                <option value="membre">Membre</option>
                <option value="responsable">Responsable (tous les droits)</option>
              </select>
            </label>
          )}
          <fieldset>
            <legend className="label">Droits sur le calendrier de l'équipe</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {TEAM_PERMS.map((p) => {
                const cannot = (grantable & p.bit) !== p.bit;
                const voirLocked = p.id === "voir" && finalPerms !== PERM.voir;
                return (
                  <label key={p.id} className={`flex items-center gap-1.5 text-sm ${role === "responsable" || cannot ? "text-ink-3" : "text-ink"} ${p.id === "etiquettes" ? "font-medium" : ""}`}
                    title={cannot ? "Vous ne pouvez pas donner un droit que vous n'avez pas" : undefined}>
                    <input type="checkbox" className="size-4 accent-accent" checked={(finalPerms & p.bit) === p.bit}
                      disabled={role === "responsable" || cannot || voirLocked} onChange={() => setPerms(togglePerm(perms, p.bit))} />
                    {p.id === "etiquettes" && <Tags aria-hidden className="size-4 text-accent" strokeWidth={1.5} />}{p.label}
                  </label>
                );
              })}
            </div>
          </fieldset>
          <div className="rounded-lg bg-surface px-3 py-2 text-sm text-ink-2">
            <span className="font-medium text-ink">Récapitulatif :</span> {who.displayName}, {role === "responsable" ? "responsable" : "membre"} ;
            droits : {TEAM_PERMS.filter((p) => (finalPerms & p.bit) === p.bit).map((p) => p.label.toLowerCase()).join(", ") || "aucun"}.
            <span className="mt-0.5 block text-ink-3">La personne reçoit l'invitation aussitôt et rejoint l'équipe si elle l'accepte.</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="btn-primary" disabled={sending || finalPerms === 0}><Send aria-hidden />Inviter</button>
            <button type="button" className="btn-ghost" onClick={cancel}><X aria-hidden />Annuler</button>
          </div>
        </form>
      )}
    </div>
  );
}
