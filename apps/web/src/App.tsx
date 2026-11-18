import type { Me } from "@vaeom/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Navigate, Route, Routes } from "react-router";
import { api, setCsrf } from "./api";
import { Layout } from "./components/Layout";
import { Account } from "./pages/Account";
import { Audit } from "./pages/Audit";
import { Login } from "./pages/Login";
import { Setup } from "./pages/Setup";
import { Tasks } from "./pages/Tasks";
import { Updates } from "./pages/Updates";

export function App() {
  const qc = useQueryClient();
  const setup = useQuery({ queryKey: ["setup"], queryFn: api.setupRequired });
  const me = useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      const m = await api.me().catch(() => null);
      if (m) setCsrf(m.csrfToken);
      return m;
    },
    enabled: setup.data?.required === false,
  });

  const onAuth = (m: Me) => {
    setCsrf(m.csrfToken);
    qc.setQueryData(["me"], m);
    qc.setQueryData(["setup"], { required: false });
  };

  if (setup.isLoading || me.isLoading) return <p className="p-8 text-sm text-zinc-500">Chargement…</p>;
  if (setup.isError) return <p className="p-8 text-sm text-red-600">Serveur injoignable.</p>;
  if (setup.data?.required) return <Setup onDone={onAuth} />;
  if (!me.data) return <Login onDone={onAuth} />;

  const admin = me.data.role === "admin";
  return (
    <Layout me={me.data}>
      <Routes>
        <Route path="/" element={<Tasks />} />
        <Route path="/compte" element={<Account />} />
        {admin && <Route path="/admin/mises-a-jour" element={<Updates />} />}
        {admin && <Route path="/admin/audit" element={<Audit />} />}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}
