import { Check, CircleAlert, Copy } from "lucide-react";
import { useState } from "react";

/**
 * Copier un texte dans le presse-papiers. « Copié » seulement si la copie a réellement réussi (S-59) ; sinon le bouton
 * le dit, et le texte reste affiché pour être sélectionné à la main.
 */
export function CopyButton({ text, label = "Copier", className = "btn-secondary" }: { text: string; label?: string; className?: string }) {
  const [state, setState] = useState<"" | "ok" | "ko">("");
  const copy = async () => {
    try {
      if (!navigator.clipboard) throw new Error("presse-papiers indisponible");
      await navigator.clipboard.writeText(text);
      setState("ok");
    } catch {
      setState("ko");
    }
  };
  return (
    <button type="button" className={className} onClick={copy}>
      {state === "ok" ? <Check aria-hidden /> : state === "ko" ? <CircleAlert aria-hidden /> : <Copy aria-hidden />}
      <span aria-live="polite">{state === "ok" ? "Copié" : state === "ko" ? "Copie impossible : sélectionnez le texte" : label}</span>
    </button>
  );
}
