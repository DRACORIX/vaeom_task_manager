import { CircleAlert, Eye, EyeOff } from "lucide-react";
import { type InputHTMLAttributes, type ReactNode, useId, useState } from "react";
import { Brand, Halftone } from "./Halftone";

export function Field({ label, hint, ...p }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const secret = p.type === "password";
  return (
    <div>
      <label htmlFor={id} className="label">
        {label} {hint && <span className="font-normal text-ink-3">{hint}</span>}
      </label>
      {secret ? (
        // Mot de passe : œil à bascule pour vérifier la saisie (affichage local uniquement).
        <div className="relative">
          <input id={id} className="input pr-11" {...p} type={shown ? "text" : "password"} />
          <button type="button" className="btn-icon absolute top-1 right-1" onClick={() => setShown(!shown)} aria-pressed={shown}
            aria-label={shown ? "Masquer le mot de passe" : "Afficher le mot de passe"} title={shown ? "Masquer" : "Afficher"}>
            {shown ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
          </button>
        </div>
      ) : (
        <input id={id} className="input" {...p} />
      )}
    </div>
  );
}

export function ErrorText({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <p role="alert" className="flex items-start gap-2 text-sm text-danger">
      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" strokeWidth={1.5} />
      {error instanceof Error ? error.message : "Erreur"}
    </p>
  );
}

/** Écrans hors session : panneau tramé à gauche (≥ md), formulaire à droite. */
/** wide : contenu plus large (assistant « Compte créé », aperçu de l'agenda à côté des réglages) ; sinon colonne étroite des formulaires de connexion. */
export function AuthShell({ title, intro, children, footer, wide = false }: { title: string; intro?: string; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  return (
    <div className={`grid min-h-screen ${wide ? "md:grid-cols-[minmax(240px,28%)_minmax(0,1fr)] xl:grid-cols-[400px_minmax(0,1fr)]" : "md:grid-cols-[minmax(320px,38%)_minmax(0,1fr)] xl:grid-cols-[560px_minmax(0,1fr)]"}`}>
      <aside className="relative hidden overflow-hidden border-r hairline bg-surface md:block">
        <Halftone shape="vague" cols={52} rows={72} className="absolute inset-0 h-full w-full text-dot" />
        <div className="relative flex h-full flex-col justify-between p-10">
          <Brand />
          <p className="max-w-xs font-display text-[1.6rem] leading-snug text-ink">
            Vos tâches et votre agenda, <span className="bg-accent-soft px-1">hébergés chez vous</span>.
          </p>
        </div>
      </aside>
      <main className="flex items-center justify-center px-4 py-12 sm:px-6">
        <div className={`enter w-full space-y-6 ${wide ? "max-w-[56rem]" : "max-w-[380px]"}`}>
          <Brand className="md:hidden" />
          <div className="space-y-1.5">
            <h1>{title}</h1>
            {intro && <p className="text-ink-2">{intro}</p>}
          </div>
          {children}
          {footer && <div className="border-t hairline pt-5 text-sm text-ink-2">{footer}</div>}
        </div>
      </main>
    </div>
  );
}

/** En-tête de page : titre + description courte + actions à droite. */
export function PageHeader({ title, intro, actions }: { title: string; intro?: string; actions?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="space-y-1">
        <h1>{title}</h1>
        {intro && <p className="max-w-2xl text-ink-2">{intro}</p>}
      </div>
      {actions}
    </header>
  );
}
