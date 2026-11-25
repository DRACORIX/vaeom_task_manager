import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { ErrorText, PageHeader } from "../components/Form";

// Libellés lisibles ; le code technique reste visible en second.
const LABELS: Record<string, string> = {
  "auth.connexion": "Connexion",
  "auth.deconnexion": "Déconnexion",
  "auth.echec": "Échec de connexion",
  "auth.verrouillage": "Compte verrouillé",
  "auth.mdp_change": "Mot de passe changé",
  "compte.inscription": "Inscription",
  "admin.compte_cree": "Compte créé par un admin",
  "admin.parametres": "Paramètres modifiés",
  "installation.admin_cree": "Administrateur créé",
  "installation.admin_reinitialise": "Accès admin réinitialisé",
  "installation.reset_refuse": "Réinitialisation refusée",
  "installation.mdp_reinitialise": "Mot de passe réinitialisé (console)",
  "equipe.creee": "Équipe créée",
  "equipe.modifiee": "Équipe renommée",
  "equipe.supprimee": "Équipe supprimée",
  "equipe.membre_ajoute": "Membre ajouté à une équipe",
  "equipe.membre_retire": "Membre retiré d'une équipe",
  "equipe.droits": "Droits d'équipe modifiés",
  "equipe.invitation": "Invitation à une équipe envoyée",
  "equipe.invitation_retiree": "Invitation retirée",
  "equipe.invitation_acceptee": "Invitation acceptée",
  "equipe.invitation_refusee": "Invitation refusée",
  "admin.compte_desactive": "Compte désactivé",
  "admin.compte_reactive": "Compte réactivé",
  "admin.compte_deverrouille": "Compte déverrouillé",
  "admin.jours_feries": "Jours fériés modifiés",
  "admin.fuseau": "Fuseau horaire modifié",
  "compte.profil": "Profil modifié",
  "support.ticket_ouvert": "Demande de support ouverte",
  "support.statut": "Statut de demande modifié",
};
const ALERT = new Set(["auth.echec", "auth.verrouillage", "installation.reset_refuse"]);

export function Audit() {
  const q = useQuery({ queryKey: ["audit"], queryFn: api.audit });
  return (
    <>
      <PageHeader title="Journal" intro="Les 200 derniers événements de sécurité. Conservation : 365 jours." />
      <ErrorText error={q.error} />
      <div className="card overflow-x-auto p-0">
        <table className="w-full text-left text-[0.9375rem]">
          <thead className="border-b hairline text-sm text-ink-2">
            <tr>
              <th scope="col" className="px-5 py-3 font-medium">Date</th>
              <th scope="col" className="px-5 py-3 font-medium">Événement</th>
              <th scope="col" className="px-5 py-3 font-medium">Compte</th>
              <th scope="col" className="px-5 py-3 font-medium">Adresse</th>
              <th scope="col" className="px-5 py-3 font-medium">Détail</th>
            </tr>
          </thead>
          <tbody>
            {q.data?.map((a) => (
              <tr key={a.id} className="border-b hairline transition-colors duration-200 last:border-0 hover:bg-surface-2/50">
                <td className="px-5 py-2.5 whitespace-nowrap text-ink-2 tabular-nums">{new Date(a.at).toLocaleString("fr-FR")}</td>
                <td className="px-5 py-2.5">
                  <span className="flex items-center gap-2">
                    <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${ALERT.has(a.action) ? "bg-danger" : "bg-control"}`} />
                    {LABELS[a.action] ?? a.action}
                    {ALERT.has(a.action) && <span className="sr-only"> (alerte)</span>}
                  </span>
                </td>
                <td className="px-5 py-2.5">
                  {a.actorName && a.actorName !== a.actor ? <><span className="block">{a.actorName}</span><span className="block text-sm text-ink-3">{a.actor}</span></> : (a.actor ?? "—")}
                </td>
                <td className="px-5 py-2.5 text-ink-2 tabular-nums">{a.ip ?? ""}</td>
                <td className="px-5 py-2.5 text-ink-2">{a.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
