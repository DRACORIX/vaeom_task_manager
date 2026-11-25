import { type CalendarShare, SHARE_PERM_IDS, TEAM_PERMS } from "@vaeom/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, LogOut, Search, Send, Trash2, X } from "lucide-react";
import { useState } from "react";
import { api } from "../api";
import { ErrorText, PageHeader } from "../components/Form";
import { DiffText, RightsBar } from "../components/PermsReview";
import { useToast } from "../components/Toast";

const PERMS = TEAM_PERMS.filter((p) => (SHARE_PERM_IDS as readonly string[]).includes(p.id));
const permText = (perms: number) => PERMS.filter((p) => (perms & p.bit) === p.bit).map((p) => p.label.replace(" le calendrier", "")).join(", ");

/**
 * Partager son calendrier personnel avec une personne : invitation, droits choisis, retrait à tout moment.
 * Le serveur applique les droits ; cette page ne fait que les afficher et les demander.
 */
export function Shares() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["shares"], queryFn: api.shares });
  const refresh = () => qc.invalidateQueries({ queryKey: ["shares"] });
  const [search, setSearch] = useState("");
  const [perms, setPerms] = useState(1);
  const found = useQuery({ queryKey: ["user-search", search], queryFn: () => api.searchUsers(search), enabled: search.trim().length >= 2 });
  const invite = useMutation({
    mutationFn: (userId: number) => api.share({ userId, perms }),
    onSuccess: (s) => { refresh(); setSearch(""); toast({ message: `Invitation envoyée à ${s.userName}` }); },
  });
  const given = q.data?.given ?? [];
  const received = q.data?.received ?? [];
  return (
    <>
      <PageHeader title="Partages" intro="Donnez accès à votre calendrier personnel à une personne, avec les droits de votre choix. Elle accepte ou refuse ; vous retirez l'accès quand vous voulez." />
      <div className="grid items-start gap-5 xl:grid-cols-2">
        <section className="card space-y-4" aria-labelledby="h-partager">
          <h2 id="h-partager">Partager mon calendrier</h2>
          <fieldset>
            <legend className="label">Droits donnés</legend>
            <PermBoxes value={perms} onChange={setPerms} />
          </fieldset>
          <div className="relative max-w-md">
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" />
            <input type="search" className="input pl-9" placeholder="Nom ou identifiant (2 lettres au moins)" aria-label="Rechercher une personne" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          {found.data && (
            <ul className="divide-y hairline rounded-lg border hairline">
              {found.data.length === 0 && <li className="px-3 py-2 text-sm text-ink-3">Personne ne correspond</li>}
              {found.data.map((u) => {
                const already = given.some((g) => g.userId === u.id);
                return (
                  <li key={u.id} className="flex items-center justify-between gap-2 px-3 py-1.5">
                    <span>{u.displayName} <span className="text-sm text-ink-3">{u.username}</span></span>
                    <button className="btn-secondary h-8 px-3 text-sm" disabled={already || invite.isPending} title={already ? "Déjà partagé : modifiez ses droits ci-dessous" : undefined}
                      onClick={() => invite.mutate(u.id)}><Send aria-hidden />Inviter</button>
                  </li>
                );
              })}
            </ul>
          )}
          <ErrorText error={invite.error} />
          <h3 className="pt-2 text-base font-medium">Personnes qui ont accès</h3>
          {given.length === 0 ? <p className="text-sm text-ink-3">Personne pour l'instant.</p> : (
            <ul className="space-y-2">{given.map((s) => <Given key={s.id} s={s} onChange={refresh} />)}</ul>
          )}
          <p className="text-sm text-ink-3">Seules vos tâches personnelles (sans équipe) et vos absences sont partagées. Le motif d'une absence n'est montré que si vous cochez la personne dans l'absence.</p>
        </section>
        <section className="card space-y-3" aria-labelledby="h-recus">
          <h2 id="h-recus">Calendriers partagés avec moi</h2>
          {received.length === 0 ? <p className="text-sm text-ink-3">Aucun.</p> : (
            <ul className="space-y-2">{received.map((s) => <Received key={s.id} s={s} onChange={refresh} />)}</ul>
          )}
          <p className="text-sm text-ink-3">Une fois accepté, choisissez « Calendrier de … » dans la liste des calendriers de l'agenda.</p>
        </section>
      </div>
    </>
  );
}

