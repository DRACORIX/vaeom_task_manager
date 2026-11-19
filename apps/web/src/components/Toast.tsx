import { Undo2, X } from "lucide-react";
import { type ReactNode, createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

type Toast = { id: number; message: ReactNode; undo?: () => void };
const Ctx = createContext<(t: Omit<Toast, "id">) => void>(() => {});
export const useToast = () => useContext(Ctx);

/** Notifications discrètes en bas à droite, au premier plan. « Annuler l'action » quand c'est réversible. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([]);
  const seq = useRef(0);
  const push = useCallback((t: Omit<Toast, "id">) => setList((l) => [...l.slice(-2), { ...t, id: ++seq.current }]), []);
  const drop = useCallback((id: number) => setList((l) => l.filter((x) => x.id !== id)), []);
  return (
    <Ctx.Provider value={push}>
      {children}
      {createPortal(
        <div aria-live="polite" className="pointer-events-none fixed right-4 bottom-[calc(1rem+env(safe-area-inset-bottom,0px))] z-[100] flex w-[min(440px,calc(100vw-2rem))] flex-col gap-2">
          {list.map((t) => <Item key={t.id} t={t} onClose={drop} />)}
        </div>,
        document.body,
      )}
    </Ctx.Provider>
  );
}

function Item({ t, onClose }: { t: Toast; onClose: (id: number) => void }) {
  useEffect(() => {
    const id = setTimeout(() => onClose(t.id), t.undo ? 8000 : 5000);
    return () => clearTimeout(id);
  }, [t, onClose]);
  return (
    <div role="status" className="enter pointer-events-auto flex items-center gap-3 rounded-xl bg-ink px-4 py-3 text-sm text-paper shadow-xl">
      <span className="min-w-0 flex-1">{t.message}</span>
      {t.undo && (
        <button className="btn h-8 shrink-0 px-2.5 text-sm text-accent-soft hover:bg-white/10" onClick={() => { t.undo!(); onClose(t.id); }}>
          <Undo2 aria-hidden />Annuler l'action
        </button>
      )}
      <button className="btn h-8 w-8 shrink-0 px-0 text-paper/70 hover:bg-white/10 hover:text-paper" aria-label="Fermer la notification" onClick={() => onClose(t.id)}><X aria-hidden /></button>
    </div>
  );
}
