import type { Me } from "@vaeom/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { NavLink } from "react-router";
import { api } from "../api";

const link = ({ isActive }: { isActive: boolean }) =>
  `rounded-md px-3 py-1.5 text-sm ${isActive ? "bg-zinc-200 font-medium dark:bg-zinc-800" : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900"}`;

export function Layout({ me, children }: { me: Me; children: ReactNode }) {
  const qc = useQueryClient();
  const version = useQuery({ queryKey: ["version"], queryFn: api.version });
  const logout = async () => {
    await api.logout().catch(() => {});
    qc.setQueryData(["me"], null);
  };
  return (
    <div className="min-h-screen">
      <header className="border-b border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-4 py-3">
          <span className="mr-4 font-semibold">Vaeom Task Manager</span>
          <nav className="flex flex-wrap gap-1">
            <NavLink to="/" end className={link}>Tâches</NavLink>
            {me.role === "admin" && <NavLink to="/admin/mises-a-jour" className={link}>Mises à jour</NavLink>}
            {me.role === "admin" && <NavLink to="/admin/audit" className={link}>Journal</NavLink>}
            <NavLink to="/compte" className={link}>Compte</NavLink>
          </nav>
          <span className="ml-auto text-xs text-zinc-500">{me.username} · v{version.data?.version ?? "…"}</span>
          <button className="btn-ghost" onClick={logout}>Déconnexion</button>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
    </div>
  );
}
