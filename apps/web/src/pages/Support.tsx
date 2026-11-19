import { type Me, TICKET_CATEGORIES, type TicketSummary } from "@vaeom/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, LifeBuoy, Plus, Send, X } from "lucide-react";
import { type FormEvent, useState } from "react";
import { api } from "../api";
import { ErrorText, Field, PageHeader } from "../components/Form";

const STATUS: Record<TicketSummary["status"], { label: string; cls: string }> = {
  ouvert: { label: "Ouvert", cls: "bg-accent-soft/60 text-ink" },
  en_cours: { label: "En cours", cls: "bg-surface-2 text-ink" },
  resolu: { label: "Résolu", cls: "bg-[#dcebdc] text-ok" },
};
const cat = (id: string) => TICKET_CATEGORIES.find((c) => c.id === id)?.label ?? id;
const when = (iso: string) => new Date(iso).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function Support({ me }: { me: Me }) {
  const admin = me.role === "admin";
  const q = useQuery({ queryKey: ["tickets"], queryFn: api.tickets });
  const [current, setCurrent] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  return (
    <>
      <PageHeader title="Support"
        intro={admin ? "Les demandes de tous les utilisateurs. Répondez ici ; l'auteur voit la réponse dans son espace Support." : "Une question, un problème, une idée ? Écrivez à l'équipe qui administre l'outil."}
        actions={!creating && current === null && <button className="btn-primary" onClick={() => setCreating(true)}><Plus aria-hidden />Nouvelle demande</button>} />
      {creating && <NewTicket onDone={(id) => { setCreating(false); setCurrent(id); }} onCancel={() => setCreating(false)} />}
      {current !== null ? (
        <Thread id={current} admin={admin} onBack={() => setCurrent(null)} />
      ) : (
        <div className="card max-w-4xl p-0">
          <ErrorText error={q.error} />
          {q.isSuccess && q.data.length === 0 && (
            <div className="flex items-center gap-3 p-6 text-ink-2"><LifeBuoy aria-hidden className="size-5" strokeWidth={1.5} />Aucune demande pour l'instant.</div>
          )}
          <ul>
            {q.data?.map((t) => (
              <li key={t.id} className="border-b hairline last:border-0">
                <button onClick={() => setCurrent(t.id)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-left transition-colors duration-200 hover:bg-surface-2/50">
                  <span className={`rounded-md px-2 py-0.5 text-sm ${STATUS[t.status].cls}`}>{STATUS[t.status].label}</span>
                  <span className="min-w-0 flex-1 truncate text-ink">{t.subject}</span>
                  <span className="text-sm text-ink-2">{cat(t.category)}</span>
                  {admin && <span className="text-sm text-ink-2">{t.author}</span>}
                  <span className="meta">{t.messages} message{t.messages > 1 ? "s" : ""} · {when(t.updatedAt)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function NewTicket({ onDone, onCancel }: { onDone: (id: number) => void; onCancel: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ subject: "", category: "question", body: "" });
  const m = useMutation({ mutationFn: () => api.createTicket(f), onSuccess: (t) => { qc.invalidateQueries({ queryKey: ["tickets"] }); onDone(t.id); } });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (f.subject.trim().length >= 3 && f.body.trim()) m.mutate();
  };
  return (
    <form onSubmit={submit} className="card mb-6 max-w-3xl space-y-4">
      <h2>Nouvelle demande</h2>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_220px]">
        <Field label="Sujet" required minLength={3} maxLength={120} autoFocus placeholder="Je n'arrive pas à…" value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} />
        <div>
          <label className="label" htmlFor="cat">Catégorie</label>
          <select id="cat" className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
            {TICKET_CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </div>
      </div>
      <div>
        <label className="label" htmlFor="body">Message</label>
        <textarea id="body" className="input h-32 py-2" maxLength={5000} required value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })}
          placeholder="Ce que vous faisiez, ce qui s'est passé, le message affiché. N'indiquez jamais de mot de passe." />
      </div>
      <ErrorText error={m.error} />
      <div className="flex gap-2">
        <button className="btn-primary" disabled={m.isPending || f.subject.trim().length < 3 || !f.body.trim()}><Send aria-hidden />Envoyer</button>
        <button type="button" className="btn-ghost" onClick={onCancel}><X aria-hidden />Annuler</button>
      </div>
    </form>
  );
}

function Thread({ id, admin, onBack }: { id: number; admin: boolean; onBack: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["ticket", id], queryFn: () => api.ticket(id) });
  const [body, setBody] = useState("");
  const done = (t: Awaited<ReturnType<typeof api.ticket>>) => {
    qc.setQueryData(["ticket", id], t);
    qc.invalidateQueries({ queryKey: ["tickets"] });
  };
  const reply = useMutation({ mutationFn: () => api.replyTicket(id, body), onSuccess: (t) => { setBody(""); done(t); } });
  const status = useMutation({ mutationFn: (s: "ouvert" | "en_cours" | "resolu") => api.setTicketStatus(id, s), onSuccess: done });
  const t = q.data;
  return (
    <div className="max-w-3xl space-y-4">
      <button className="btn-ghost -ml-2" onClick={onBack}><ArrowLeft aria-hidden />Toutes les demandes</button>
      <ErrorText error={q.error ?? reply.error ?? status.error} />
      {t && (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="mr-auto">{t.subject}</h2>
            <span className={`rounded-md px-2 py-0.5 text-sm ${STATUS[t.status].cls}`}>{STATUS[t.status].label}</span>
            {admin && (
              <select aria-label="Statut" className="input h-8 w-auto py-0 text-sm" value={t.status} onChange={(e) => status.mutate(e.target.value as "ouvert" | "en_cours" | "resolu")}>
                <option value="ouvert">Ouvert</option><option value="en_cours">En cours</option><option value="resolu">Résolu</option>
              </select>
            )}
          </div>
          <p className="text-sm text-ink-2">{cat(t.category)} · ouvert par {t.author} le {when(t.createdAt)}</p>
          <ol className="space-y-3">
            {t.thread.map((m) => (
              <li key={m.id} className={`card p-4 ${m.staff ? "ml-8 bg-accent-soft/25" : "mr-8"}`}>
                <p className="mb-1.5 text-sm text-ink-2">{m.author}{m.staff && " · support"} · {when(m.createdAt)}</p>
                <p className="whitespace-pre-wrap text-ink">{m.body}</p>
              </li>
            ))}
          </ol>
          <form onSubmit={(e) => { e.preventDefault(); if (body.trim()) reply.mutate(); }} className="card space-y-3 p-4">
            <label className="label" htmlFor="reply">Répondre</label>
            <textarea id="reply" className="input h-24 py-2" maxLength={5000} value={body} onChange={(e) => setBody(e.target.value)} />
            <button className="btn-primary" disabled={!body.trim() || reply.isPending}><Send aria-hidden />Envoyer</button>
            {t.status === "resolu" && !admin && <p className="text-sm text-ink-3">Répondre rouvre la demande.</p>}
          </form>
        </>
      )}
    </div>
  );
}
