import { type Task, formatDuration } from "@vaeom/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Ban, Bell, CalendarDays, Check, Flag, Flame, Hourglass, MoveRight, Repeat, RotateCcw, SquareArrowOutUpRight, Trash2, UserRound, Users, X } from "lucide-react";
import { type FocusEvent, type MouseEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import { assignedOn } from "./AssignBox";
import { longDate } from "../lib/dates";
import { timedSlots, timesText } from "../lib/planning";
import { ErrorText } from "./Form";
import { Avatar } from "./Avatar";
import { LabelBadge, labelStyle } from "./LabelBadge";
import { useToast } from "./Toast";

type Bind = { onMouseEnter: (e: MouseEvent<HTMLElement>) => void; onMouseLeave: () => void; onFocus: (e: FocusEvent<HTMLElement>) => void; onBlur: (e: FocusEvent<HTMLElement>) => void };

/**
 * Survol (ou focus clavier) d'une tâche : détail complet et actions rapides.
 * Chaque action passe par l'API, qui revérifie les droits ; le bouton grisé dit pourquoi il l'est.
 */
export function useTaskHover({ task, team, meId, onOpen }: { task: Task; team?: string; meId: number; onOpen: () => void }): { bind: Bind; card: ReactNode } {
  const card = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left?: number; right?: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const show = (el: HTMLElement) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const r = el.getBoundingClientRect();
      // Largeur selon le contenu (320 à 460 px) : à droite de la tâche si la place maximale y est, sinon à gauche.
      const top = Math.max(8, Math.min(r.top, window.innerHeight - 340));
      setPos(r.right + 8 + 460 < window.innerWidth ? { top, left: r.right + 8 } : { top, right: Math.max(8, window.innerWidth - r.left + 8) });
    }, 280);
  };
  const hide = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setPos(null), 160);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!pos) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setPos(null);
    const scroll = () => setPos(null);
    window.addEventListener("keydown", esc);
    window.addEventListener("scroll", scroll, true);
    return () => {
      window.removeEventListener("keydown", esc);
      window.removeEventListener("scroll", scroll, true);
    };
  }, [pos]);
  const bind: Bind = {
    onMouseEnter: (e) => show(e.currentTarget),
    onMouseLeave: hide,
    onFocus: (e) => show(e.currentTarget),
    onBlur: (e) => {
      if (!card.current?.contains(e.relatedTarget as Node)) hide();
    },
  };
  return {
    bind,
    card: pos && createPortal(
        <div ref={card} role="dialog" aria-label={`Détail : ${task.title}`} style={{ top: pos.top, left: pos.left, right: pos.right }}
          onMouseEnter={() => clearTimeout(timer.current)} onMouseLeave={hide}
          className="pop fixed z-[80] w-max max-w-[min(460px,calc(100vw-16px))] min-w-[min(320px,calc(100vw-16px))] rounded-xl border hairline bg-surface text-ink shadow-xl">
          <Detail task={task} team={team} meId={meId} onOpen={() => { setPos(null); onOpen(); }} onDone={() => setPos(null)} />
        </div>,
        document.body,
      ),
  };
}

/** Détail d'une tâche et actions rapides (Faite, Déplacer, Annuler, Ouvrir) ; `extra` ajoute un bouton (ex. « Plus tard »). */
export function TaskDetail(props: { task: Task; team?: string; meId: number; onOpen: () => void; onDone: () => void; extra?: ReactNode }) {
  return <Detail {...props} />;
}

