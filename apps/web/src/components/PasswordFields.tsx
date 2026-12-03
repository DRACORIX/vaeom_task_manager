import { isStrongPassword, passwordChecks } from "@vaeom/shared";
import { Check, Circle, Eye, EyeOff } from "lucide-react";
import { useId, useState } from "react";

/**
 * Nouveau mot de passe + confirmation, avec retour en direct :
 * liste des règles (cochées au fil de la saisie), verdict « sécurisé », identité de la confirmation.
 * Les règles viennent de @vaeom/shared : exactement celles que le serveur applique.
 */
export function PasswordFields({ value, confirm, onChange, onConfirm, label = "Mot de passe" }: {
  value: string;
  confirm: string;
  onChange: (v: string) => void;
  onConfirm: (v: string) => void;
  label?: string;
}) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const checks = passwordChecks(value);
  const strong = isStrongPassword(value);
  const same = confirm.length > 0 && confirm === value;
  const type = shown ? "text" : "password";
  return (
    <div className="space-y-4">
      <div>
        <label htmlFor={`${id}-p`} className="label">{label}</label>
        <div className="relative">
          <input id={`${id}-p`} className="input pr-11" type={type} autoComplete="new-password" required maxLength={128} value={value}
            aria-describedby={`${id}-rules`} onChange={(e) => onChange(e.target.value)} />
          <button type="button" className="btn-icon absolute top-1 right-1" onClick={() => setShown(!shown)}
            aria-label={shown ? "Masquer le mot de passe" : "Afficher le mot de passe"} title={shown ? "Masquer" : "Afficher"}>
            {shown ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
          </button>
        </div>
        <div id={`${id}-rules`} className="mt-2.5 space-y-2">
          <p aria-live="polite" className={`text-sm font-medium ${strong ? "text-ok" : "text-ink-2"}`}>
            {value.length === 0 ? "Choisissez un mot de passe" : strong ? "Mot de passe sécurisé" : "Pas encore sécurisé"}
          </p>
          <div className="flex gap-1" aria-hidden>
            {checks.map((c) => (
              <span key={c.id} className={`h-1 flex-1 rounded-full transition-colors duration-500 ${c.ok ? (strong ? "bg-ok" : "bg-accent") : "bg-surface-2"}`} />
            ))}
          </div>
          <ul className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
            {checks.map((c) => (
              <li key={c.id} className={`flex items-center gap-1.5 ${c.ok ? "text-ink" : "text-ink-3"}`}>
                {c.ok ? <Check aria-hidden className="size-4 text-ok" strokeWidth={2} /> : <Circle aria-hidden className="size-3.5" strokeWidth={1.5} />}
                <span>{c.label}<span className="sr-only">{c.ok ? " : respecté" : " : manquant"}</span></span>
              </li>
            ))}
          </ul>
          <p className="text-sm text-ink-3">Refusés par le serveur : les mots de passe courants et ceux qui contiennent votre nom, votre prénom, votre identifiant ou votre adresse e-mail.</p>
        </div>
      </div>
      <div>
        <label htmlFor={`${id}-c`} className="label">Confirmation</label>
        <input id={`${id}-c`} className="input" type={type} autoComplete="new-password" required maxLength={128} value={confirm}
          aria-describedby={`${id}-match`} aria-invalid={confirm.length > 0 && !same} onChange={(e) => onConfirm(e.target.value)} />
        <p id={`${id}-match`} aria-live="polite" className={`mt-1.5 flex min-h-5 items-center gap-1.5 text-sm ${same ? "text-ok" : "text-danger"}`}>
          {confirm.length > 0 && (same ? <><Check aria-hidden className="size-4" strokeWidth={2} />Identique</> : "Différente du mot de passe")}
        </p>
      </div>
    </div>
  );
}

export const passwordReady = (value: string, confirm: string) => isStrongPassword(value) && value === confirm;
