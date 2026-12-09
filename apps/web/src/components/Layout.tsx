import { type Me, isStaff } from "@vaeom/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookOpen, CalendarDays, Check, CloudOff, LayoutDashboard, LifeBuoy, ListTodo, LogOut, Network, RefreshCw, ScrollText, Settings2, Share2, ShieldCheck, Sparkles, Tags, UserRound, Users, X,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router";
import { ApiError, api } from "../api";
import { usePrefs } from "../lib/prefs";
import { applyTheme } from "../lib/theme";
import { Brand } from "./Halftone";
import { NavSection, useNavSections } from "./NavSection";
import { Avatar, useMyPerson } from "./Avatar";
import { PastTaskPrompt } from "./PastTaskPrompt";
import { Reminders } from "./Reminders";
import { rememberLoadedVersion, useLiveEvents } from "../lib/live";

const link = ({ isActive }: { isActive: boolean }) =>
  `relative flex h-9 items-center gap-2.5 rounded-lg px-3 text-[0.9375rem] transition-colors duration-200 [&_svg]:size-[18px] [&_svg]:stroke-[1.5] ${
    isActive
      ? "bg-surface-2 text-ink before:absolute before:top-2 before:bottom-2 before:-left-3 before:w-0.5 before:rounded-full before:bg-accent"
      : "text-ink-2 hover:bg-surface-2/60 hover:text-ink"
  }`;

