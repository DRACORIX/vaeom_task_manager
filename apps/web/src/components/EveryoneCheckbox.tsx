import { MAX_ASSIGNEES } from "@vaeom/shared";
import { useEffect, useRef } from "react";

/**
 * État de la case « Tout le monde » : elle porte sur TOUS les membres attribuables (pas seulement ceux affichés par la
 * recherche). Cochée si tous sont choisis, indéterminée si une partie seulement, désactivée si l'équipe dépasse la
 * limite du serveur (MAX_ASSIGNEES) ou si l'ajout ferait dépasser cette limite (personnes déjà choisies hors liste).
 */
export function everyone(eligible: number[], selected: number[], max = MAX_ASSIGNEES) {
  const picked = eligible.filter((id) => selected.includes(id)).length;
  const all = eligible.length > 0 && picked === eligible.length;
  const union = new Set([...selected, ...eligible]).size;
  return {
    checked: all,
    indeterminate: picked > 0 && !all,
    tooMany: eligible.length > max,
    disabled: eligible.length === 0 || eligible.length > max || (!all && union > max),
    /** Cocher : ajoute tous les membres attribuables ; décocher : les retire tous (les autres choix restent). */
    toggle: (): number[] => (all ? selected.filter((id) => !eligible.includes(id)) : [...new Set([...selected, ...eligible])]),
  };
}

/** Case « Tout le monde », en tête de la liste « Attribuer à ». Le serveur revérifie la limite de toute façon. */
export function EveryoneCheckbox({ eligible, selected, onChange, disabled = false, max = MAX_ASSIGNEES }: {
  eligible: number[]; selected: number[]; onChange: (ids: number[]) => void; disabled?: boolean; max?: number;
}) {
  const s = everyone(eligible, selected, max);
  const ref = useRef<HTMLInputElement>(null);
  // « indeterminate » n'existe pas en attribut HTML : propriété posée à chaque rendu (lue aussi par les lecteurs d'écran : « mixte »).
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = s.indeterminate;
  }, [s.indeterminate]);
  const off = disabled || s.disabled;
  return (
    <label className={`flex items-center gap-2 rounded bg-surface border-b hairline px-1.5 py-1 text-sm font-medium ${off ? "text-ink-3" : "hover:bg-surface-2/60"}`}
      title={s.tooMany ? `Le serveur limite une tâche à ${max} personnes : choisissez dans la liste` : s.disabled && eligible.length ? `${max} personnes au plus` : undefined}>
      <input ref={ref} type="checkbox" className="size-4" checked={s.checked} disabled={off}
        onChange={() => onChange(s.toggle())} />
      {s.tooMany ? `Tout le monde (plus de ${max} membres : choisissez)` : "Tout le monde"}
    </label>
  );
}
