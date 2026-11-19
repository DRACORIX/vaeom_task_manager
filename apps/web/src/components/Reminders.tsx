import type { DueReminder } from "@vaeom/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, BellRing, Check, Clock, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import { api } from "../api";

export const URGENCY: Record<DueReminder["urgency"], { label: string; dot: string; text: string }> = {
  urgent: { label: "Urgent", dot: "bg-danger", text: "text-danger" },
  normal: { label: "Normal", dot: "bg-accent", text: "text-accent" },
  info: { label: "Pour info", dot: "bg-control", text: "text-ink-2" },
};

const SNOOZE = [
  { label: "1 h", minutes: 60 },
  { label: "Demain", minutes: 1440 },
  { label: "1 semaine", minutes: 10080 },
];

/** Cloche des rappels échus : vérifiée chaque minute, liste triée par urgence, « Vu » ou « Plus tard ». */
export function Reminders() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const due = useQuery({ queryKey: ["reminders-due"], queryFn: api.dueReminders, refetchInterval: 60_000 });
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const toggle = () => {
    const r = box.current?.getBoundingClientRect();
    // Panneau posé au-dessus de tout (portail), aligné sous la cloche et gardé dans l'écran.
    if (r) setPos({ top: r.bottom + 8, left: Math.max(8, Math.min(r.left, window.innerWidth - 348)) });
    setOpen((o) => !o);
  };
  const done = () => qc.invalidateQueries({ queryKey: ["reminders-due"] });
  const dismiss = useMutation({ mutationFn: api.dismissReminder, onSuccess: done });
  const snooze = useMutation({ mutationFn: (v: { id: number; minutes: number }) => api.snoozeReminder(v.id, v.minutes), onSuccess: done });
  const list = due.data ?? [];
  const urgent = list.some((r) => r.urgency === "urgent");
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node) && !panel.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  return (
    <div ref={box} className="relative">
      <button className="btn-icon relative h-11 w-11 rounded-xl bg-surface-2" aria-expanded={open} aria-label={list.length ? `${list.length} rappel(s) à voir` : "Rappels : rien à voir"}
        title="Rappels" onClick={toggle}>
        {list.length ? <BellRing aria-hidden /> : <Bell aria-hidden />}
        {list.length > 0 && (
          <span className={`absolute top-0.5 right-0.5 grid h-4 min-w-4 place-items-center rounded-full px-1 text-[0.6875rem] text-white tabular-nums ${urgent ? "bg-danger" : "bg-accent"}`}>
            {list.length}
          </span>
        )}
      </button>
      {open && createPortal(
        <div ref={panel} role="dialog" aria-label="Rappels" style={{ top: pos.top, left: pos.left }} className="enter fixed z-[90] w-[340px] max-w-[calc(100vw-16px)] rounded-xl border hairline bg-surface p-3 shadow-xl">
          <p className="mb-2 px-1 font-display text-lg">Rappels</p>
          {list.length === 0 && <p className="px-1 py-3 text-sm text-ink-3">Aucun rappel pour l'instant</p>}
          <ul className="max-h-[60vh] space-y-2 overflow-y-auto">
            {list.map((r) => (
              <li key={r.id} className="rounded-lg border hairline bg-field p-2.5">
                <button className="block w-full text-left" onClick={() => { setOpen(false); navigate(`/agenda?tache=${r.taskId}`); }}>
                  <span className={`flex items-center gap-1.5 text-xs ${URGENCY[r.urgency].text}`}>
                    <span aria-hidden className={`size-1.5 rounded-full ${URGENCY[r.urgency].dot}`} />{URGENCY[r.urgency].label}
                    <span className="text-ink-3">· {r.anchor === "echeance" ? "avant l'échéance" : "avant le début"}</span>
                  </span>
                  <span className="mt-0.5 block text-ink">{r.title}</span>
                </button>
                <div className="mt-2 flex flex-wrap items-center gap-1">
                  <button className="btn-ghost h-7 px-2 text-xs" onClick={() => dismiss.mutate(r.id)}><Check aria-hidden />Vu</button>
                  <span className="ml-1 flex items-center gap-1 text-xs text-ink-3"><Clock aria-hidden className="size-3.5" strokeWidth={1.5} />Plus tard :</span>
                  {SNOOZE.map((s) => (
                    <button key={s.minutes} className="btn-ghost h-7 px-2 text-xs" onClick={() => snooze.mutate({ id: r.id, minutes: s.minutes })}>{s.label}</button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
          <button className="btn-icon absolute top-2 right-2" aria-label="Fermer" onClick={() => setOpen(false)}><X aria-hidden /></button>
        </div>,
        document.body,
      )}
    </div>
  );
}
