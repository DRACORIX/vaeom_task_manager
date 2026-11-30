import { Check, CircleHelp, ClipboardCopy, Eraser, MessageCircle, Sparkles, X } from "lucide-react";
import { type ComponentType, type ReactNode, useCallback, useId, useState } from "react";

/**
 * Outils communs des pages de propositions (développement uniquement) : une section par proposition,
 * un choix « Valider / Refuser / À discuter » mémorisé dans ce navigateur, et une réponse à copier.
 */
export type Cost = "S" | "S-M" | "M" | "L";
export type Proposal = {
  /** Lettre affichée et reprise dans la réponse (A, B, C…). */
  id: string;
  /** Repère dans l'étude (A1, A2…). */
  code: string;
  title: string;
  problem: string;
  what: string[];
  cost: Cost;
  deps: string;
  risks: string;
  /** Rang dans l'ordre conseillé (1 = d'abord). */
  order: number;
  /** Lot et version suggérés si la proposition est validée. */
  lot: string;
  recommended?: boolean;
  Mock: ComponentType;
};

export type Choice = "valide" | "refuse" | "discuter";
export type Answer = { choice: Choice | null; comment: string };
export type Answers = Record<string, Answer>;

export const CHOICES: { id: Choice; label: string; text: string; Icon: typeof Check }[] = [
  { id: "valide", label: "Valider", text: "validé", Icon: Check },
  { id: "refuse", label: "Refuser", text: "refusé", Icon: X },
  { id: "discuter", label: "À discuter", text: "à discuter", Icon: MessageCircle },
];

const COST_TEXT: Record<Cost, string> = { S: "S : quelques heures", "S-M": "S à M : un à deux jours", M: "M : quelques jours", L: "L : une semaine ou plus" };

export const storageKey = (slug: string) => `propositions.${slug}.v1`;

function readAnswers(slug: string): Answers {
  try {
    const raw = localStorage.getItem(storageKey(slug));
    const v: unknown = raw ? JSON.parse(raw) : {};
    if (!v || typeof v !== "object") return {};
    const out: Answers = {};
    for (const [k, a] of Object.entries(v as Record<string, Partial<Answer>>)) {
      const choice = CHOICES.some((c) => c.id === a?.choice) ? (a.choice as Choice) : null;
      out[k] = { choice, comment: typeof a?.comment === "string" ? a.comment.slice(0, 500) : "" };
    }
    return out;
  } catch {
    return {};
  }
}

/** Choix mémorisés dans ce navigateur (stockage indisponible : ils restent en mémoire le temps de la page). */
export function useAnswers(slug: string) {
  const [answers, setAnswers] = useState<Answers>(() => readAnswers(slug));
  const set = useCallback((id: string, patch: Partial<Answer>) => {
    setAnswers((prev) => {
      const next = { ...prev, [id]: { choice: null, comment: "", ...prev[id], ...patch } };
      try {
        localStorage.setItem(storageKey(slug), JSON.stringify(next));
      } catch {
        /* stockage indisponible : choix non mémorisé */
      }
      return next;
    });
  }, [slug]);
  return { answers, set };
}

/** Texte brut de la réponse, à coller dans la conversation. */
export function answerText(title: string, proposals: Proposal[], answers: Answers) {
  const lines = [`${title} : ma réponse`];
  for (const p of proposals) {
    const a = answers[p.id];
    const choice = CHOICES.find((c) => c.id === a?.choice)?.text ?? "sans réponse";
    const comment = a?.comment.trim() ? ` (${a.comment.trim().replace(/\s+/g, " ")})` : "";
    lines.push(`- ${p.id} [${p.code}] ${p.title} : ${choice}${comment}`);
  }
  const lots = suggestedLots(proposals, answers);
  lines.push(lots.length ? `Lots suggérés pour les éléments validés : ${lots.map((l) => `${l.lot} (${l.ids.join(", ")})`).join(" ; ")}` : "Aucun élément validé pour l'instant.");
  return lines.join("\n");
}

