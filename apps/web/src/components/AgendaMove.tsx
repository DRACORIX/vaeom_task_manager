import { type Task, slotsText } from "@vaeom/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Check, Plus, Repeat, Search, TriangleAlert, UserRound, X } from "lucide-react";
import { type KeyboardEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import { longDate } from "../lib/dates";
import { type Slot, type Warning, sameSlot, slotOf } from "../lib/planning";
import { ErrorText } from "./Form";
import { useToast } from "./Toast";

/**
 * Déplacer une tâche dans l'agenda : menu d'une case vide (nouvelle tâche ou « caler » une tâche existante), choix de la
 * tâche à caler, confirmation du déplacement (glisser-déposer ou « caler »). Le serveur revérifie le droit « replanifier »
 * et refuse une tâche archivée : l'erreur est affichée dans la confirmation, qui reste ouverte.
 */

/** Jour en toutes lettres, en minuscule dans une phrase : « mardi 1 décembre 2026 ». */
const dayText = (d: string) => longDate(d).replace(/^./, (c) => c.toLowerCase());
/**
 * Créneau lisible : « mardi 1 décembre 2026, 09:00–10:00 », « mardi 1 décembre 2026 » (la journée), « sans date ».
 * Plusieurs créneaux : « mardi 1 décembre 2026, 11:00–12:00, 15:00–16:00 ».
 */
export const slotText = (s: Slot) =>
  s.date ? `${dayText(s.date)}${s.slots && s.slots.length > 1 ? `, ${slotsText(s.slots)}` : s.startTime ? `, ${s.startTime}${s.endTime ? `–${s.endTime}` : ""}` : ""}` : "sans date";

/**
 * Menu ancré d'une case vide : deux choix. Focus sur le premier choix à l'ouverture, flèches pour passer de l'un à
 * l'autre, Échap ou clic dehors pour fermer (le focus revient où il était).
 */
export function SlotMenu({ x, y, label, onNew, onPlace, onClose }: { x: number; y: number; label: string; onNew: () => void; onPlace: () => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const origin = useRef<Element | null>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  const cancel = useCallback(() => {
    onClose();
    const o = origin.current;
    if (o instanceof HTMLElement && o.isConnected) o.focus();
  }, [onClose]);
  useLayoutEffect(() => {
    origin.current = document.activeElement;
    const el = box.current;
    if (!el) return;
    // Reste dans l'écran (marge de 8 px).
    const r = el.getBoundingClientRect();
    setPos({ left: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)), top: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)) });
    el.querySelector<HTMLElement>("[role=menuitem]")?.focus();
  }, [x, y]);
  useEffect(() => {
    const out = (e: MouseEvent) => !box.current?.contains(e.target as Node) && cancel();
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      cancel();
    };
    document.addEventListener("mousedown", out, true);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", out, true);
      document.removeEventListener("keydown", esc);
    };
  }, [cancel]);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = [...(box.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      items[e.key === "Home" ? 0 : items.length - 1]?.focus();
    } else if (e.key === "Tab") cancel();
  };
  const item = "flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm text-ink hover:bg-surface-2 focus-visible:bg-surface-2 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:stroke-[1.75]";
  return createPortal(
    <div ref={box} role="menu" aria-label={`Case du ${label}`} onKeyDown={onKey} style={pos}
      className="pop fixed z-[80] w-max max-w-[calc(100vw-16px)] rounded-xl border hairline bg-surface p-1 shadow-xl">
      <p aria-hidden className="px-3 pt-1.5 pb-1 text-xs text-ink-3">{label}</p>
      <button role="menuitem" className={item} onClick={onNew}><Plus aria-hidden />Nouvelle tâche ici</button>
      <button role="menuitem" className={item} onClick={onPlace}><CalendarClock aria-hidden />Caler une tâche existante…</button>
    </div>,
    document.body,
  );
}

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** Tâches qu'on peut caler : non archivées, ni faites ni annulées, avec le droit « replanifier » (décidé par le serveur). */
export const placeable = (list: readonly Task[]) =>
  list.filter((t) => !t.archivedAt && t.status !== "fait" && !t.cancelled && t.canReschedule)
    // D'abord celles « à planifier » (sans date), puis les autres par date.
    .sort((a, b) => (a.date === b.date ? 0 : !a.date ? -1 : !b.date ? 1 : a.date < b.date ? -1 : 1));
const MAX_SHOWN = 100;

/**
 * Choix de la tâche à caler dans un créneau : tâches du calendrier `cal` (toutes, pas seulement la période affichée),
 * champ de recherche, « à planifier » d'abord.
 */
