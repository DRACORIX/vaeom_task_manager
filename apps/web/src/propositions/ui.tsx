import { ArrowDown, ArrowUp, CalendarDays, Flag, Flame, Hourglass, Minus, Users, X } from "lucide-react";
import type { ReactNode } from "react";
import { AvatarStack } from "../components/Avatar";
import { LabelBadge, cardGradient } from "../components/LabelBadge";
import { type FakeStatus, type FakeTask, STATUS_LABEL, fold, shortDate } from "./donnees-fictives";

/** Briques visuelles des maquettes : mêmes classes, jetons et icônes que les vraies pages (Tasks.tsx, TaskFilters.tsx). */

export const duration = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60}` : ""}` : `${m} min`);

export function StatusPill({ s }: { s: FakeStatus }) {
  const tone = s === "fait" ? "bg-ok-soft text-ink" : s === "en_cours" ? "bg-accent-soft text-ink" : s === "annule" ? "bg-surface-2 text-ink-2" : "bg-surface-2 text-ink";
  return <span className={`inline-flex shrink-0 items-center rounded-md px-1.5 py-0.5 text-xs ${tone}`}>{STATUS_LABEL[s]}</span>;
}

export const PRIORITIES = [
  { p: 1, label: "Urgente", Icon: Flame, tone: "text-danger" },
  { p: 2, label: "Haute", Icon: ArrowUp, tone: "text-ink" },
  { p: 3, label: "Normale", Icon: Minus, tone: "text-ink-2" },
  { p: 4, label: "Basse", Icon: ArrowDown, tone: "text-ink-3" },
] as const;

export function Prio({ p, withText = true }: { p: FakeTask["priority"]; withText?: boolean }) {
  const x = PRIORITIES[p - 1]!;
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 text-xs ${x.tone}`} title={`Priorité ${p} : ${x.label}`}>
      <x.Icon aria-hidden className="size-3.5" strokeWidth={1.5} />
      {withText ? <span>P{p} {x.label}</span> : <span className="sr-only">Priorité {p} : {x.label}</span>}
    </span>
  );
}

export function TaskMeta({ t }: { t: FakeTask }) {
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-2">
      {t.date ? (
        <span className="flex items-center gap-1"><CalendarDays aria-hidden className="size-3.5" strokeWidth={1.5} />{shortDate(t.date)}</span>
      ) : (
        <span className="flex items-center gap-1 text-ink-3"><CalendarDays aria-hidden className="size-3.5" strokeWidth={1.5} />à planifier</span>
      )}
      {t.deadline && <span className="flex items-center gap-1"><Flag aria-hidden className="size-3.5" strokeWidth={1.5} />avant le {shortDate(t.deadline)}</span>}
      {t.estimate && <span className="flex items-center gap-1"><Hourglass aria-hidden className="size-3.5" strokeWidth={1.5} />≈ {duration(t.estimate)}</span>}
      {t.team && <span className="flex items-center gap-1"><Users aria-hidden className="size-3.5" strokeWidth={1.5} />{t.team}</span>}
    </span>
  );
}

/** Carte de tâche, comme dans « Mes tâches ». */
export function MiniCard({ t, compact = false, children }: { t: FakeTask; compact?: boolean; children?: ReactNode }) {
  const done = t.status === "fait" || t.status === "annule";
  return (
    <li className={`card relative list-none ${compact ? "p-2" : "p-3"} ${done ? "opacity-75" : ""} ${t.important ? "important" : ""}`} style={t.important ? undefined : cardGradient(t.labels)}>
      <span className={`flex items-start gap-1.5 break-words font-medium ${done ? "text-ink-3 line-through" : "text-ink"} ${compact ? "text-sm" : ""}`}>
        {t.important && <Flame aria-label="Importante" className="mt-1 size-4 shrink-0 text-danger" strokeWidth={1.5} />}{t.title}
      </span>
      {!compact && t.description && <span className="mt-1 line-clamp-2 block text-sm text-ink-2">{t.description}</span>}
      <span className={`block ${compact ? "mt-1" : "mt-2"}`}><TaskMeta t={t} /></span>
      {!compact && t.labels.length > 0 && <span className="mt-2 flex flex-wrap gap-1">{t.labels.map((l) => <LabelBadge key={l.id} label={l} />)}</span>}
      {!compact && t.people.length > 0 && <span className="mt-2 flex border-t hairline pt-2"><AvatarStack people={t.people} size={18} /></span>}
      {children}
    </li>
  );
}

/** Ligne dense (vue Liste). `title` remplace le titre brut (surlignage de la recherche). */
export function Row({ t, title, leading, trailing }: { t: FakeTask; title?: ReactNode; leading?: ReactNode; trailing?: ReactNode }) {
  const done = t.status === "fait" || t.status === "annule";
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b hairline px-3 py-2 last:border-b-0">
      {leading}
      <span className={`min-w-0 flex-1 basis-56 ${done ? "text-ink-3 line-through" : "text-ink"}`}>
        {t.important && <Flame aria-label="Importante" className="mr-1 inline size-4 align-[-3px] text-danger" strokeWidth={1.5} />}
        {title ?? t.title}
        {t.archived && <span className="ml-2 rounded-md bg-surface-2 px-1.5 py-0.5 text-xs text-ink-2 no-underline">Archivée</span>}
      </span>
      <StatusPill s={t.status} />
      <TaskMeta t={t} />
      {t.labels.length > 0 && <span className="flex gap-1">{t.labels.map((l) => <LabelBadge key={l.id} label={l} />)}</span>}
      <AvatarStack people={t.people} size={18} />
      {trailing}
    </li>
  );
}

/** Interrupteur à plusieurs positions (boutons « pressés »). */
export function Segmented<T extends string>({ label, options, value, onChange }: { label: string; options: { id: T; label: string; Icon?: typeof Flame }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-lg border border-control bg-surface p-0.5">
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={value === o.id} onClick={() => onChange(o.id)}
          className={`btn h-8 px-3 text-sm ${value === o.id ? "bg-ink text-paper" : "text-ink-2 hover:bg-surface-2 hover:text-ink"}`}>
          {o.Icon && <o.Icon aria-hidden />}{o.label}
        </button>
      ))}
    </div>
  );
}

/** Puce de filtre retirable. */
export function Chip({ children, onRemove, label }: { children: ReactNode; onRemove: () => void; label: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-control bg-surface py-0.5 pr-0.5 pl-2.5 text-sm text-ink">
      {children}
      <button type="button" className="btn-icon h-6 w-6 rounded-full" aria-label={`Retirer le filtre ${label}`} title="Retirer ce filtre" onClick={onRemove}>
        <X aria-hidden />
      </button>
    </span>
  );
}

/** Mots de la recherche, sans accents ni ponctuation (8 au plus). */
export const tokens = (q: string) => fold(q).split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0, 8);

/** Surligne les mots qui commencent par un des mots cherchés (même logique qu'un préfixe FTS5 « mot »*). */
export function highlight(text: string, toks: string[]): ReactNode {
  if (!toks.length) return text;
  return text.split(/([\p{L}\p{N}]+)/u).map((part, i) =>
    i % 2 === 1 && toks.some((w) => fold(part).startsWith(w)) ? <mark key={i} className="rounded-sm bg-accent-soft px-0.5 text-ink">{part}</mark> : part);
}
