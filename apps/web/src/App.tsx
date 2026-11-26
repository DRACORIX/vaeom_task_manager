import { isStaff } from "@vaeom/shared";
import type { Me } from "@vaeom/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ComponentType, Suspense, lazy, useEffect, useState } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router";
import { api, onUnauthorized, setCsrf } from "./api";
import { Layout } from "./components/Layout";
import { PageError } from "./components/PageError";
import { Skeleton } from "./components/Skeleton";
import { Dashboard } from "./pages/Dashboard";
import { ForcePassword } from "./pages/ForcePassword";
import { Login } from "./pages/Login";

// Pages chargées à la demande : le premier affichage ne télécharge que le tableau de bord (moins de JS à analyser).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const page = <K extends string>(load: () => Promise<Record<K, ComponentType<any>>>, name: K) => lazy(() => load().then((m) => ({ default: m[name] })));
const Account = page(() => import("./pages/Account"), "Account");
const Agenda = page(() => import("./pages/Agenda"), "Agenda");
const Labels = page(() => import("./pages/Labels"), "Labels");
const Support = page(() => import("./pages/Support"), "Support");
const Help = page(() => import("./pages/Help"), "Help");
const Settings = page(() => import("./pages/Settings"), "Settings");
const Teams = page(() => import("./pages/Teams"), "Teams");
const TeamSpace = page(() => import("./pages/TeamSpace"), "TeamSpace");
const Audit = page(() => import("./pages/Audit"), "Audit");
const Tasks = page(() => import("./pages/Tasks"), "Tasks");
const Register = page(() => import("./pages/Register"), "Register");
const Updates = page(() => import("./pages/Updates"), "Updates");
const Certificate = page(() => import("./pages/Certificate"), "Certificate");
const Users = page(() => import("./pages/Users"), "Users");
const Shares = page(() => import("./pages/Shares"), "Shares");

export function App() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  // Filet des pages chargées à la demande : remis à zéro à chaque changement de page.
  const { pathname } = useLocation();
  const me = useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      const m = await api.me().catch(() => null);
      if (m) setCsrf(m.csrfToken);
      return m;
    },
  });

  // Session expirée (le serveur répond 401) : on vide les données en cache et on revient à la page de connexion (/).
  const [expired, setExpired] = useState(false);
  useEffect(() => onUnauthorized(() => {
    if (!qc.getQueryData(["me"])) return;
    qc.setQueryData(["me"], null);
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" }); // après : la page reste abonnée à « me »
    setExpired(true);
  }), [qc]);

  // Après connexion ou inscription : toujours le tableau de bord, jamais une adresse mémorisée (ex. une page d'administration).
  const onAuth = (m: Me) => {
    setCsrf(m.csrfToken);
    setExpired(false);
    qc.setQueryData(["me"], m);
    navigate("/", { replace: true });
  };

  if (me.isLoading) return <div className="p-8"><Skeleton variant="page" /></div>;
  if (!me.data)
    return (
      <PageError key={pathname}>
      <Suspense fallback={null}>
        <Routes>
          {/* Une seule page de connexion, à « / » : toute autre adresse (ex. /admin/utilisateurs) y redirige. */}
          <Route path="/" element={<Login onDone={onAuth} expired={expired} />} />
          <Route path="/inscription" element={<Register onDone={onAuth} />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
      </PageError>
    );

  // Mot de passe temporaire : rien d'autre tant qu'il n'est pas changé (le serveur l'impose de son côté).
  if (me.data.mustChangePassword)
    return <ForcePassword me={me.data} onDone={() => qc.invalidateQueries({ queryKey: ["me"] })} onLogout={() => { qc.setQueryData(["me"], null); qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" }); }} />;

  const admin = me.data.role === "admin";
  const staff = isStaff(me.data.role); // sous-admin : comptes utilisateurs, équipes, journal (le serveur l'impose)
  return (
    <Layout me={me.data}>
      <PageError key={pathname}>
      <Suspense fallback={<Skeleton variant="page" />}>
      <Routes>
        <Route path="/" element={<Dashboard me={me.data} />} />
        <Route path="/agenda" element={<Agenda me={me.data} />} />
        <Route path="/etiquettes" element={<Labels />} />
        <Route path="/partages" element={<Shares />} />
        <Route path="/support" element={<Support me={me.data} />} />
        <Route path="/taches" element={<Tasks me={me.data} />} />
        <Route path="/aide/:page?" element={<Help me={me.data} />} />
        <Route path="/equipes" element={<Teams me={me.data} />} />
        <Route path="/equipes/:id" element={<TeamSpace me={me.data} />} />
        <Route path="/compte" element={<Account />} />
        {staff && <Route path="/admin/utilisateurs" element={<Users me={me.data} />} />}
        {admin && <Route path="/admin/parametres" element={<Settings />} />}
        {admin && <Route path="/admin/mises-a-jour" element={<Updates />} />}
        {admin && <Route path="/admin/certificat" element={<Certificate />} />}
        {staff && <Route path="/admin/audit" element={<Audit canExport={me.data.role === "admin"} />} />}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
      </PageError>
    </Layout>
  );
}
