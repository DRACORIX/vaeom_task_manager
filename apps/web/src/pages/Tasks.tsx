import type { Task } from "@vaeom/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { api } from "../api";
import { ErrorText } from "../components/Form";

const COLS: { key: Task["status"]; label: string }[] = [
  { key: "a_faire", label: "À faire" },
  { key: "en_cours", label: "En cours" },
  { key: "fait", label: "Fait" },
];

export function Tasks() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["tasks"], queryFn: api.tasks });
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
    <div className="space-y-4">
      <form onSubmit={submit} className="flex gap-2">
        <input className="input" placeholder="Nouvelle tâche…" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Titre de la tâche" />
        <button className="btn-primary shrink-0" disabled={create.isPending}>Ajouter</button>
      </form>
      <ErrorText error={q.error ?? create.error ?? patch.error ?? del.error} />
      <div className="grid gap-4 md:grid-cols-3">
        {COLS.map((c, i) => {
          const items = (q.data ?? []).filter((t) => t.status === c.key);
          return (
            <section key={c.key} className="card min-h-40">
              <h2 className="mb-3 flex items-center justify-between text-sm font-semibold">
                {c.label} <span className="text-xs font-normal text-zinc-500">{items.length}</span>
              </h2>
              <ul className="space-y-2">
                {items.map((t) => (
                  <li key={t.id} className="group rounded-md border border-zinc-200 p-2 text-sm dark:border-zinc-800">
                    <p className="break-words">{t.title}</p>
                    <div className="mt-2 flex gap-1 opacity-70 group-hover:opacity-100">
                      {i > 0 && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => patch.mutate({ id: t.id, status: COLS[i - 1]!.key })}>← {COLS[i - 1]!.label}</button>}
                      {i < COLS.length - 1 && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => patch.mutate({ id: t.id, status: COLS[i + 1]!.key })}>{COLS[i + 1]!.label} →</button>}
                      <button className="btn-danger ml-auto px-2 py-1 text-xs" onClick={() => del.mutate(t.id)} aria-label={`Supprimer ${t.title}`}>Supprimer</button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
