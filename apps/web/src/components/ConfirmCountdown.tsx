import type { LucideIcon } from "lucide-react";
import { Check, X } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

/**
 * Compte à rebours en secondes : part de `seconds` au montage, descend d'une unité par seconde jusqu'à 0.
 * Un seul minuteur, arrêté à 0 et au démontage. Pour repartir de zéro, remonter le composant.
 */
export function useCountdown(seconds: number) {
  const [left, setLeft] = useState(Math.max(0, seconds));
  const done = left <= 0;
  useEffect(() => {
    if (done) return;
    const t = setInterval(() => setLeft((n) => Math.max(0, n - 1)), 1000);
    return () => clearInterval(t); // à 0 (done change) comme au démontage
  }, [done]);
  return left;
}

/**
 * Confirmation dans la page (jamais window.confirm, que le navigateur peut bloquer), pour les actions qui changent les
 * droits ou suppriment. Avec `seconds` > 0, le bouton de confirmation reste désactivé pendant le compte à rebours
 * (« Supprimer (5) », « (4) »…) ; « Annuler » est toujours possible (bouton ou Échap).
 * Le compte repart de `seconds` à chaque ouverture : le composant est monté à l'ouverture, démonté à la fermeture.
 * Lecteurs d'écran : deux annonces polies seulement (au début, puis quand la confirmation devient possible), pas une par
 * seconde ; le chiffre affiché dans le bouton est masqué aux technologies d'assistance.
 * À l'ouverture, le focus va sur « Annuler » (choix sans risque) ; en annulant, il revient sur le bouton d'origine.
 */
export function ConfirmCountdown({ title, children, confirmLabel, confirmIcon: Icon = Check, danger = false, seconds = 0, pending = false, onConfirm, onCancel, className = "" }: {
  title: ReactNode; children?: ReactNode; confirmLabel: string; confirmIcon?: LucideIcon; danger?: boolean; seconds?: number;
  pending?: boolean; onConfirm: () => void; onCancel: () => void; className?: string;
}) {
  const left = useCountdown(seconds);
  const origin = useRef<Element | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    origin.current = document.activeElement;
    cancelRef.current?.focus();
  }, []);
  const cancel = () => {
    onCancel();
    const o = origin.current;
    if (o instanceof HTMLElement && o.isConnected) o.focus();
  };
  const waiting = left > 0;
  const titleId = useId();
  return (
    <div role="alertdialog" aria-labelledby={titleId}
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel(); } }}
      className={`space-y-2 rounded-lg border p-3 text-sm ${danger ? "border-danger/50 bg-danger/5" : "border-accent bg-surface-2"} ${className}`}>
      <p id={titleId} className="font-medium text-ink">{title}</p>
      {children && <div className="text-ink-2">{children}</div>}
      {seconds > 0 && (
        <p aria-live="polite" className="text-ink-3">
          {waiting ? `Confirmation possible dans ${seconds} secondes.` : "Vous pouvez confirmer."}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={`${danger ? "btn-danger" : "btn-primary"} h-8 px-3 text-sm`} disabled={waiting || pending}
          onClick={onConfirm}>
          <Icon aria-hidden />{pending ? "Envoi…" : confirmLabel}{waiting && <span aria-hidden className="tabular-nums"> ({left})</span>}
        </button>
        <button ref={cancelRef} type="button" className="btn-ghost h-8 px-2 text-sm" disabled={pending} onClick={cancel}><X aria-hidden />Annuler</button>
      </div>
    </div>
  );
}