/** Lots des propositions validées, dans l'ordre conseillé ; plusieurs propositions peuvent partager un lot. */
export function suggestedLots(proposals: Proposal[], answers: Answers) {
  const out: { lot: string; ids: string[] }[] = [];
  for (const p of [...proposals].sort((a, b) => a.order - b.order)) {
    if (answers[p.id]?.choice !== "valide") continue;
    const hit = out.find((l) => l.lot === p.lot);
    if (hit) hit.ids.push(p.id);
    else out.push({ lot: p.lot, ids: [p.id] });
  }
  return out;
}

function Fact({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="rounded-lg border hairline bg-paper/60 p-3">
      <dt className="text-sm text-ink-3">{term}</dt>
      <dd className="mt-0.5 text-sm text-ink">{children}</dd>
    </div>
  );
}

/** Cadre de maquette : fond de page de l'application, mention « données fictives ». */
export function MockFrame({ children, caption }: { children: ReactNode; caption: string }) {
  return (
    <figure className="rounded-xl border border-dashed border-control bg-paper p-4 sm:p-5">
      <figcaption className="mb-3 text-sm text-ink-3">Maquette interactive · {caption} · données fictives, aucun appel au serveur</figcaption>
      {children}
    </figure>
  );
}

export function ProposalSection({ p, answer, onAnswer }: { p: Proposal; answer: Answer | undefined; onAnswer: (patch: Partial<Answer>) => void }) {
  const id = useId();
  const choice = answer?.choice ?? null;
  return (
    <section id={`proposition-${p.id}`} aria-labelledby={`${id}-t`} className="card scroll-mt-6 space-y-5 p-5 sm:p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="meta">Proposition {p.id} · étude {p.code} · rang {p.order} dans l'ordre conseillé</p>
          <h2 id={`${id}-t`}>{p.title}</h2>
        </div>
        {p.recommended && (
          <span className="inline-flex items-center gap-1.5 rounded-md bg-accent-soft px-2 py-1 text-sm text-ink">
            <Sparkles aria-hidden className="size-4" strokeWidth={1.5} />Recommandée par l'étude
          </span>
        )}
      </header>
      <div className="space-y-2">
        <p className="text-ink-2"><span className="font-medium text-ink">Problème :</span> {p.problem}</p>
        <ul className="list-disc space-y-1 pl-5 text-ink-2">
          {p.what.map((w) => <li key={w}>{w}</li>)}
        </ul>
      </div>
      <p.Mock />
      <dl className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        <Fact term="Coût">{COST_TEXT[p.cost]}</Fact>
        <Fact term="Dépend de">{p.deps}</Fact>
        <Fact term="Risques">{p.risks}</Fact>
        <Fact term="Lot suggéré">{p.lot}</Fact>
      </dl>
      <fieldset className="space-y-3 border-t hairline pt-4">
        <legend className="sr-only">Votre décision pour la proposition {p.id}</legend>
        <div className="flex flex-wrap items-center gap-2" role="presentation">
          <span aria-hidden className="mr-1 text-sm text-ink-2">Votre décision</span>
          {CHOICES.map((c) => (
            <label key={c.id}
              className={`btn h-9 cursor-pointer border px-3 text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent ${
                choice === c.id
                  ? c.id === "valide" ? "border-ok bg-ok-soft text-ink" : c.id === "refuse" ? "border-danger bg-danger-soft text-ink" : "border-accent bg-accent-soft text-ink"
                  : "border-control bg-surface text-ink hover:bg-surface-2"
              }`}>
              <input type="radio" className="sr-only" name={`${id}-choix`} value={c.id} checked={choice === c.id} onChange={() => onAnswer({ choice: c.id })} />
              <c.Icon aria-hidden />{c.label}
            </label>
          ))}
          {choice && (
            <button type="button" className="btn-ghost h-9 px-3 text-sm" onClick={() => onAnswer({ choice: null })}>
              <Eraser aria-hidden />Annuler mon choix
            </button>
          )}
        </div>
        <div>
          <label htmlFor={`${id}-c`} className="label">Commentaire <span className="font-normal text-ink-3">(facultatif)</span></label>
          <textarea id={`${id}-c`} className="input h-auto min-h-16 py-2" rows={2} maxLength={500} value={answer?.comment ?? ""}
            placeholder="Une précision, une condition, une question…" onChange={(e) => onAnswer({ comment: e.target.value })} />
        </div>
      </fieldset>
    </section>
  );
}