export function Layout({ me, children }: { me: Me; children: ReactNode }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const version = useQuery({ queryKey: ["version"], queryFn: api.version });
  const teams = useQuery({ queryKey: ["my-teams"], queryFn: api.myTeams });
  const person = useMyPerson();
  // Temps réel : cloche, invitations, tâches… relues dès que le serveur le signale ; nouvelle version, indisponibilité.
  const live = useLiveEvents();
  // Version de la page chargée : première réponse de /api/version (comparée à celle que le flux annonce après une mise à jour).
  useEffect(() => { if (version.data?.version) rememberLoadedVersion(version.data.version); }, [version.data?.version]);
  const [hideUpdate, setHideUpdate] = useState<string | null>(null);
  const admin = me.role === "admin";
  const staff = isStaff(me.role);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const nav = useNavSections(pathname);
  const section = (id: Parameters<typeof nav.isOpen>[0]) => ({ id, open: nav.isOpen(id), onToggle: () => nav.toggle(id) });
  // Thème choisi dans Compte (préférence enregistrée par le serveur).
  const { prefs, ready } = usePrefs();
  useEffect(() => { if (ready) applyTheme(prefs.theme); }, [ready, prefs.theme]);
  // Déconnexion affichée seulement si le serveur l'a faite (ou si la session n'existait déjà plus : 401).
  const [logoutError, setLogoutError] = useState("");
  const logout = async () => {
    try {
      await api.logout();
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 401)) return setLogoutError(`Déconnexion impossible : ${(e as Error).message}`);
    }
    qc.setQueryData(["me"], null);
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" }); // après : la page reste abonnée à « me »
  };
  // « ? » ouvre l'aide depuis n'importe quelle page (hors champ de saisie et hors fenêtre ouverte).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.key !== "?" || e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable || document.querySelector("dialog[open]")) return;
      e.preventDefault();
      navigate("/aide");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate]);

  return (
    <div className="min-h-screen md:grid md:grid-cols-[16rem_minmax(0,1fr)]">
      <Backdrop />
      <aside className="relative z-10 flex flex-col gap-5 border-b hairline bg-surface/75 px-6 py-5 md:sticky md:top-0 md:h-screen md:overflow-x-hidden md:overflow-y-auto md:border-r md:border-b-0">
        <Brand />
        <div className="flex items-center gap-2">
        <NavLink to="/" end
          className={({ isActive }) => `flex h-11 min-w-0 flex-1 items-center gap-2 rounded-xl px-3 font-medium whitespace-nowrap transition-colors duration-200 [&_svg]:size-5 [&_svg]:stroke-[1.5] ${isActive ? "bg-ink text-paper" : "bg-surface-2 text-ink hover:bg-ink hover:text-paper"}`}>
          <LayoutDashboard aria-hidden />Tableau de bord
        </NavLink>
        <Reminders />
        </div>
        <nav aria-label="Navigation principale" className="flex flex-col gap-5">
          {/* Le personnel et l'équipe sont séparés : chaque équipe a son propre espace (tâches, agenda, étiquettes, membres). */}
          <NavSection title="Personnel" {...section("personnel")}>
            <NavLink to="/agenda" className={link}><CalendarDays aria-hidden />Mon agenda</NavLink>
            <NavLink to="/taches" className={link}><ListTodo aria-hidden />Mes tâches</NavLink>
            <NavLink to="/etiquettes" className={link}><Tags aria-hidden />Mes étiquettes</NavLink>
            <NavLink to="/partages" className={link}><Share2 aria-hidden />Partages</NavLink>
          </NavSection>
          <NavSection title="Équipe" {...section("equipe")}>
            <NavLink to="/equipes" end className={link}><Network aria-hidden />{staff ? "Équipes" : "Mes équipes"}</NavLink>
            {teams.data?.map((t) => (
              <NavLink key={t.id} to={`/equipes/${t.id}`} className={link} title={`Espace de l'équipe ${t.name}`}><Users aria-hidden /><span className="truncate">{t.name}</span></NavLink>
            ))}
            {teams.isSuccess && teams.data.length === 0 && <p className="px-3 py-1 text-sm text-ink-3">Vous ne faites partie d'aucune équipe pour l'instant.</p>}
          </NavSection>
          {staff && (
            <NavSection title="Administration" {...section("administration")}>
              <NavLink to="/admin/utilisateurs" className={link}><Users aria-hidden />Utilisateurs</NavLink>
              {admin && <NavLink to="/admin/parametres" className={link}><Settings2 aria-hidden />Paramètres</NavLink>}
              <NavLink to="/admin/audit" className={link}><ScrollText aria-hidden />Journal</NavLink>
              {admin && <NavLink to="/admin/mises-a-jour" className={link}><RefreshCw aria-hidden />Mises à jour</NavLink>}
              {admin && <NavLink to="/admin/certificat" className={link}><ShieldCheck aria-hidden />Certificat</NavLink>}
            </NavSection>
          )}
          <NavSection title="Aide" {...section("aide")}>
            <NavLink to="/aide" className={link}><BookOpen aria-hidden />Documentation</NavLink>
            <NavLink to="/support" className={link}><LifeBuoy aria-hidden />Support</NavLink>
          </NavSection>
        </nav>
        <div className="mt-auto space-y-2 border-t hairline pt-4">
          <NavLink to="/compte" className={link}>
            {person.data ? <Avatar p={person.data} size={22} /> : <UserRound aria-hidden />}
            <span className="min-w-0">
              <span className="block truncate">{me.displayName}</span>
            </span>
          </NavLink>
          {confirmLogout ? (
            <div role="group" aria-label="Confirmer la déconnexion" className="space-y-2 rounded-lg bg-danger-soft p-2.5">
              <p className="px-1 text-sm text-ink">Se déconnecter ?</p>
              {logoutError && <p role="alert" className="px-1 text-sm text-danger">{logoutError}</p>}
              <div className="flex gap-1.5">
                <button className="btn h-8 flex-1 bg-danger px-2 text-sm text-on-danger hover:bg-danger-hover" onClick={logout}><Check aria-hidden />Oui</button>
                <button className="btn-ghost h-8 flex-1 px-2 text-sm" autoFocus onClick={() => setConfirmLogout(false)}><X aria-hidden />Annuler</button>
              </div>
            </div>
          ) : (
            <button className="btn h-9 w-full justify-start px-3 text-[0.9375rem] text-danger hover:bg-danger-soft" onClick={() => setConfirmLogout(true)}>
              <LogOut aria-hidden />Déconnexion
            </button>
          )}
          <hr className="border-0 border-t-2 hairline" />
          <p className="meta px-3">Version {version.data?.version ?? "…"}</p>
          {/* Temps réel indisponible (limite atteinte, serveur saturé, réseau) : les données restent consultables, relues moins vite. */}
          <p role="status" aria-live="polite" className="meta flex items-center gap-1.5 px-3 empty:hidden">
            {live.degraded && <><CloudOff aria-hidden className="size-3.5 shrink-0" />Temps réel indisponible : nouvel essai automatique</>}
          </p>
        </div>
      </aside>
      <PastTaskPrompt meId={me.id} />
      {/* Nouvelle version installée sur le serveur pendant que la page était ouverte : rechargement proposé, jamais imposé. */}
      <div role="status" aria-live="polite" className="fixed inset-x-4 bottom-4 z-50 mx-auto max-w-lg empty:hidden">
        {live.newVersion && hideUpdate !== live.newVersion && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border hairline bg-surface p-3 shadow-lg">
            <Sparkles aria-hidden className="size-5 shrink-0 text-accent" />
            <p className="min-w-0 flex-1 text-sm text-ink">Nouvelle version installée ({live.newVersion}) : rechargez la page pour en profiter.</p>
            <button type="button" className="btn h-9 bg-accent px-3 text-sm text-on-accent hover:bg-accent-hover" onClick={() => window.location.reload()}><RefreshCw aria-hidden />Recharger</button>
            <button type="button" className="btn-ghost h-9 px-2 text-sm" aria-label="Masquer : recharger plus tard" title="Plus tard" onClick={() => setHideUpdate(live.newVersion)}><X aria-hidden /></button>
          </div>
        )}
      </div>
      <main key={pathname.split("/")[1]} className="enter relative z-10 mx-auto w-full max-w-[110rem] px-6 py-8 md:px-10">{children}</main>
    </div>
  );
}

/** Décor discret : dégradé chaud très doux, une forme tramée et deux cercles fins, fixes, sans interaction. */
function Backdrop() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
      <div className="absolute inset-0 bg-[linear-gradient(160deg,color-mix(in_srgb,var(--color-surface)_90%,transparent)_0%,transparent_35%,transparent_65%,color-mix(in_srgb,var(--color-accent-soft)_18%,transparent)_100%)]" />
      <div className="absolute -top-40 -right-32 size-[520px] rounded-full bg-[radial-gradient(circle,color-mix(in_srgb,var(--color-dot)_14%,transparent)_1.1px,transparent_1.6px)] bg-[length:9px_9px] [mask-image:radial-gradient(circle,black_20%,transparent_70%)]" />
      <div className="absolute -bottom-48 left-[20%] size-[460px] rounded-full border border-[color-mix(in_srgb,var(--color-shadow)_6%,transparent)]" />
      <div className="absolute -bottom-24 left-[calc(20%+60px)] size-[340px] rounded-full border border-[color-mix(in_srgb,var(--color-shadow)_5%,transparent)]" />
    </div>
  );
}
