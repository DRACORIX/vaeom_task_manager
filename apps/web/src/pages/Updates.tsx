import type { UpdateStatus } from "@vaeom/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api";
import { ErrorText } from "../components/Form";

const BUSY = new Set(["checking", "pulling", "verifying", "applying", "healthcheck"]);
const TONE: Record<string, string> = {
  done: "text-green-700 dark:text-green-400",
  available: "text-blue-700 dark:text-blue-400",
  rolled_back: "text-amber-700 dark:text-amber-400",
  error: "text-red-700 dark:text-red-400",
};

export function Updates() {
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const q = useQuery({
    queryKey: ["update"],
    queryFn: api.updateStatus,
    refetchInterval: (query) => (BUSY.has((query.state.data as UpdateStatus | undefined)?.phase ?? "") ? 2000 : false),
    retry: (n) => n < 30,
    retryDelay: 3000,
  });
  const set = (s: UpdateStatus) => qc.setQueryData(["update"], s);
  const check = useMutation({ mutationFn: api.updateCheck, onSuccess: set });
  const apply = useMutation({ mutationFn: api.updateApply, onSuccess: (s) => { setConfirm(false); set(s); } });
  const s = q.data;
  const busy = !!s && BUSY.has(s.phase);

  return (
    <div className="max-w-2xl space-y-4">
      <h1 className="text-lg font-semibold">Mises à jour</h1>
      <div className="card space-y-3">
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <dt className="text-zinc-500">Version installée</dt><dd className="font-mono">{s?.current ?? "…"}</dd>
          <dt className="text-zinc-500">Dernière version publiée</dt><dd className="font-mono">{s?.latest ?? (s ? "à jour" : "…")}</dd>
          <dt className="text-zinc-500">Mise à jour automatique</dt><dd>{s ? (s.autoUpdate ? "activée (au démarrage et périodiquement)" : "désactivée") : "…"}</dd>
          <dt className="text-zinc-500">Dernière vérification</dt><dd>{s?.checkedAt ? new Date(s.checkedAt).toLocaleString("fr-FR") : "—"}</dd>
        </dl>
        {s?.message && <p role="status" className={`text-sm ${TONE[s.phase] ?? "text-zinc-600 dark:text-zinc-400"}`}>{busy && "⏳ "}{s.message}</p>}
        <ErrorText error={q.error ?? check.error ?? apply.error} />
        <div className="flex flex-wrap gap-2">
          <button className="btn-ghost" disabled={busy || check.isPending} onClick={() => check.mutate()}>Vérifier maintenant</button>
          {s?.available && !confirm && <button className="btn-primary" disabled={busy} onClick={() => setConfirm(true)}>Mettre à jour vers {s.latest}</button>}
          {confirm && (
            <span className="flex flex-wrap items-center gap-2 text-sm">
              Service indisponible environ une minute ; retour automatique en cas d'échec.
              <button className="btn-primary" disabled={apply.isPending} onClick={() => apply.mutate()}>Confirmer</button>
              <button className="btn-ghost" onClick={() => setConfirm(false)}>Annuler</button>
            </span>
          )}
        </div>
        <p className="text-xs text-zinc-500">Les versions intermédiaires sont sautées : la mise à jour va directement à la dernière version, les migrations de données manquantes s'appliquent dans l'ordre. Chaque image est vérifiée (signature Sigstore) avant installation.</p>
      </div>
      {!!s?.history.length && (
        <div className="card">
          <h2 className="mb-2 text-sm font-semibold">Historique</h2>
          <ul className="space-y-1 text-sm">
            {[...s.history].reverse().map((h) => (
              <li key={h.at} className="flex gap-3">
                <span className="text-zinc-500">{new Date(h.at).toLocaleString("fr-FR")}</span>
                <span className="font-mono">{h.from} → {h.to}</span>
                <span className={TONE[h.result === "ok" ? "done" : h.result] ?? ""}>{h.result === "ok" ? "réussie" : h.result === "rolled_back" ? "annulée (retour arrière)" : "échec"}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