/** Récapitulatif, lots suggérés et bouton « Copier ma réponse ». */
export function Summary({ title, proposals, answers, note = "Versions indicatives : le lot « notifications » (autre page de propositions) peut s'intercaler, comme le conseille l'étude." }: { title: string; proposals: Proposal[]; answers: Answers; note?: string }) {
  const [copied, setCopied] = useState<"oui" | "non" | null>(null);
  const text = answerText(title, proposals, answers);
  const lots = suggestedLots(proposals, answers);
  const count = (c: Choice | null) => proposals.filter((p) => (answers[p.id]?.choice ?? null) === c).length;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("oui");
    } catch {
      setCopied("non");
    }
  };
  return (
    <section aria-labelledby="recap-t" className="card space-y-4 p-5 sm:p-6">
      <h2 id="recap-t">Récapitulatif</h2>
      <p className="text-ink-2 tabular-nums">
        {count("valide")} validée{count("valide") > 1 ? "s" : ""} · {count("refuse")} refusée{count("refuse") > 1 ? "s" : ""} · {count("discuter")} à discuter · {count(null)} sans réponse
      </p>
      <ul className="divide-y hairline rounded-lg border hairline bg-paper/60">
        {proposals.map((p) => {
          const a = answers[p.id];
          const c = CHOICES.find((x) => x.id === a?.choice);
          const Icon = c?.Icon ?? CircleHelp;
          return (
            <li key={p.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2 text-sm">
              <a href={`#proposition-${p.id}`} className="font-medium text-ink underline decoration-control underline-offset-2 hover:decoration-accent">{p.id} · {p.title}</a>
              <span className={`inline-flex items-center gap-1 ${c?.id === "valide" ? "text-ok" : c?.id === "refuse" ? "text-danger" : "text-ink-2"}`}>
                <Icon aria-hidden className="size-4 self-center" strokeWidth={1.5} />{c?.text ?? "sans réponse"}
              </span>
              {a?.comment.trim() && <span className="min-w-0 basis-full text-ink-3 sm:basis-auto">« {a.comment.trim()} »</span>}
            </li>
          );
        })}
      </ul>
      <div>
        <h3 className="mb-2 font-medium text-ink">Lots suggérés pour les propositions validées</h3>
        {lots.length === 0 ? (
          <p className="text-sm text-ink-3">Validez au moins une proposition pour voir les lots.</p>
        ) : (
          <ol className="list-decimal space-y-1 pl-5 text-sm text-ink-2">
            {lots.map((l) => <li key={l.lot}><span className="text-ink">{l.lot}</span> : {l.ids.join(", ")}</li>)}
          </ol>
        )}
        <p className="mt-2 text-sm text-ink-3">{note}</p>
      </div>
      <div className="space-y-2">
        <label htmlFor="reponse" className="label">Réponse à coller dans la conversation</label>
        <textarea id="reponse" readOnly className="input h-auto py-2 font-mono text-sm" rows={Math.min(14, proposals.length + 3)} value={text}
          onFocus={(e) => e.currentTarget.select()} />
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="btn-primary" onClick={copy}><ClipboardCopy aria-hidden />Copier ma réponse</button>
          <p role="status" className="text-sm text-ink-2">
            {copied === "oui" ? "Réponse copiée" : copied === "non" ? "Copie refusée par le navigateur : sélectionnez le texte ci-dessus (Ctrl+A, Ctrl+C)" : ""}
          </p>
        </div>
      </div>
    </section>
  );
}
