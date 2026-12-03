import type { CertificatEtat } from "@vaeom/shared";
import { ShieldAlert, Terminal } from "lucide-react";
import { MODE } from "./ImportPem";
import { Ligne, date } from "./commun";

/** Côté « avant » ou « après » d'un changement en attente (résumé public écrit par le composant root). */
export type CoteConfirmation = { mode: string; sujet: string | null; emetteur: string | null; empreinte: string | null; debut: string | null; fin: string | null; san: string[] };
/** Changement d'émetteur validé par le serveur, en attente de « sudo vaeom certificat-confirmer » (S-20). */
export type CertConfirmation = { id: string; type: "installer" | "installer_ad" | "interne"; creee: string; expire: string; avant: CoteConfirmation; apres: CoteConfirmation };

/** Changement en attente publié par l'application (composant root 4 et plus), ou null. */
export const confirmationDe = (e: CertificatEtat | undefined): CertConfirmation | null =>
  ((e as (CertificatEtat & { confirmation?: CertConfirmation | null }) | undefined)?.confirmation) ?? null;

export const COMMANDE_CONFIRMER = "sudo vaeom certificat-confirmer";

function Cote({ titre, c }: { titre: string; c: CoteConfirmation }) {
  return (
    <div className="min-w-0 space-y-1">
      <p className="font-medium">{titre}</p>
      <dl className="text-sm">
        <Ligne k="Mode">{MODE[c.mode] ?? c.mode}</Ligne>
        {c.emetteur && <Ligne k="Émetteur">{c.emetteur}</Ligne>}
        {c.empreinte && <Ligne k="Empreinte"><span className="break-all font-mono text-xs">{c.empreinte}</span></Ligne>}
        {c.debut && c.fin && <Ligne k="Validité">du {date(c.debut)} au {date(c.fin)}</Ligne>}
      </dl>
    </div>
  );
}

/**
 * Changement d'émetteur (autre autorité, autre mode, passage au certificat local) : le serveur a tout vérifié mais
 * n'applique rien avant la commande sur le serveur. Un compte administrateur volé ne suffit donc pas à remplacer le
 * certificat. Une nouvelle demande depuis cette page remplace ce changement ; sans confirmation, il expire seul.
 */
export function ConfirmationServeur({ c }: { c: CertConfirmation }) {
  return (
    <section role="status" aria-labelledby="h-confirmation" className="card space-y-3 border border-danger/50">
      <h2 id="h-confirmation" className="flex items-center gap-2"><ShieldAlert aria-hidden className="size-5" strokeWidth={1.5} />En attente de confirmation sur le serveur</h2>
      <p className="text-sm">
        Ce changement d'émetteur a été vérifié, mais <strong>rien n'a changé</strong>. Pour l'appliquer, un administrateur du serveur
        doit lancer, dans une session SSH :
      </p>
      <p className="flex items-center gap-2 rounded-lg bg-surface-2 p-3 font-mono text-sm"><Terminal aria-hidden className="size-4 shrink-0" strokeWidth={1.5} />{COMMANDE_CONFIRMER}</p>
      <p className="text-sm text-ink-2">
        La commande affiche ce qui va changer et demande « oui ». Comparez l'empreinte avec celle du certificat attendu.
        Sans confirmation avant le {date(c.expire)}, la demande est abandonnée. Pour l'abandonner tout de suite : <code>sudo vaeom certificat-annuler</code>.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Cote titre="Avant (en service)" c={c.avant} />
        <Cote titre="Après (demandé)" c={c.apres} />
      </div>
    </section>
  );
}
