import { type AppNotification, type DueReminder, reminderText } from "@vaeom/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, BellRing, Check, CheckCheck, Clock, Inbox, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import { api } from "../api";
import { useToast } from "./Toast";

const ago = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60e3);
  if (m < 1) return "à l'instant";
  if (m < 60) return `il y a ${m} min`;
  if (m < 1440) return `il y a ${Math.floor(m / 60)} h`;
  return new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
};
// Ce qu'une notification peut changer ailleurs dans l'application (bandeaux, listes) : rechargé à son arrivée.
const AFFECTED = ["a-decider", "my-invitations", "my-teams", "tasks", "semaine", "shares"];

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

/**
 * Cloche : notifications (invitation, partage, tâche attribuée et réponses, vérifiées toutes les 30 s, annoncées en direct)
 * et rappels échus (triés par urgence, « Vu » ou « Plus tard »). L'état « lu » est enregistré par le serveur.
 */
export function Reminders() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const due = useQuery({ queryKey: ["reminders-due"], queryFn: api.dueReminders, refetchInterval: 60_000 });
  // Cloche relue par le temps réel (signal « notifications ») ; relecture toutes les 5 min en filet de sécurité seulement.
  const notifs = useQuery({ queryKey: ["notifications"], queryFn: api.notifications, refetchInterval: 5 * 60_000 });
  const [open, setOpen] = useState(false);
  const { mutate: markRead } = useMutation({ mutationFn: api.readNotification, onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }) });
  const readAll = useMutation({ mutationFn: api.readAllNotifications, onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }) });
  const openNotif = useCallback((n: AppNotification) => {
    setOpen(false);
    if (!n.read) markRead(n.id);
    void navigate(n.link);
  }, [markRead, navigate]);
  // Annonce en direct : les notifications arrivées depuis le dernier passage (rien au premier chargement de la page).
  const seen = useRef<number | null>(null);
  useEffect(() => {
    const items = notifs.data?.items;
    if (!items) return;
    const max = Math.max(0, ...items.map((n) => n.id));
    if (seen.current !== null) {
      const fresh = items.filter((n) => n.id > seen.current! && !n.read);
      if (fresh.length) for (const k of AFFECTED) void qc.invalidateQueries({ queryKey: [k] });
      for (const n of fresh.slice(0, 3).reverse()) toast({ message: <button className="text-left underline-offset-2 hover:underline" onClick={() => openNotif(n)}>{n.text}</button> });
    }
    seen.current = Math.max(seen.current ?? 0, max);
  }, [notifs.data, qc, toast, openNotif]);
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
  const items = notifs.data?.items ?? [];
  const unread = notifs.data?.unread ?? 0;
  const count = list.length + unread;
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
      <button className="btn-icon relative h-11 w-11 rounded-xl bg-surface-2" aria-expanded={open} aria-label={count ? `${unread} notification(s) non lue(s), ${list.length} rappel(s) à voir` : "Notifications et rappels : rien de nouveau"}
        title="Notifications et rappels" onClick={toggle}>
        {count ? <BellRing aria-hidden /> : <Bell aria-hidden />}
        {count > 0 && (
          <span className={`absolute top-0.5 right-0.5 grid h-4 min-w-4 place-items-center rounded-full px-1 text-[0.6875rem] tabular-nums ${urgent ? "bg-danger text-on-danger" : "bg-accent text-on-accent"}`}>
            {count}
          </span>
        )}
      </button>
      {open && createPortal(
        <div ref={panel} role="dialog" aria-label="Notifications et rappels" style={{ top: pos.top, left: pos.left }} className="enter fixed z-[90] max-h-[80vh] w-[340px] max-w-[calc(100vw-16px)] overflow-y-auto rounded-xl border hairline bg-surface p-3 shadow-xl">
          <div className="mb-2 flex items-center gap-2 pr-8">
            <p className="px-1 font-display text-lg">Notifications</p>
            {unread > 0 && <button className="btn-ghost ml-auto h-7 px-2 text-xs" disabled={readAll.isPending} onClick={() => readAll.mutate()}><CheckCheck aria-hidden />Tout marquer lu</button>}
          </div>
          {items.length === 0 && <p className="flex items-center gap-2 px-1 py-2 text-sm text-ink-3"><Inbox aria-hidden className="size-4" strokeWidth={1.5} />Aucune notification</p>}
          <ul className="space-y-1">
            {items.slice(0, 15).map((n) => (
              <li key={n.id}>
                <button onClick={() => openNotif(n)} className={`flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition-colors duration-200 hover:bg-surface-2 ${n.read ? "text-ink-2" : "bg-accent-soft/30 text-ink"}`}>
                  <span aria-hidden className={`mt-1.5 size-1.5 shrink-0 rounded-full ${n.read ? "bg-transparent" : "bg-accent"}`} />
                  <span className="min-w-0 flex-1">{n.text}<span className="block text-xs text-ink-3">{ago(n.createdAt)}{n.read ? "" : " · non lue"}</span></span>
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-3 mb-2 border-t hairline px-1 pt-3 font-display text-lg">Rappels</p>
          {list.length === 0 && <p className="px-1 py-2 text-sm text-ink-3">Aucun rappel pour l'instant</p>}
          <ul className="space-y-2">
            {list.map((r) => (
              <li key={r.id} className="rounded-lg border hairline bg-field p-2.5">
                <button className="block w-full text-left" onClick={() => { setOpen(false); navigate(`/agenda?tache=${r.taskId}`); }}>
                  <span className={`flex items-center gap-1.5 text-xs ${URGENCY[r.urgency].text}`}>
                    <span aria-hidden className={`size-1.5 rounded-full ${URGENCY[r.urgency].dot}`} />{URGENCY[r.urgency].label}
                    <span className="text-ink-3">· {reminderText(r)}</span>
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