export function PickTask({ cal, calLabel, label, onPick, onClose }: {
  cal: { key: string; team?: number; owner?: number }; calLabel: string; label: string; onPick: (t: Task) => void; onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [q, setQ] = useState("");
  useEffect(() => ref.current?.showModal?.(), []);
  const tasks = useQuery({ queryKey: ["tasks", "calendrier", cal.key, "ouvertes"], queryFn: () => api.tasks(cal.team ? { team: cal.team, ouvertes: 1 } : { owner: cal.owner, ouvertes: 1 }) });
  const want = fold(q.trim());
  const list = placeable(tasks.data ?? []).filter((t) => !want || fold(t.title).includes(want));
  const shown = list.slice(0, MAX_SHOWN);
  const todo = shown.filter((t) => !t.date);
  const dated = shown.filter((t) => t.date);
  const row = (t: Task) => (
    <li key={t.id}>
      <button type="button" onClick={() => onPick(t)} className="flex w-full min-w-0 items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-surface-2 focus-visible:bg-surface-2">
        <span className="min-w-0 flex-1 truncate">{t.title}</span>
        {t.seriesId && <Repeat aria-label="tâche récurrente" className="size-3.5 shrink-0 opacity-70" strokeWidth={1.5} />}
        {t.assignees.length > 0 && <UserRound aria-hidden className="size-3.5 shrink-0 opacity-70" strokeWidth={1.5} />}
        <span className="shrink-0 text-xs text-ink-3 tabular-nums">{t.date ? slotText(slotOf(t)) : "à planifier"}</span>
      </button>
    </li>
  );
  return (
    <dialog ref={ref} onCancel={(e) => { e.preventDefault(); onClose(); }} aria-labelledby="caler-titre"
      className="m-auto w-[min(560px,calc(100vw-2rem))] rounded-xl border hairline bg-surface p-0 text-ink shadow-xl backdrop:bg-ink/25">
      <div className="space-y-4 p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="caler-titre">Caler une tâche</h2>
            <p className="meta mt-1">Le {label} · tâches de {calLabel}</p>
          </div>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="Fermer" title="Fermer (Échap)"><X aria-hidden /></button>
        </div>
        <label className="relative block">
          <span className="sr-only">Rechercher une tâche</span>
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" strokeWidth={1.75} />
          <input className="input pl-9" type="search" autoFocus placeholder="Rechercher une tâche…" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <ErrorText error={tasks.error} />
        <div className="max-h-[50vh] space-y-3 overflow-y-auto">
          {tasks.isPending && <p className="meta">Chargement…</p>}
          {tasks.isSuccess && list.length === 0 && <p className="meta">{want ? "Aucune tâche ne correspond." : "Aucune tâche à caler dans ce calendrier."}</p>}
          {todo.length > 0 && (
            <section aria-label="À planifier">
              <h3 className="mb-1 px-2.5 text-xs font-medium text-ink-3">À planifier (sans date)</h3>
              <ul>{todo.map(row)}</ul>
            </section>
          )}
          {dated.length > 0 && (
            <section aria-label="Déjà prévues">
              <h3 className="mb-1 px-2.5 text-xs font-medium text-ink-3">Déjà prévues</h3>
              <ul>{dated.map(row)}</ul>
            </section>
          )}
          {list.length > shown.length && <p className="meta px-2.5">{list.length - shown.length} autres : précisez la recherche.</p>}
        </div>
      </div>
    </dialog>
  );
}

/**
 * Confirmation d'un déplacement : « Déplacer « titre » du <avant> au <après> ? », avertissements (indicatifs), remarques
 * (calendrier inchangé, occurrence d'une série, personnes attribuées). L'erreur du serveur (403, 409…) s'affiche sans
 * fermer. Après succès : tâches rechargées, notification avec retour arrière (le serveur remet le créneau et chaque
 * attribution exactement comme avant, sans rien redemander aux personnes attribuées).
 */
export function MoveDialog({ task, to, warnings, notes, onClose }: { task: Task; to: Slot; warnings: Warning[]; notes: string[]; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const qc = useQueryClient();
  const toast = useToast();
  useEffect(() => ref.current?.showModal?.(), []);
  const from = slotOf(task);
  const refresh = () => qc.invalidateQueries({ queryKey: ["tasks"] });
  const same = (r: Task, s: Slot) => sameSlot(slotOf(r), s);
  const move = useMutation({
    // Plusieurs créneaux (ADR-011) : tous envoyés, décalés ensemble ; le serveur revérifie (même jour, sans chevauchement).
    mutationFn: () => api.patchTask(task.id, to.slots ? { date: to.date, slots: to.slots } : { date: to.date, startTime: to.startTime, endTime: to.endTime }),
    onSuccess: (r) => {
      void refresh();
      onClose();
      if (!same(r, to)) return toast({ message: "Le serveur n'a pas enregistré le déplacement : rechargez la page" });
      toast({
        message: <>« {task.title} » déplacée au {slotText(to)}</>,
        undo: () => api.undoMove(task.id).then(
          (u) => { void refresh(); toast({ message: same(u, from) ? "Retour à la place d'origine" : "Retour arrière refusé par le serveur" }); },
          (e: Error) => toast({ message: `Retour arrière impossible : ${e.message}` })),
      });
    },
  });
  const title = task.date ? <>Déplacer « {task.title} » du {slotText(from)} au {slotText(to)} ?</> : <>Caler « {task.title} » au {slotText(to)} ?</>;
  return (
    <dialog ref={ref} onCancel={(e) => { e.preventDefault(); if (!move.isPending) onClose(); }} aria-labelledby="deplacer-titre"
      className="m-auto w-[min(480px,calc(100vw-2rem))] rounded-xl border hairline bg-surface p-6 text-ink shadow-xl backdrop:bg-ink/25">
      <h2 id="deplacer-titre" className="mb-3 text-lg">{title}</h2>
      {warnings.length > 0 && (
        <ul aria-label="Avertissements" className="mb-3 space-y-1 rounded-lg border border-accent/40 bg-accent-soft/40 p-3 text-sm text-ink">
          {warnings.map((w, i) => <li key={i} className="flex items-start gap-2"><TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />{w.text}</li>)}
        </ul>
      )}
      {notes.length > 0 && <ul className="mb-3 space-y-1 text-sm text-ink-2">{notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      <ErrorText error={move.error} />
      <div className="mt-5 flex gap-2">
        <button className="btn-primary" autoFocus disabled={move.isPending} onClick={() => move.mutate()}><Check aria-hidden />{move.isPending ? "Envoi…" : "Déplacer"}</button>
        <button className="btn-ghost" disabled={move.isPending} onClick={onClose}><X aria-hidden />Annuler</button>
      </div>
    </dialog>
  );
}