function PermBoxes({ value, onChange, disabled = false }: { value: number; onChange: (v: number) => void; disabled?: boolean }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1.5">
      {PERMS.map((p) => (
        <label key={p.id} className={`flex items-center gap-1.5 text-sm ${p.id === "voir" ? "cursor-not-allowed text-ink-3" : "cursor-pointer"}`} title={p.id === "voir" ? "Toujours inclus" : undefined}>
          <input type="checkbox" className="size-4 accent-accent" disabled={disabled || p.id === "voir"} checked={(value & p.bit) === p.bit}
            onChange={(e) => onChange(e.target.checked ? value | p.bit : value & ~p.bit)} />{p.label}
        </label>
      ))}
    </div>
  );
}

function Given({ s, onChange }: { s: CalendarShare; onChange: () => void }) {
  const toast = useToast();
  // Cocher ou décocher ne change qu'un brouillon local ; l'envoi se fait après confirmation dans la page.
  const [draft, setDraft] = useState<number | null>(null);
  const [confirming, setConfirming] = useState(false);
  const value = draft ?? s.perms;
  const reset = () => { setDraft(null); setConfirming(false); };
  const patch = useMutation({
    mutationFn: (perms: number) => api.patchShare(s.id, perms),
    onSuccess: () => { reset(); onChange(); toast({ message: `Droits de ${s.userName} enregistrés` }); },
  });
  const del = useMutation({ mutationFn: () => api.deleteShare(s.id), onSuccess: () => { onChange(); toast({ message: `Accès de ${s.userName} retiré` }); } });
  return (
    <li className={`space-y-2 rounded-lg border p-3 ${value !== s.perms ? "border-accent" : "hairline"}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{s.userName} {!s.accepted && <span className="ml-1 rounded bg-surface-2 px-1.5 text-sm font-normal text-ink-2">en attente</span>}</span>
        <button className="btn-ghost h-8 px-2 text-sm hover:text-danger" disabled={del.isPending} onClick={() => del.mutate()}><Trash2 aria-hidden />Retirer</button>
      </div>
      <PermBoxes value={value} disabled={patch.isPending} onChange={(v) => { setConfirming(false); patch.reset(); setDraft(v === s.perms ? null : v); }} />
      <RightsBar count={value !== s.perms ? 1 : 0} confirming={confirming} pending={patch.isPending}
        onAsk={() => setConfirming(true)} onBack={() => setConfirming(false)} onCancel={() => { reset(); patch.reset(); }}
        onConfirm={() => patch.mutate(value)}
        summary={<DiffText before={s.perms} after={value} defs={PERMS} />} />
      <ErrorText error={patch.error ?? del.error} />
    </li>
  );
}

function Received({ s, onChange }: { s: CalendarShare; onChange: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const accept = useMutation({ mutationFn: () => api.acceptShare(s.id), onSuccess: () => { onChange(); qc.invalidateQueries({ queryKey: ["tasks"] }); toast({ message: `Calendrier de ${s.ownerName} ajouté` }); } });
  const leave = useMutation({ mutationFn: () => api.deleteShare(s.id), onSuccess: () => { onChange(); toast({ message: s.accepted ? `Vous ne voyez plus le calendrier de ${s.ownerName}` : "Invitation refusée" }); } });
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg border hairline p-3">
      <span><strong className="font-medium">{s.ownerName}</strong> <span className="text-sm text-ink-2">· {permText(s.perms)}</span></span>
      {s.accepted ? (
        <button className="btn-ghost h-8 px-2 text-sm" disabled={leave.isPending} onClick={() => leave.mutate()}><LogOut aria-hidden />Ne plus voir</button>
      ) : (
        <span className="flex gap-1">
          <button className="btn-primary h-8 px-3 text-sm" disabled={accept.isPending} onClick={() => accept.mutate()}><Check aria-hidden />Accepter</button>
          <button className="btn-ghost h-8 px-2 text-sm" disabled={leave.isPending} onClick={() => leave.mutate()}><X aria-hidden />Refuser</button>
        </span>
      )}
      <ErrorText error={accept.error ?? leave.error} />
    </li>
  );
}
