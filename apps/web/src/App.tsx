import type { Me } from "@vaeom/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Navigate, Route, Routes } from "react-router";
import { api, setCsrf } from "./api";
import { Layout } from "./components/Layout";
import { Account } from "./pages/Account";
import { Agenda } from "./pages/Agenda";
import { Dashboard } from "./pages/Dashboard";
import { Labels } from "./pages/Labels";
import { Support } from "./pages/Support";
import { Help } from "./pages/Help";
import { Settings } from "./pages/Settings";
import { Teams } from "./pages/Teams";
import { Audit } from "./pages/Audit";
import { Login } from "./pages/Login";
import { Tasks } from "./pages/Tasks";
import { Register } from "./pages/Register";
import { Updates } from "./pages/Updates";
import { Users } from "./pages/Users";

export function App() {
  const qc = useQueryClient();
  const me = useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      const m = await api.me().catch(() => null);
      if (m) setCsrf(m.csrfToken);
      return m;
    },
  });

  const onAuth = (m: Me) => {
    setCsrf(m.csrfToken);
    qc.setQueryData(["me"], m);
  };

  if (me.isLoading) return <p className="p-8 text-sm text-ink-3">Chargement…</p>;
  if (!me.data)
    return (
      <Routes>
        <Route path="/inscription" element={<Register onDone={onAuth} />} />
        <Route path="*" element={<Login onDone={onAuth} />} />
      </Routes>
    );

  const admin = me.data.role === "admin";
  return (
    <Layout me={me.data}>
      <Routes>
        <Route path="/" element={<Dashboard me={me.data} />} />
        <Route path="/agenda" element={<Agenda me={me.data} />} />
        <Route path="/etiquettes" element={<Labels />} />
        <Route path="/support" element={<Support me={me.data} />} />
        <Route path="/taches" element={<Tasks me={me.data} />} />
        <Route path="/aide/:page?" element={<Help me={me.data} />} />
        <Route path="/equipes" element={<Teams me={me.data} />} />
        <Route path="/compte" element={<Account />} />
        {admin && <Route path="/admin/utilisateurs" element={<Users />} />}
        {admin && <Route path="/admin/parametres" element={<Settings />} />}
        {admin && <Route path="/admin/mises-a-jour" element={<Updates />} />}
        {admin && <Route path="/admin/audit" element={<Audit />} />}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}
