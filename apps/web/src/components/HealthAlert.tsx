import { ExternalLink, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

// Conseils issus des recommandations officielles (INRS, Code du travail via Service-Public). Liens vérifiés le 20/11/2026.
const TIPS = [
  "Faites une courte pause (environ 5 min) toutes les heures d'écran : levez-vous, marchez, étirez-vous.",
  "Reposez vos yeux : regardez régulièrement au loin, loin de l'écran.",
  "Buvez de l'eau tout au long de la journée, sans attendre d'avoir soif.",
  "Pause d'au moins 20 minutes dès 6 heures de travail ; 10 heures de travail par jour au maximum.",
  "Gardez 11 heures de repos entre deux journées et déconnectez le soir.",
  "Si la surcharge dure, parlez-en à votre responsable ou au service de prévention et de santé au travail.",
];

const LINKS = [
  { href: "https://www.inrs.fr/risques/travail-ecran/prevention-risques.html", label: "INRS : travail sur écran, prévention" },
  { href: "https://www.inrs.fr/risques/psychosociaux/ce-qu-il-faut-retenir.html", label: "INRS : risques psychosociaux" },
  { href: "https://www.service-public.fr/particuliers/vosdroits/F1911", label: "Service-Public : durée du travail et pauses" },
  { href: "https://www.service-public.fr/particuliers/vosdroits/F990", label: "Service-Public : repos quotidien" },
  { href: "https://travail-emploi.gouv.fr/sante-au-travail", label: "Ministère du Travail : santé au travail" },
];

/** Icône « journée surchargée » : au survol ou au focus, conseils de santé et liens officiels. */
export function HealthAlert({ planned, size = "md" }: { planned: string; size?: "sm" | "md" }) {
  const btn = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const show = () => {
    clearTimeout(timer.current);
    const r = btn.current!.getBoundingClientRect();
    const w = 340;
    const left = Math.min(Math.max(8, r.left - w / 2 + r.width / 2), window.innerWidth - w - 8);
    const top = r.bottom + 8 + 360 < window.innerHeight ? r.bottom + 8 : Math.max(8, r.top - 368);
    setPos({ top, left });
  };
  const hide = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setPos(null), 180);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!pos) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setPos(null);
    const scroll = () => setPos(null);
    window.addEventListener("keydown", esc);
    window.addEventListener("scroll", scroll, true);
    return () => {
      window.removeEventListener("keydown", esc);
      window.removeEventListener("scroll", scroll, true);
    };
  }, [pos]);
  return (
    <>
      <button ref={btn} type="button" aria-label={`Journée surchargée (${planned} prévues) : conseils santé`} aria-expanded={!!pos}
        onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={(e) => !card.current?.contains(e.relatedTarget as Node) && hide()} onClick={() => (pos ? setPos(null) : show())}
        className={`inline-flex shrink-0 items-center justify-center rounded-full text-[#7A1F2E] hover:bg-[#7A1F2E]/10 ${size === "sm" ? "size-5" : "size-7"}`}>
        <TriangleAlert aria-hidden className={size === "sm" ? "size-3.5" : "size-[18px]"} strokeWidth={2} />
      </button>
      {pos && createPortal(
        <div ref={card} role="dialog" aria-label="Journée surchargée : prendre soin de sa santé" style={{ top: pos.top, left: pos.left }}
          onMouseEnter={() => clearTimeout(timer.current)} onMouseLeave={hide}
          className="enter fixed z-[80] w-[340px] max-w-[calc(100vw-16px)] rounded-xl border hairline bg-surface p-4 text-left text-sm text-ink shadow-xl">
          <p className="flex items-center gap-2 font-medium text-[#7A1F2E]"><TriangleAlert aria-hidden className="size-4" strokeWidth={2} />Journée surchargée : {planned} prévues</p>
          <p className="mt-1 text-ink-2">Pensez à alléger ou à replanifier. Et d'ici là, prenez soin de vous :</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-ink-2">{TIPS.map((t) => <li key={t}>{t}</li>)}</ul>
          <p className="mt-3 text-xs font-medium uppercase tracking-wide text-ink-3">Recommandations officielles</p>
          <ul className="mt-1 space-y-0.5">
            {LINKS.map((l) => (
              <li key={l.href}>
                <a href={l.href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-accent underline-offset-4 hover:underline">
                  {l.label}<ExternalLink aria-hidden className="size-3" strokeWidth={1.5} />
                </a>
              </li>
            ))}
          </ul>
        </div>,
        document.body,
      )}
    </>
  );
}
