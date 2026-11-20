import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock3, History } from "lucide-react";
import { useNavigate } from "react-router";
import { api } from "../api";
import { TaskDetail } from "./TaskHover";

/**
 * Une tâche à créneau est passée sans être faite ni annulée : on demande quoi en faire (Faite, Déplacer, Annuler)
 * ou « Plus tard ». La liste vient du serveur (mes tâches terminées depuis moins de 7 jours, sans « Plus tard »).
 */
export function PastTaskPrompt({ meId }: { meId: number }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  // Clé sous « tasks » : toute modification de tâche rafraîchit aussi cette liste.
  const q = useQuery({ queryKey: ["tasks", "review"], queryFn: api.reviewTasks, refetchInterval: 60_000 });
  const refresh = () => qc.invalidateQueries({ queryKey: ["tasks"] });
  const later = useMutation({ mutationFn: api.reviewLater, onSuccess: refresh });
  const t = q.data?.[0];
  if (!t) return null;
  const more = (q.data?.length ?? 1) - 1;
  return (
    <section role="dialog" aria-label="Tâche passée" aria-live="polite" key={t.id}
      className="pop fixed right-4 bottom-4 z-[70] w-[min(360px,calc(100vw-2rem))] overflow-hidden rounded-xl border hairline bg-surface shadow-2xl">
      <p className="flex items-center gap-2 border-b hairline bg-accent-soft/60 px-4 py-2.5 text-sm font-medium text-ink">
        <History aria-hidden className="size-4 text-accent" strokeWidth={1.75} />
        C'est passé : qu'en faites-vous ?
        {more > 0 && <span className="ml-auto font-normal text-ink-3">+ {more} autre{more > 1 ? "s" : ""}</span>}
      </p>
      <TaskDetail task={t} meId={meId} onDone={refresh} onOpen={() => navigate(`/agenda?tache=${t.id}`)}
        extra={
          <button className="btn-ghost h-8 px-2 text-sm" disabled={later.isPending} onClick={() => later.mutate(t.id)} title="Ne plus demander pour cette tâche (sauf si elle est replanifiée)">
            <Clock3 aria-hidden />Plus tard
          </button>
        } />
    </section>
  );
}
