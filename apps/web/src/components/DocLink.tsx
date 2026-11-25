import { Check, Copy } from "lucide-react";
import { useRef, useState } from "react";

export const DOC_REPO = "https://github.com/DRACORIX/vaeom_task_manager";
export const DOC_FOLDER = `${DOC_REPO}/tree/production/docs`;

/** Aide : copier le lien de la documentation, à coller dans un assistant IA avec sa question.
 *  navigator.clipboard peut être refusé (contexte non sécurisé, permission) : le lien est alors sélectionné pour Ctrl+C. */
export function DocLink() {
  const [state, setState] = useState<"idle" | "copied" | "manual">("idle");
  const field = useRef<HTMLInputElement>(null);
  const copy = async () => {
    try {
      if (!navigator.clipboard) throw new Error("presse-papiers indisponible");
      await navigator.clipboard.writeText(DOC_REPO);
      setState("copied");
    } catch {
      setState("manual");
      field.current?.focus();
      field.current?.select();
    }
  };
  return (
    <section aria-labelledby="h-doclink" className="space-y-2 rounded-lg border hairline p-3">
      <h2 id="h-doclink" className="text-base">Documentation complète</h2>
      <p className="text-sm text-ink-2">Collez ce lien dans votre assistant IA avec votre question.</p>
      <label className="sr-only" htmlFor="doclink-url">Lien de la documentation</label>
      <input id="doclink-url" ref={field} readOnly value={DOC_REPO} className="input h-9 w-full text-sm" onFocus={(e) => e.currentTarget.select()} />
      <button type="button" className="btn-secondary w-full min-w-0 justify-center" onClick={copy} aria-label={state === "copied" ? "Lien copié" : "Copier le lien de la documentation"}>
        {state === "copied" ? <Check aria-hidden className="shrink-0" /> : <Copy aria-hidden className="shrink-0" />}<span className="truncate">{state === "copied" ? "Lien copié" : "Copier le lien"}</span>
      </button>
      <p role="status" className="text-sm text-ink-3">
        {state === "manual" ? "Copie refusée par le navigateur : le lien est sélectionné, faites Ctrl+C. " : ""}
        <a href={DOC_FOLDER} target="_blank" rel="noopener noreferrer" className="text-accent underline-offset-4 hover:underline">Dossier docs sur GitHub</a>
      </p>
    </section>
  );
}
