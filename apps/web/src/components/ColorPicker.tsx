import { Pin, X } from "lucide-react";
import { usePrefs } from "../lib/prefs";

// Pastilles proposées : une rangée claire (fonds lisibles avec texte noir), une rangée soutenue.
const LIGHT = ["#F6D3B3", "#F3E3A8", "#CFE3C6", "#C7E3DD", "#CADBEF", "#D9D3F0", "#EBD0E8", "#F2C9C4", "#E6DCCB", "#FFFFFF"];
const STRONG = ["#A8410E", "#E0773A", "#C99A2E", "#2E6538", "#3F8A7A", "#3368A0", "#5B5FA8", "#8A4D8F", "#B3261E", "#1F1A15"];

/** Choix d'une couleur : pastilles, couleurs mémorisées (enregistrées sur le serveur), ou libre. */
export function ColorPicker({ label, value, onChange }: { label: string; value: string; onChange: (c: string) => void }) {
  const { prefs, save } = usePrefs();
  const saved = prefs.savedColors;
  const v = value.toUpperCase();
  const isSaved = saved.includes(v);
  const swatch = (c: string, removable = false) => (
    <span key={c} className="group relative">
      <button type="button" aria-label={`${label} : ${c}`} aria-pressed={v === c} title={c} onClick={() => onChange(c)}
        className={`block size-7 rounded-full border border-[color-mix(in_srgb,var(--color-shadow)_18%,transparent)] transition-shadow duration-200 ${v === c ? "shadow-[0_0_0_2px_var(--color-surface),0_0_0_4px_var(--color-ink)]" : ""}`}
        style={{ backgroundColor: c }} />
      {removable && (
        <button type="button" aria-label={`Oublier la couleur ${c}`} title="Oublier cette couleur"
          onClick={() => save({ savedColors: saved.filter((x) => x !== c) })}
          className="absolute -top-1.5 -right-1.5 hidden size-4 place-items-center rounded-full bg-ink text-paper group-hover:grid group-focus-within:grid">
          <X aria-hidden className="size-3" strokeWidth={2} />
        </button>
      )}
    </span>
  );
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">{LIGHT.map((c) => swatch(c))}</div>
      <div className="flex flex-wrap gap-1.5">{STRONG.map((c) => swatch(c))}</div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-sm text-ink-3">Mes couleurs</span>
        {saved.length === 0 && <span className="text-sm text-ink-3">· aucune</span>}
        {saved.map((c) => swatch(c, true))}
        <label className="ml-1 flex items-center gap-1.5 text-sm text-ink-2" title="Couleur libre">
          <input type="color" aria-label={`${label} : couleur libre`} className="h-7 w-9 rounded border hairline bg-field" value={value} onChange={(e) => onChange(e.target.value.toUpperCase())} />
          Libre
        </label>
        <button type="button" className="btn-ghost h-7 px-2 text-xs" disabled={isSaved || saved.length >= 24}
          title={isSaved ? "Déjà dans vos couleurs" : saved.length >= 24 ? "24 couleurs au maximum : oubliez-en une d'abord" : "Garder cette couleur pour plus tard"}
          onClick={() => save({ savedColors: [...saved, v] })}>
          <Pin aria-hidden />Mémoriser
        </button>
      </div>
    </div>
  );
}
