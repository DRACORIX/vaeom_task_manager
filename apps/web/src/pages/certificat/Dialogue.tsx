import { X } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef } from "react";

/**
 * Boîte de dialogue modale (élément <dialog>, comme les autres fenêtres de l'application) : titre, contenu, actions.
 * Échap ou « Annuler » ferment ; le focus revient au bouton d'origine.
 */
export function Dialogue({ titre, children, actions, onClose }: { titre: string; children: ReactNode; actions: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const origine = useRef<Element | null>(null);
  const id = useId();
  useEffect(() => {
    origine.current = document.activeElement;
    const d = ref.current;
    if (d && !d.open) {
      if (typeof d.showModal === "function") d.showModal();
      else d.setAttribute("open", "");
    }
    return () => {
      const o = origine.current;
      if (o instanceof HTMLElement && o.isConnected) o.focus();
    };
  }, []);
  return (
    <dialog ref={ref} aria-labelledby={id} onClose={onClose} onCancel={(e) => { e.preventDefault(); onClose(); }}
      className="m-auto w-[min(640px,calc(100vw-2rem))] rounded-xl border hairline bg-surface p-0 text-ink shadow-xl backdrop:bg-ink/25">
      <div className="flex items-start justify-between gap-3 border-b hairline px-5 py-4">
        <h2 id={id} className="font-display text-xl">{titre}</h2>
        <button type="button" className="btn-icon" aria-label="Fermer" title="Fermer" onClick={onClose}><X aria-hidden /></button>
      </div>
      <div className="max-h-[70vh] space-y-3 overflow-y-auto px-5 py-4 text-sm">{children}</div>
      <div className="flex flex-wrap justify-end gap-2 border-t hairline px-5 py-3">{actions}</div>
    </dialog>
  );
}