function Detail({ task: t, team, meId, onOpen, onDone, extra }: { task: Task; team?: string; meId: number; onOpen: () => void; onDone: () => void; extra?: ReactNode }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [moving, setMoving] = useState(false);
  const [cancelAsk, setCancelAsk] = useState(false);
  const del = useMutation({ mutationFn: () => api.deleteTask(t.id), onSuccess: () => { refresh(); onDone(); toast({ message: "Tâche annulée et supprimée" }); } });
  const [to, setTo] = useState({ date: t.date ?? "", time: t.startTime ?? "" });
  const [mismatch, setMismatch] = useState("");
  const refresh = () => qc.invalidateQueries({ queryKey: ["tasks"] });
  type Patch = Parameters<typeof api.patchTask>[1];
  /** La tâche renvoyée par le serveur porte-t-elle bien ce qu'on a demandé ? Sinon, pas de « c'est fait ». */
  const applied = (r: Task, b: Patch) => Object.entries(b).every(([k, v]) => r[k as keyof Task] === v);
  // Confirmation dans le rappel de la mutation (et non de l'appel) : il s'exécute même si la carte disparaît
  // entre-temps (ex. « C'est passé » qui se referme une fois la tâche déplacée).
  const patch = useMutation({
    mutationFn: ({ b }: { b: Patch; undo: Patch; msg: (r: Task) => string; move?: boolean }) => api.patchTask(t.id, b),
    onSuccess: (r, { b, undo, msg, move }) => {
      void refresh();
      if (!applied(r, b)) return setMismatch("Le serveur n'a pas enregistré la modification : rechargez la page.");
      setMismatch("");
      onDone();
      toast({
        message: msg(r),
        // Déplacement : le serveur remet créneau et attributions tels qu'avant (sans rien redemander aux personnes attribuées).
        undo: () => (move ? api.undoMove(t.id) : api.patchTask(t.id, undo)).then(
          (u) => { void refresh(); toast({ message: applied(u, undo) ? "Action annulée" : "Retour arrière refusé par le serveur" }); },
          (e: Error) => toast({ message: `Retour arrière impossible : ${e.message}` })),
      });
    },
  });
  const act = (b: Patch, undo: Patch, msg: (r: Task) => string, move = false) => patch.mutate({ b, undo, msg, move });
  // Tâche passée : on propose demain à la même heure (déplacer au même créneau ne changerait rien).
  const openMove = () => {
    const end = t.date ? new Date(`${t.date}T${t.endTime ?? t.startTime ?? "23:59"}`) : null;
    if (end && end.getTime() < Date.now()) {
      const d = new Date();
      d.setDate(d.getDate() + 1);
      setTo({ date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`, time: t.startTime ?? "" });
    }
    setMoving(true);
  };
  const same = to.date === (t.date ?? "") && (!t.startTime || to.time === t.startTime);
  const done = t.status === "fait";
  const head = labelStyle(t.labels[0] ?? { fill: null, outline: null, pattern: "aucun", patternColor: "#000000", text: "auto" });
  const who = (id: number | null | undefined) => {
    const p = t.people.find((x) => x.id === id);
    return p ? <Avatar p={p} size={16} /> : <UserRound aria-hidden />;
  };
  // État d'une attribution ; rien si le serveur ne me le montre pas (réponse d'une autre personne attribuée).
  const state = (a: Task["assignees"][number]) =>
    a.state === null ? "" : a.state === "acceptee" ? "acceptée" : a.state === "en_attente" ? "en attente" : a.proposal ? "autre date proposée" : "à accepter";
  return (
    <div>
      {/* En-tête : date et heure (plus claires), Ouvrir en haut à droite, titre en gras. */}
      <div className={`rounded-t-xl px-4 pt-2.5 pb-2.5 ${t.labels[0] ? "" : "bg-surface-2/50"}`} style={t.labels[0] ? head : undefined}>
        <div className="flex items-center gap-2">
          <p className="flex min-w-0 items-center gap-1.5 text-xs opacity-70">
            <CalendarDays aria-hidden className="size-3.5 shrink-0" strokeWidth={1.75} />
            <span className="whitespace-nowrap">{t.date ? longDate(t.date) : "À planifier"}{t.startTime && <span className="tabular-nums"> · {timesText(t)}</span>}</span>
          </p>
          <button className={`ml-auto h-7 shrink-0 px-2 text-xs ${t.labels[0] ? "btn text-current hover:bg-current/15" : "btn-ghost"}`} onClick={onOpen} title="Ouvrir la tâche"><SquareArrowOutUpRight aria-hidden />Ouvrir</button>
        </div>
        <p className={`mt-0.5 text-base leading-snug font-semibold ${done || t.cancelled ? "line-through opacity-70" : ""}`}>
          {t.important && <Flame aria-label="Importante" className={`mr-1 inline size-4 ${t.labels[0] ? "fill-current/25" : "text-danger"}`} strokeWidth={2} />}{t.title}
        </p>
      </div>
      <div className="space-y-2.5 px-4 py-3 text-sm">
        {/* 1. Étiquettes, 2. équipe, 3. description encadrée, 4. informations une par ligne, plus claires. */}
        {t.labels.length > 0 && <div className="flex flex-wrap gap-1">{t.labels.map((l) => <LabelBadge key={l.id} label={l} />)}</div>}
        {team && <p className="flex items-center gap-1.5 text-ink"><Users aria-hidden className="size-3.5 shrink-0" strokeWidth={1.75} />Équipe {team}</p>}
        {t.cancelled && <p className="flex items-center gap-1.5 text-ink-2"><Ban aria-hidden className="size-4" strokeWidth={1.5} />Tâche annulée</p>}
        {t.description && <p className="line-clamp-5 max-w-[420px] rounded-md border border-ink-3/50 bg-field/60 px-2.5 py-1.5 whitespace-pre-line text-ink">{t.description}</p>}
        <ul className="space-y-0.5 text-xs text-ink-3 [&_li]:flex [&_li]:items-start [&_li]:gap-1.5 [&_svg]:mt-0.5 [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:stroke-[1.75]">
          {t.deadlineDate && <li><Flag aria-hidden /><span>Échéance : {longDate(t.deadlineDate)}{t.deadlineTime && ` à ${t.deadlineTime}`}</span></li>}
          {t.estimateMinutes && <li><Hourglass aria-hidden /><span>Durée estimée : {formatDuration(t.estimateMinutes)}</span></li>}
          {t.seriesId && <li><Repeat aria-hidden /><span>Récurrente : {t.recurrenceSummary ?? "série"}</span></li>}
          {t.reminders.length > 0 && <li><Bell aria-hidden /><span>{t.reminders.length} rappel{t.reminders.length > 1 ? "s" : ""} (visibles de vous seul)</span></li>}
          <li>{who(t.ownerId)}<span>Créée par {t.ownerId === meId ? "vous" : t.ownerName}{assignedOn(t.createdAt)}</span></li>
          {t.assignees.map((a) => (
            <li key={a.assigneeId}>{who(a.assigneeId)}<span>
              Attribuée à {a.assigneeId === meId ? "vous" : a.assigneeName}
              {a.byId !== a.assigneeId && <> par {a.byId === meId ? "vous" : a.byName}</>}{assignedOn(a.assignedAt)}
              {state(a) && <> · {state(a)}{a.state !== "proposee" || a.proposal ? assignedOn(a.stateAt) : ""}</>}
            </span></li>
          ))}
          {t.doneAt && <li><Check aria-hidden /><span>Faite{assignedOn(t.doneAt)}</span></li>}
        </ul>
        {moving && (
          <div className="space-y-2 rounded-lg border hairline bg-field p-2.5">
            <div className="flex gap-2">
              <input type="date" aria-label="Nouveau jour" className="input h-9" value={to.date} onChange={(e) => setTo({ ...to, date: e.target.value })} />
              {t.startTime && <input type="time" step={300} aria-label="Nouvelle heure de début" className="input h-9 w-28" value={to.time} onChange={(e) => setTo({ ...to, time: e.target.value })} />}
            </div>
            <div className="flex gap-1.5">
              <button className="btn-primary h-8 px-3 text-sm" disabled={!to.date || same || patch.isPending}
                title={!to.date ? "Choisissez un jour" : same ? "Choisissez un autre jour ou une autre heure" : undefined}
                onClick={() => act({ date: to.date, ...(t.startTime && to.time ? { startTime: to.time } : {}) }, { date: t.date, startTime: t.startTime, endTime: t.endTime },
                  (r) => `Tâche déplacée au ${longDate(r.date!).toLowerCase()}${r.startTime ? ` à ${r.startTime}` : ""}`, true)}>
                <Check aria-hidden />Valider
              </button>
              <button className="btn-ghost h-8 px-2 text-sm" onClick={() => setMoving(false)}><X aria-hidden />Annuler</button>
            </div>
            <p className="text-xs text-ink-3">{timedSlots(t).length > 1 ? "Tous les créneaux suivent : durées et écarts conservés." : "La durée est conservée."}</p>
          </div>
        )}
        {cancelAsk && (
          <div role="group" aria-label="Annuler la tâche" className="space-y-2 rounded-lg border hairline bg-field p-2.5">
            <p className="text-ink">Annuler « {t.title} » ?</p>
            <div className="flex flex-wrap gap-1.5">
              <button className="btn-secondary h-8 px-2.5 text-sm" disabled={patch.isPending}
                onClick={() => act({ cancelled: true }, { cancelled: false }, () => "Tâche annulée (gardée, barrée)")}><Ban aria-hidden />Garder, barrée</button>
              <button className="btn-danger h-8 px-2.5 text-sm" disabled={!t.canDelete || del.isPending} title={t.canDelete ? "Définitif : la tâche et ses rappels disparaissent" : "Droit « Supprimer » requis sur ce calendrier"}
                onClick={() => del.mutate()}><Trash2 aria-hidden />Supprimer</button>
              <button className="btn-ghost h-8 px-2 text-sm" onClick={() => setCancelAsk(false)}><X aria-hidden />Retour</button>
            </div>
            <p className="text-xs text-ink-3">Gardée : visible et barrée, hors du temps prévu, rétablissable. Supprimée : définitif.</p>
          </div>
        )}
        <ErrorText error={patch.error ?? del.error} />
        {mismatch && <p role="alert" className="text-sm text-danger">{mismatch}</p>}
      </div>
      {/* Actions rapides sur une seule ligne. */}
      <div className="flex flex-nowrap items-center justify-evenly gap-0.5 overflow-x-auto border-t hairline px-2 py-2 [&_.btn-ghost]:px-1.5 [&_.btn-ghost]:whitespace-nowrap">
        <button className="btn-ghost h-8 px-2 text-sm" disabled={!t.canEdit} title={t.canEdit ? undefined : "Droit « Modifier » requis sur ce calendrier"}
          onClick={() => act({ status: done ? "a_faire" : "fait" }, { status: t.status }, () => (done ? "Tâche rouverte" : "Tâche marquée faite"))}>
          {done ? <><RotateCcw aria-hidden />Rouvrir</> : <><Check aria-hidden className="text-ok" />Faite</>}
        </button>
        <button className="btn-ghost h-8 px-2 text-sm" disabled={!t.canReschedule || moving} title={t.canReschedule ? "Changer le jour ou l'heure" : "Droit « Replanifier » requis sur ce calendrier"}
          onClick={openMove}><MoveRight aria-hidden />Déplacer</button>
        {/* Annuler / rétablir : seulement si le serveur le permet (canCancel : sa tâche, ou droit « Supprimer, annuler »). */}
        {t.canCancel && (
          <button className="btn-ghost h-8 px-2 text-sm hover:text-danger" title={t.cancelled ? "Rétablir la tâche" : "La garder barrée, ou la supprimer"}
            onClick={() => (t.cancelled ? act({ cancelled: false }, { cancelled: true }, () => "Tâche rétablie") : setCancelAsk(true))}>
            {t.cancelled ? <><RotateCcw aria-hidden />Rétablir</> : <><Ban aria-hidden />Annuler</>}
          </button>
        )}
        {extra}
      </div>
    </div>
  );
}
