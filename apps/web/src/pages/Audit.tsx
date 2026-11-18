import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { ErrorText } from "../components/Form";

export function Audit() {
  const q = useQuery({ queryKey: ["audit"], queryFn: api.audit });
  return (
    <div className="space-y-4">
      <h1 className="text-lg font-semibold">Journal d'audit</h1>
      <ErrorText error={q.error} />
      <div className="card overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-zinc-200 text-zinc-500 dark:border-zinc-800">
            <tr><th className="px-3 py-2">Date</th><th className="px-3 py-2">Acteur</th><th className="px-3 py-2">Action</th><th className="px-3 py-2">IP</th><th className="px-3 py-2">Détail</th></tr>
          </thead>
          <tbody>
            {q.data?.map((a) => (
              <tr key={a.id} className="border-b border-zinc-100 last:border-0 dark:border-zinc-800/60">
                <td className="whitespace-nowrap px-3 py-1.5 text-zinc-500">{new Date(a.at).toLocaleString("fr-FR")}</td>
                <td className="px-3 py-1.5">{a.actor ?? "—"}</td>
                <td className="px-3 py-1.5 font-mono text-xs">{a.action}</td>
                <td className="px-3 py-1.5 text-zinc-500">{a.ip ?? ""}</td>
                <td className="px-3 py-1.5">{a.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
