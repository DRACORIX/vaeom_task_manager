import { Columns2, Info, Lock, Share2, Users, Check } from "lucide-react";
import { Link } from "react-router";
import { usePrefs } from "../lib/prefs";

/**
 * Message de première visite de l'agenda personnel ou de l'espace d'équipe : ce qui reste privé, ce qui est partagé,
 * et quels boutons utiliser. « J'ai compris » est enregistré par le serveur (préférence du compte), il ne revient plus.
 */
export function IntroBanner({ kind }: { kind: "perso" | "equipe" }) {
  const { prefs, ready, save } = usePrefs();
  const field = kind === "perso" ? "introPerso" : "introEquipe";
  if (!ready || prefs[field]) return null;
  const li = "flex gap-2 [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:stroke-[1.75] [&_svg]:text-ink-2";
  return (
    <section aria-label="À savoir" className="mb-5 rounded-md border border-ink-3/60 bg-surface px-4 py-3">
      <h2 className="mb-2 flex items-center gap-2 text-base"><Info aria-hidden className="size-[18px] text-accent" strokeWidth={1.75} />
        {kind === "perso" ? "Votre espace personnel : ce qui est privé, ce qui est partagé" : "L'espace de l'équipe : ce qui est partagé, ce qui reste privé"}
      </h2>
      <ul className="space-y-1.5 text-sm text-ink-2">
        {kind === "perso" ? (
          <>
            <li className={li}><Lock aria-hidden /><span><strong className="font-medium text-ink">Privé</strong> : vos tâches, votre agenda et vos étiquettes ne sont visibles que de vous. Ni l'administrateur ni un responsable d'équipe ne les voient.</span></li>
            <li className={li}><Share2 aria-hidden /><span><strong className="font-medium text-ink">Partagé seulement si vous le décidez</strong> : menu <Link className="underline" to="/partages">Partages</Link>, pour une personne choisie, avec les droits choisis. Vos rappels restent toujours privés.</span></li>
            <li className={li}><Users aria-hidden /><span>Les tâches d'équipe sont dans le menu <strong className="font-medium text-ink">Équipe</strong>. Une tâche d'équipe porte une petite icône de groupe.</span></li>
            <li className={li}><Columns2 aria-hidden /><span>Pour voir votre agenda et celui d'une équipe (ou d'une personne qui vous a partagé le sien) ensemble : bouton <strong className="font-medium text-ink">Deux calendriers</strong>, puis <strong className="font-medium text-ink">Superposés</strong> ou <strong className="font-medium text-ink">Côte à côte</strong>. Une pastille de couleur (ou la moitié du jour) indique le calendrier.</span></li>
          </>
        ) : (
          <>
            <li className={li}><Users aria-hidden /><span><strong className="font-medium text-ink">Partagé avec l'équipe</strong> : les tâches, l'agenda et les étiquettes de l'équipe sont visibles de ses membres ayant le droit « Voir ». Ajouter, modifier, replanifier, supprimer et gérer les étiquettes dépendent des droits donnés par le responsable (onglet Membres).</span></li>
            <li className={li}><Lock aria-hidden /><span><strong className="font-medium text-ink">Toujours privé</strong> : vos tâches personnelles, vos étiquettes personnelles et vos rappels. Le motif d'une absence n'est montré qu'à qui vous le choisissez.</span></li>
            <li className={li}><Columns2 aria-hidden /><span>Pour voir l'équipe et votre agenda personnel ensemble : bouton <strong className="font-medium text-ink">Deux calendriers</strong> de l'onglet Agenda. Votre agenda n'est montré qu'à vous, même affiché ici.</span></li>
          </>
        )}
      </ul>
      <button className="btn-secondary mt-3 h-8 px-3 text-sm" onClick={() => save({ [field]: true })}><Check aria-hidden />J'ai compris</button>
    </section>
  );
}
