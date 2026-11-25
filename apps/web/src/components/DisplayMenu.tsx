import { ChevronDown, SlidersHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ISO_DAYS } from "@vaeom/shared";
import { weekColumns } from "../lib/dates";
import { usePrefs } from "../lib/prefs";

const ORDINAL = ["1re", "2e", "3e", "4e", "5e", "6e", "7e"];
const h = (t: string) => `${Number(t.slice(0, 2))} h${t.slice(3) === "00" ? "" : t.slice(3)}`;

/** Nom du jour ISO en minuscules (1 = lundi). */
const dayLabel = (n: number) => ISO_DAYS[(((n - 1) % 7) + 7) % 7]!.label.toLowerCase();

/**
 * Réglages d'affichage de l'agenda regroupés dans un seul menu : jours ouvrables, heures habituelles, semaine civile
 * ou glissante (avec la colonne du jour J). Tout est enregistré dans le compte (validé par le serveur).
 */
export function DisplayMenu({ timed }: { timed: boolean }) {
  const { prefs, save } = usePrefs();
  const [open, setOpen] = useState(false);
  // Décalage horizontal du panneau : il reste dans l'écran (marge de 16 px), où que le bouton se trouve après retour à la ligne.
  const [left, setLeft] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const toggle = () => {
    const r = box.current?.getBoundingClientRect();
    if (r && !open) {
      const w = Math.min(320, window.innerWidth - 32);
      setLeft(Math.max(16 - r.left, Math.min(0, window.innerWidth - 16 - w - r.left)));
    }
    setOpen((o) => !o);
  };
  useEffect(() => {
    if (!open) return;
    const out = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", out);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", out);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const cols = weekColumns(prefs);
  // Semaine civile : du premier jour choisi au dernier jour affiché (jours non travaillés sautés si demandé).
  const shownIso = Array.from({ length: 7 }, (_, i) => ((prefs.firstDayOfWeek - 1 + i) % 7) + 1).filter((n) => !prefs.workdaysOnly || !prefs.nonWorkingDays.includes(n));
  const at = Math.min(prefs.todayIndex, cols - 1);
  const summary = [
    prefs.weekStart === "lundi" ? "Semaine" : `Aujourd'hui en ${ORDINAL[at]} col.`,
    `${cols} j`,
    prefs.workHoursOnly ? `${h(prefs.dayStart)}–${h(prefs.dayEnd)}` : "24 h",
  ].join(" · ");
  return (
    <div ref={box} className="relative">
      <button className="btn-secondary h-8 px-3 text-sm" aria-expanded={open} aria-haspopup="dialog" onClick={toggle} title="Réglages d'affichage (mémorisés dans votre compte)">
        <SlidersHorizontal aria-hidden />Affichage<span className="hidden text-ink-3 sm:inline">· {summary}</span>
        <ChevronDown aria-hidden className={`transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div role="dialog" aria-label="Réglages d'affichage" style={{ left }} className="pop absolute z-40 mt-2 w-[min(320px,calc(100vw-2rem))] space-y-4 rounded-xl border hairline bg-surface p-4 shadow-xl">
          <fieldset className="space-y-1.5">
            <legend className="mb-1 text-sm font-medium text-ink-2">Vue semaine</legend>
            <Radio checked={prefs.weekStart === "lundi"} onChange={() => save({ weekStart: "lundi" })} label={`Semaine par semaine (${dayLabel(shownIso[0] ?? 1)} → ${dayLabel(shownIso.at(-1) ?? 7)})`} />
            <Radio checked={prefs.weekStart === "jour"} onChange={() => save({ weekStart: "jour" })} label="Aujourd'hui à une place fixe" />
            {prefs.weekStart === "jour" && (
              <label className="ml-6 flex items-center gap-2 text-sm text-ink-2">
                Colonne
                <select className="input h-8 w-auto py-0 text-sm" value={at} onChange={(e) => save({ todayIndex: Number(e.target.value) })}>
                  {Array.from({ length: cols }, (_, i) => <option key={i} value={i}>{ORDINAL[i]}{i === 0 ? " (aujourd'hui d'abord)" : ""}</option>)}
                </select>
              </label>
            )}
          </fieldset>
          <div className="space-y-2 border-t hairline pt-3">
            <Check checked={prefs.workdaysOnly} onChange={(v) => save({ workdaysOnly: v })} label="Jours ouvrables seulement" hint={prefs.nonWorkingDays.length ? undefined : "aucun jour non travaillé"} />
            <Check checked={prefs.workHoursOnly} disabled={!timed} onChange={(v) => save({ workHoursOnly: v })}
              label={`Heures habituelles (${h(prefs.dayStart)}–${h(prefs.dayEnd)})`} hint={timed ? undefined : "Vues Semaine et Jour"} />
          </div>
          <p className="text-xs text-ink-3">Horaires, jours non travaillés et premier jour de la semaine : Compte → Affichage.</p>
        </div>
      )}
    </div>
  );
}

function Radio({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return (
    <label className="flex items-center gap-2 text-sm text-ink">
      <input type="radio" name="agenda-weekstart" className="size-4 accent-accent" checked={checked} onChange={onChange} />{label}
    </label>
  );
}

function Check({ checked, onChange, label, hint, disabled = false }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <label className={`flex items-center gap-2 text-sm ${disabled ? "text-ink-3" : "text-ink"}`} title={disabled ? `Disponible en ${hint}` : undefined}>
      <input type="checkbox" className="size-4 accent-accent" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}{hint && <span className="text-ink-3">· {hint}</span>}
    </label>
  );
}
