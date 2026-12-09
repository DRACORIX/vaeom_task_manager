import { type Me, hasPerm, isStaff } from "@vaeom/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Plus, Settings2, Users as UsersIcon, X } from "lucide-react";
import { Link, useNavigate } from "react-router";
import { type FormEvent, useState } from "react";
import { api } from "../api";
import { ErrorText, Field, PageHeader } from "../components/Form";
import { InvitationsBanner } from "./Dashboard";

/** Lien vers l'onglet « Membres » de l'espace d'une équipe (gestion des membres, des droits et des invitations). */
const membersTab = (id: number) => `/equipes/${id}?onglet=membres`;

/**
 * Liste des équipes : chacune mène à son espace, où se gèrent ses membres (onglet « Membres »). Ici restent ce qui concerne
 * toutes les équipes : mes invitations en attente et, pour l'administration, la création d'une équipe.
 */
export function Teams({ me }: { me: Me }) {
  const admin = isStaff(me.role); // administrateur ou sous-administrateur
  const qc = useQueryClient();
  const navigate = useNavigate();
  const all = useQuery({ queryKey: ["teams"], queryFn: api.teams, enabled: admin });
  const mine = useQuery({ queryKey: ["my-teams"], queryFn: api.myTeams, enabled: !admin });
  // Administration : toutes les équipes. Sinon : toutes celles dont je suis membre (gérées ou non).
  const list = admin ? (all.data ?? []).map((t) => ({ id: t.id, name: t.name, sub: `${t.members} membre${t.members > 1 ? "s" : ""}`, manage: true }))
    : (mine.data ?? []).map((t) => ({ id: t.id, name: t.name, manage: hasPerm(t.perms, "gerer"), sub: t.role === "responsable" ? "Responsable" : hasPerm(t.perms, "gerer") ? "Membre · gestion des membres" : "Membre" }));

  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const create = useMutation({
    mutationFn: () => api.createTeam({ name }),
    onSuccess: (t) => {
      qc.invalidateQueries({ queryKey: ["teams"] });
      setCreating(false);
      setName("");
      navigate(membersTab(t.id)); // équipe vide : on l'ouvre sur ses membres pour inviter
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
        intro={admin ? "Toutes les équipes. Ouvrez-en une pour gérer ses membres et leurs droits (onglet « Membres »)." : "Les équipes dont vous êtes membre. Ouvrez-en une pour voir ses tâches, son agenda, ses étiquettes et ses membres."}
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
        <div className="card max-w-2xl text-ink-2">
          {admin ? "Aucune équipe pour l'instant : créez la première." : <>Vous ne faites partie d'aucune équipe pour l'instant.<span className="mt-1 block text-sm text-ink-3">Quand un responsable ou un administrateur vous invite, l'invitation apparaît ici, sur le tableau de bord et dans la cloche des notifications.</span></>}
        </div>
      ) : (
        <ul aria-label={admin ? "Équipes" : "Mes équipes"} className="stagger grid max-w-4xl gap-2 sm:grid-cols-2">
          {list.map((t) => (
            <li key={t.id} className="card flex items-center gap-2 p-2">
              <Link to={`/equipes/${t.id}`} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-3 py-2 transition-colors duration-200 hover:bg-surface-2/60">
                <UsersIcon aria-hidden className="size-[18px] shrink-0 text-ink-2" strokeWidth={1.5} />
                <span className="min-w-0 flex-1"><span className="block truncate">{t.name}</span><span className="block text-sm text-ink-3">{t.sub}</span></span>
                <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-3" strokeWidth={1.5} />
              </Link>
              {t.manage && (
                <Link to={membersTab(t.id)} className="btn-ghost h-9 shrink-0 px-2 text-sm" aria-label={`Gérer les membres de ${t.name}`} title="Gérer les membres">
                  <Settings2 aria-hidden />Gérer
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
