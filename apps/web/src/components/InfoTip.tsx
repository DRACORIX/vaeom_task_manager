import { Info } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

/**
 * Aide repliée derrière un bouton (i) : infobulle au survol ET au focus clavier, fermée par Échap (sans fermer la
 * boîte de dialogue qui la contient). Le texte reste lié au bouton par aria-describedby, même replié.
 * Le clic bascule l'affichage (écrans tactiles, sans survol). L'infobulle se place sous le premier ancêtre positionné
 * (en-tête de section, `relative`), sur toute sa largeur en petit écran : elle ne déborde jamais de la fenêtre.
 */
export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined);
  const open = (hover || focus || pinned) && !dismissed;
  useEffect(() => {
    if (!open) return;
    // Phase de capture : Échap referme l'infobulle avant d'atteindre la boîte de dialogue (qui, sinon, se fermerait).
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setDismissed(true);
      setPinned(false);
    };
    document.addEventListener("keydown", esc, true);
    return () => document.removeEventListener("keydown", esc, true);
  }, [open]);
  useEffect(() => () => clearTimeout(leaving.current), []);
  const enter = () => {
    clearTimeout(leaving.current);
    setDismissed(false);
    setHover(true);
  };
  // Petit délai : le pointeur peut passer du bouton à l'infobulle (pour la lire, la sélectionner) sans qu'elle disparaisse.
  const leave = () => {
    clearTimeout(leaving.current);
    leaving.current = setTimeout(() => setHover(false), 200);
  };
  return (
    <div className="inline-flex" onMouseEnter={enter} onMouseLeave={leave}>
      <button type="button" className="btn-icon size-7 text-ink-3" aria-label={label} aria-describedby={id} aria-expanded={open}
        onFocus={() => { setDismissed(false); setFocus(true); }} onBlur={() => { setFocus(false); setPinned(false); }}
        onClick={() => { setDismissed(false); setPinned((p) => !p); }}>
        <Info aria-hidden />
      </button>
      <div id={id} role="tooltip" hidden={!open}
        className="pop absolute top-full right-0 left-0 z-20 mt-1 space-y-1.5 rounded-lg border hairline bg-surface p-3 text-left text-sm font-normal text-ink-2 shadow-lg sm:right-auto sm:w-80">
        {children}
      </div>
    </div>
  );
}
