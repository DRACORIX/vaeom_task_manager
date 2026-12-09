import type { NavSection as NavSectionId } from "@vaeom/shared";
import { ChevronDown } from "lucide-react";
import { type ReactNode, useState } from "react";
import { usePrefs } from "../lib/prefs";

/** Pages de chaque section : la section qui contient la page affichée reste dépliée (on ne perd pas où l'on est). */
const SECTION_PATHS: Record<NavSectionId, RegExp> = {
  personnel: /^\/(agenda|taches|etiquettes|partages)(\/|$)/,
  equipe: /^\/equipes(\/|$)/,
  administration: /^\/admin(\/|$)/,
  aide: /^\/(aide|support)(\/|$)/,
};
export const sectionOf = (pathname: string): NavSectionId | null =>
  (Object.keys(SECTION_PATHS) as NavSectionId[]).find((s) => SECTION_PATHS[s].test(pathname)) ?? null;

/**
 * Sections repliables de la barre latérale. L'état replié est une préférence du compte (`navCollapsed`, validée par le
 * serveur) ; tant qu'elle n'est pas chargée (ou si elle ne charge pas), tout est déplié. La section de la page affichée
 * s'affiche dépliée même si elle est repliée dans les préférences ; la replier alors ne vaut que pour cette page.
 */
export function useNavSections(pathname: string) {
  const { prefs, ready, save } = usePrefs();
  const collapsed: readonly NavSectionId[] = ready ? prefs.navCollapsed : [];
  const active = sectionOf(pathname);
  // Section active repliée à la main sur cette page : { section, page } ; oubliée dès qu'on change de page.
  const [closedHere, setClosedHere] = useState<{ id: NavSectionId; at: string } | null>(null);
  const isOpen = (id: NavSectionId) =>
    id === active ? !(closedHere?.id === id && closedHere.at === pathname) : !collapsed.includes(id);
  const toggle = (id: NavSectionId) => {
    if (isOpen(id)) {
      if (id === active) setClosedHere({ id, at: pathname });
      if (!collapsed.includes(id)) save({ navCollapsed: [...collapsed, id] });
    } else {
      if (closedHere?.id === id) setClosedHere(null);
      if (collapsed.includes(id)) save({ navCollapsed: collapsed.filter((s) => s !== id) });
    }
  };
  return { isOpen, toggle };
}

export function NavSection({ id, title, open, onToggle, children }: { id: NavSectionId; title: string; open: boolean; onToggle: () => void; children: ReactNode }) {
  const panel = `nav-section-${id}`;
  return (
    <div>
      <button type="button" aria-expanded={open} aria-controls={panel} onClick={onToggle}
        className="group mb-1 flex w-full items-center justify-between rounded-md px-3 py-0.5 text-left text-sm text-ink-3 transition-colors duration-200 hover:text-ink focus-visible:text-ink">
        <span>{title}</span>
        <ChevronDown aria-hidden strokeWidth={1.75}
          className={`size-4 shrink-0 transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-180" : ""}`} />
      </button>
      {/* Replié : hauteur nulle (transition douce) et contenu inerte (ni focus clavier, ni lecteur d'écran). */}
      <div id={panel} inert={!open}
        className={`grid transition-[grid-template-rows] duration-200 motion-reduce:transition-none ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
        {/* Marge négative : le repère de la page active (à gauche du lien) n'est pas rogné. */}
        <div className="-ml-3 min-h-0 space-y-0.5 overflow-hidden pl-3">{children}</div>
      </div>
    </div>
  );
}
