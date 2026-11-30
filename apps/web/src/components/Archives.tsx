import type { Task } from "@vaeom/shared";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Ban, Check, RotateCcw, Users } from "lucide-react";
import { api } from "../api";
import { ErrorText } from "./Form";
import { Halftone } from "./Halftone";
import { Skeleton } from "./Skeleton";
import { useToast } from "./Toast";

const when = (iso: string) => new Date(iso).toLocaleString("fr-FR", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/**
 * Tâches archivées (faites ou annulées depuis le délai choisi par leur auteur), la plus récente d'abord.
 * Sans `teamId` : mon calendrier personnel ; avec : celui de l'équipe. Restaurer = la remettre dans les listes,
 * sans changer son état ; le serveur vérifie le droit « Modifier » et relance le délai d'archivage.
 */
export function Archives({ teamId, teamName }: { teamId?: number; teamName?: (id: number | null) => string | undefined }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useInfiniteQuery({
    queryKey: ["archives", teamId ?? "moi"],
    queryFn: ({ pageParam }) => api.archives({ team: teamId, avant: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next ?? undefined,
  });
  const restore = useMutation({
    mutationFn: (t: Task) => api.restoreTask(t.id),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ["archives"] });
      void qc.invalidateQueries({ queryKey: ["tasks"] });
      toast({ message: r.archivedAt ? "Le serveur n'a pas restauré la tâche : rechargez la page" : <>« {r.title} » est de retour dans les tâches</> });
    },
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  if (q.isPending) return <Skeleton variant="page" />;
  return (
    <section aria-label="Tâches archivées" className="max-w-3xl">
      <ErrorText error={q.error ?? restore.error} />
      {items.length === 0 && q.isSuccess && (
        <div className="flex flex-col items-center gap-2 py-10 text-center text-sm text-ink-3">
          <Halftone shape="disque" cols={11} rows={11} className="size-10 text-dot opacity-40" />
          Aucune tâche archivée. Les tâches faites ou annulées arrivent ici après le délai réglé dans Compte → Affichage, ou dès que vous les archivez depuis leur carte.
        </div>
      )}
      <ul className="space-y-2">
        {items.map((t) => (
          <li key={t.id} className="card flex flex-wrap items-center gap-x-4 gap-y-2 p-3">
            <div className="min-w-0 flex-1">
              <p className="break-words font-medium text-ink-2 line-through">{t.title}</p>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-3">
                <span className="flex items-center gap-1">
                  {t.cancelled ? <Ban aria-hidden className="size-3.5" strokeWidth={1.5} /> : <Check aria-hidden className="size-3.5" strokeWidth={1.75} />}
                  {t.cancelled ? "Annulée" : t.doneAt ? `Faite le ${when(t.doneAt)}` : "Faite"}
                </span>
                {t.archivedAt && <span>archivée le {when(t.archivedAt)}</span>}
                {t.teamId && teamName?.(t.teamId) && <span className="flex items-center gap-1"><Users aria-hidden className="size-3.5" strokeWidth={1.5} />{teamName(t.teamId)}</span>}
              </p>
            </div>
            <button className="btn-secondary h-8 px-3 text-sm" disabled={!t.canRestore || restore.isPending} onClick={() => restore.mutate(t)}
              title={t.canRestore ? "Remettre la tâche dans les listes (son état ne change pas)" : "Droit « Archiver, restaurer » requis (ou « Ajouter » pour vos propres tâches, ou l'avoir archivée vous-même)"}>
              <RotateCcw aria-hidden />Restaurer
            </button>
          </li>
        ))}
      </ul>
      {q.hasNextPage && (
        <button className="btn-ghost mt-3" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
          {q.isFetchingNextPage ? "Chargement…" : "Afficher plus"}
        </button>
      )}
    </section>
  );
}
