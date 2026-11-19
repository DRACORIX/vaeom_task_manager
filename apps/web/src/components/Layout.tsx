import type { Me } from "@vaeom/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { hasPerm } from "@vaeom/shared";
import { CalendarDays, CircleHelp, ListTodo, LogOut, Network, RefreshCw, ScrollText, Settings2, UserRound, Users } from "lucide-react";
import { type ReactNode, useEffect } from "react";
import { NavLink, useNavigate } from "react-router";
import { api } from "../api";
import { Brand } from "./Halftone";

const link = ({ isActive }: { isActive: boolean }) =>
  `relative flex h-9 items-center gap-2.5 rounded-lg px-3 text-[0.9375rem] transition-colors duration-200 [&_svg]:size-[18px] [&_svg]:stroke-[1.5] ${
    isActive
      ? "bg-surface-2 text-ink before:absolute before:top-2 before:bottom-2 before:-left-3 before:w-0.5 before:rounded-full before:bg-accent"
      : "text-ink-2 hover:bg-surface-2/60 hover:text-ink"
  }`;

export function Layout({ me, children }: { me: Me; children: ReactNode }) {
  const qc = useQueryClient();
  const version = useQuery({ queryKey: ["version"], queryFn: api.version });
  const admin = me.role === "admin";
  const myTeams = useQuery({ queryKey: ["my-teams"], queryFn: api.myTeams });
  const manages = (myTeams.data ?? []).some((t) => hasPerm(t.perms, "gerer"));
  const navigate = useNavigate();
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
  const logout = async () => {
    await api.logout().catch(() => {});
    qc.setQueryData(["me"], null);
  };
  return (
    <div className="min-h-screen md:grid md:grid-cols-[248px_minmax(0,1fr)]">
      <aside className="flex flex-col gap-6 border-b hairline bg-surface/70 px-6 py-5 md:sticky md:top-0 md:h-screen md:border-r md:border-b-0">
        <Brand />
        <nav aria-label="Navigation principale" className="flex flex-wrap gap-1 md:flex-col">
          <NavLink to="/" end className={link}><CalendarDays aria-hidden />Agenda</NavLink>
          <NavLink to="/taches" className={link}><ListTodo aria-hidden />Tâches</NavLink>
          {!admin && manages && <NavLink to="/equipes" className={link}><Network aria-hidden />Mes équipes</NavLink>}
          <NavLink to="/aide" className={link}><CircleHelp aria-hidden />Aide</NavLink>
          {admin && (
            <>
              <p className="mt-5 mb-1 hidden px-3 text-sm text-ink-3 md:block">Administration</p>
              <NavLink to="/admin/utilisateurs" className={link}><Users aria-hidden />Utilisateurs</NavLink>
              <NavLink to="/equipes" className={link}><Network aria-hidden />Équipes</NavLink>
              <NavLink to="/admin/parametres" className={link}><Settings2 aria-hidden />Paramètres</NavLink>
              <NavLink to="/admin/audit" className={link}><ScrollText aria-hidden />Journal</NavLink>
              <NavLink to="/admin/mises-a-jour" className={link}><RefreshCw aria-hidden />Mises à jour</NavLink>
            </>
          )}
        </nav>
        <div className="mt-auto space-y-3 border-t hairline pt-4">
          <NavLink to="/compte" className={link}>
            <UserRound aria-hidden />
            <span className="min-w-0">
              <span className="block truncate">{me.displayName}</span>
              {me.displayName !== me.username && <span className="block truncate text-sm text-ink-3">{me.username}</span>}
            </span>
          </NavLink>
          <button className="btn-ghost h-9 w-full justify-start px-3 text-[0.9375rem]" onClick={logout}><LogOut aria-hidden />Déconnexion</button>
          <p className="meta px-3">Version {version.data?.version ?? "…"}</p>
        </div>
      </aside>
      <main className="enter mx-auto w-full max-w-[1360px] px-6 py-8 md:px-10">{children}</main>
    </div>
  );
}
