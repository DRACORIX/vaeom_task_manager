import { type Task, formatDuration } from "@vaeom/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, CalendarDays, Flag, Flame, Hourglass, Plus, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { api } from "../api";
import { ErrorText, PageHeader } from "../components/Form";
import { Halftone } from "../components/Halftone";
import { LabelBadge } from "../components/LabelBadge";

const short = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

const COLS: { key: Task["status"]; label: string; empty: string }[] = [
  { key: "a_faire", label: "À faire", empty: "Rien en attente" },
  { key: "en_cours", label: "En cours", empty: "Rien en cours" },
  { key: "fait", label: "Fait", empty: "Rien de terminé pour l'instant" },
];

export function Tasks() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["tasks", "all"], queryFn: () => api.tasks() });
  const invalidate = () => qc.invalidateQueries({ queryKey: ["tasks"] });
  const create = useMutation({ mutationFn: api.createTask, onSuccess: invalidate });
  const patch = useMutation({ mutationFn: ({ id, status }: { id: number; status: Task["status"] }) => api.patchTask(id, { status }), onSuccess: invalidate });
  const del = useMutation({ mutationFn: api.deleteTask, onSuccess: invalidate });
  const [title, setTitle] = useState("");

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    create.mutate({ title }, { onSuccess: () => setTitle("") });
  };

  return (
    <>
      <PageHeader title="Tâches" />
      <form onSubmit={submit} className="mb-6 flex max-w-3xl gap-2">
        <input className="input" placeholder="Nouvelle tâche" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Titre de la nouvelle tâche" />
        <button className="btn-primary shrink-0" disabled={create.isPending || !title.trim()}><Plus aria-hidden />Ajouter</button>
      </form>
      <ErrorText error={q.error ?? create.error ?? patch.error ?? del.error} />
      <div className="grid gap-5 md:grid-cols-3">
        {COLS.map((c, i) => {
          const items = (q.data ?? []).filter((t) => t.status === c.key);
          return (
            <section key={c.key} aria-labelledby={`col-${c.key}`} className="rounded-xl border hairline bg-surface/60 p-4">
              <h2 id={`col-${c.key}`} className="mb-3 flex items-baseline justify-between px-1 text-lg">
                {c.label} <span className="meta font-sans">{items.length}</span>
              </h2>
              {items.length === 0 && q.isSuccess && (
                <div className="flex flex-col items-center gap-2 py-8 text-sm text-ink-3">
                  <Halftone shape="disque" cols={11} rows={11} className="size-10 text-dot opacity-40" />
                  {c.empty}
                </div>
              )}
              <ul className="space-y-2">
                {items.map((t) => (
                  <li key={t.id} className="group card p-3">
                    <p className="flex items-start gap-1.5 break-words">{t.important && <Flame aria-label="Importante" className="mt-1 size-4 shrink-0 text-danger" strokeWidth={1.5} />}{t.title}</p>
                    {(t.date || t.deadlineDate || t.estimateMinutes || t.labels.length > 0) && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-2">
                        {t.date ? <span className="flex items-center gap-1"><CalendarDays aria-hidden className="size-3.5" strokeWidth={1.5} />{short(t.date)}{t.startTime && ` · ${t.startTime}`}</span>
                          : <span className="flex items-center gap-1 text-ink-3"><CalendarDays aria-hidden className="size-3.5" strokeWidth={1.5} />à planifier</span>}
                        {t.deadlineDate && <span className="flex items-center gap-1"><Flag aria-hidden className="size-3.5" strokeWidth={1.5} />avant le {short(t.deadlineDate)}</span>}
                        {t.estimateMinutes && <span className="flex items-center gap-1"><Hourglass aria-hidden className="size-3.5" strokeWidth={1.5} />≈ {formatDuration(t.estimateMinutes)}</span>}
                        {t.labels.map((l) => <LabelBadge key={l.id} label={l} />)}
                      </div>
                    )}
                    <div className="mt-2 flex items-center gap-1 opacity-80 transition-opacity duration-300 group-focus-within:opacity-100 group-hover:opacity-100">
                      {i > 0 && (
                        <button className="btn-icon" title={`Vers « ${COLS[i - 1]!.label} »`} aria-label={`Déplacer « ${t.title} » vers ${COLS[i - 1]!.label}`}
                          onClick={() => patch.mutate({ id: t.id, status: COLS[i - 1]!.key })}><ArrowLeft aria-hidden /></button>
                      )}
                      {i < COLS.length - 1 && (
                        <button className="btn-icon" title={`Vers « ${COLS[i + 1]!.label} »`} aria-label={`Déplacer « ${t.title} » vers ${COLS[i + 1]!.label}`}
                          onClick={() => patch.mutate({ id: t.id, status: COLS[i + 1]!.key })}><ArrowRight aria-hidden /></button>
                      )}
                      <button className="btn-icon ml-auto hover:text-danger" title="Supprimer" aria-label={`Supprimer ${t.title}`} onClick={() => del.mutate(t.id)}>
                        <Trash2 aria-hidden />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </>
  );
}
