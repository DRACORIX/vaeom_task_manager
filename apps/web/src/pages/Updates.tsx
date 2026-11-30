import type { UpdateStatus } from "@vaeom/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, LoaderCircle, RefreshCw, TriangleAlert, X } from "lucide-react";
import { useState } from "react";
import { api } from "../api";
import { ErrorText, PageHeader } from "../components/Form";

const BUSY = new Set(["checking", "pulling", "verifying", "applying", "healthcheck"]);
const TONE: Record<string, string> = { done: "text-ok", available: "text-accent", rolled_back: "text-ink-2", error: "text-danger" };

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
  const row = (k: string, v: React.ReactNode) => (
    <div className="flex justify-between gap-6 border-b hairline py-2.5 last:border-0">
      <dt className="text-ink-2">{k}</dt>
      <dd className="text-right tabular-nums">{v}</dd>
    </div>
  );

  return (
    <>
      <PageHeader title="Mises à jour" intro="L'outil passe directement à la dernière version ; chaque image est vérifiée (signature Sigstore) avant installation." />
      <div className="grid max-w-5xl items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="card space-y-4">
          <dl>
            {row("Version installée", s?.current ?? "…")}
            {row("Dernière version publiée", s?.latest ?? (s ? "à jour" : "…"))}
            {row("Mise à jour automatique", s ? (s.autoUpdate ? "activée" : "désactivée") : "…")}
            {row("Dernière vérification", s?.checkedAt ? new Date(s.checkedAt).toLocaleString("fr-FR") : "jamais")}
          </dl>
          {s?.message && (
            <p role="status" className={`flex items-center gap-2 text-sm ${TONE[s.phase] ?? "text-ink-2"}`}>
              {busy && <LoaderCircle aria-hidden className="size-4 animate-spin [animation-duration:2s]" strokeWidth={1.5} />}{s.message}
            </p>
          )}
          {s?.deploy?.rerunInstall && <RerunInstall />}
          <ErrorText error={q.error ?? check.error ?? apply.error} />
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn-secondary" disabled={busy || check.isPending} onClick={() => check.mutate()}><RefreshCw aria-hidden />Vérifier maintenant</button>
            {s?.available && !confirm && (
              <button className="btn-primary" disabled={busy} onClick={() => setConfirm(true)}><Download aria-hidden />Mettre à jour vers {s.latest}</button>
            )}
          </div>
          {confirm && (
            <div className="space-y-3 rounded-lg bg-surface-2 p-4 text-sm">
              <p>Le service sera indisponible environ une minute. En cas d'échec, l'ancienne version revient seule.</p>
              <div className="flex gap-2">
                <button className="btn-primary" disabled={apply.isPending} onClick={() => apply.mutate()}><Download aria-hidden />Confirmer</button>
                <button className="btn-ghost" onClick={() => setConfirm(false)}><X aria-hidden />Annuler</button>
              </div>
            </div>
          )}
        </div>
        <div className="card">
          <h2 className="mb-3">Historique</h2>
          {!s?.history.length ? (
            <p className="text-sm text-ink-3">Aucune mise à jour effectuée</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {[...s.history].reverse().map((h) => (
                <li key={h.at} className="flex flex-wrap justify-between gap-x-3 border-b hairline pb-2 last:border-0">
                  <span className="tabular-nums">{h.from} → {h.to}</span>
                  <span className={TONE[h.result === "ok" ? "done" : h.result] ?? ""}>
                    {h.result === "ok" ? "réussie" : h.result === "rolled_back" ? "annulée, retour arrière" : "échec"}
                  </span>
                  <span className="meta w-full">{new Date(h.at).toLocaleString("fr-FR")}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </>
  );
}

/** La version en service attend des fichiers d'installation plus récents (deploy/DEPLOY_VERSION) : le bouton ne les pose pas. */
export function RerunInstall() {
  return (
    <div role="status" className="space-y-2 rounded-lg bg-surface-2 p-4 text-sm">
      <p className="flex items-start gap-2">
        <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-accent" strokeWidth={1.5} />
        Cette version demande aussi de relancer install.sh sur le serveur (unités systemd, règles, configuration). Téléchargez d'abord le nouveau install.sh : une ancienne copie ne pose pas tout.
        L'application fonctionne en attendant, mais aucune mise à jour automatique ne s'applique d'ici là.
      </p>
      <pre className="overflow-x-auto rounded bg-surface px-3 py-2"><code>sudo bash install.sh</code></pre>
    </div>
  );
}
