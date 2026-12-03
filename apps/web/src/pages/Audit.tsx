import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import { JOURNAL_METHODS } from "@vaeom/shared";
import { Download, Filter, History, ListTree, RotateCcw, ShieldAlert } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useSearchParams } from "react-router";
import { api } from "../api";
import { ErrorText, PageHeader } from "../components/Form";
import { useToast } from "../components/Toast";
import { downloadBlob, fileNameOf } from "../lib/download";

// Libellés lisibles ; le code technique reste visible en second.
export const LABELS: Record<string, string> = {
  "auth.connexion": "Connexion",
  "auth.deconnexion": "Déconnexion",
  "auth.echec": "Échec de connexion",
  "auth.verrouillage": "Compte verrouillé",
  "auth.mdp_change": "Mot de passe changé",
  "auth.rafale": "Rafale d'échecs de connexion sur un compte",
  "auth.code_secours": "Connexion avec un code de secours",
  "compte.session_fermee": "Session fermée par la personne",
  "compte.sessions_fermees": "Autres sessions fermées par la personne",
  "compte.double_auth_activee": "Double authentification activée",
  "compte.double_auth_desactivee": "Double authentification désactivée",
  "compte.codes_secours_renouveles": "Codes de secours renouvelés",
  "compte.email_change": "Adresse e-mail changée",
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
  "equipe.invitation_perimee": "Invitation périmée (l'invitant n'a plus ce droit)",
  "equipe.droits_reprise": "Droit ajouté par la mise à jour",
  "tache.liste_modifiee": "Liste de contrôle modifiée",
  "tache.liste_cochee": "Élément de liste coché",
  "tache.liste_decochee": "Élément de liste décoché",
  "tache.archivee": "Tâche archivée à la main",
  "tache.restauree": "Tâche restaurée (sortie des archives)",
  "tache.supprimee": "Tâche supprimée",
  "tache.calendrier_change": "Tâche changée de calendrier",
  "tache.deplacement_annule": "Déplacement de tâche annulé",
  "tache.serie_creee": "Tâche récurrente créée",
  "tache.serie_modifiee": "Série modifiée (occurrences suivantes)",
  "tache.serie_supprimee": "Occurrences suivantes supprimées",
  "tache.serie_arretee": "Série arrêtée",
  "certificat.depose": "Certificat déposé",
  "certificat.installe": "Certificat installé",
  "certificat.refuse": "Certificat refusé",
  "certificat.retour_arriere": "Certificat : retour arrière",
  "certificat.echec_critique": "Certificat : échec critique",
  "certificat.attente_confirmation": "Certificat : en attente de confirmation sur le serveur",
  "certificat.plafond": "Certificat : trop de demandes",
  "certificat.mode_local_demande": "Certificat : passage au certificat local demandé",
  "certificat.demande_ad": "Certificat : demande à l'AD demandée",
  "certificat.demande_creee": "Certificat : demande à l'AD créée",
  "certificat.demande_telechargee": "Certificat : demande à l'AD téléchargée",
  "certificat.demande_annulation": "Certificat : annulation de la demande à l'AD demandée",
  "certificat.demande_annulee": "Certificat : demande à l'AD annulée",
  "certificat.demande_expiree": "Certificat : demande à l'AD expirée (30 jours)",
  "certificat.ad_depose": "Certificat de l'AD déposé",
  "certificat.cle_refusee": "Certificat : clé privée refusée",
  "certificat.autorite_demande": "Certificat : autorité de l'entreprise (demande)",
  "certificat.autorite_ajoutee": "Certificat : autorité de l'entreprise ajoutée",
  "certificat.autorite_retiree": "Certificat : autorité de l'entreprise retirée",
  "admin.compte_desactive": "Compte désactivé",
  "admin.compte_reactive": "Compte réactivé",
  "admin.compte_deverrouille": "Compte déverrouillé",
  "admin.jours_feries": "Jours fériés modifiés",
  "admin.fuseau": "Fuseau horaire modifié",
  "compte.profil": "Profil modifié",
  "support.ticket_ouvert": "Demande de support ouverte",
  "support.statut": "Statut de demande modifié",
  "journal.export": "Export du journal",
  "journal.pertes": "Entrées du journal perdues",
  "journal.rejets_regroupes": "Rejets anonymes regroupés (401, 403, 404)",
  "admin.compte_supprime": "Compte supprimé",
  "admin.compte_exporte": "Données d'un compte exportées",
  "admin.mdp_reinitialise": "Mot de passe réinitialisé par un admin",
  "admin.sous_admin_nomme": "Sous-administrateur nommé",
  "admin.sous_admin_revoque": "Sous-administrateur révoqué",
  "compte.export": "Export de ses données",
  "profil.photo": "Photo de profil changée",
  "profil.photo.retiree": "Photo de profil retirée",
  "absence.motif_partage": "Motif d'absence partagé",
  "partage.invitation": "Partage de calendrier proposé",
  "partage.accepte": "Partage de calendrier accepté",
  "partage.refuse": "Partage de calendrier refusé",
  "partage.droits": "Droits d'un partage modifiés",
  "partage.retire": "Partage de calendrier retiré",
  "partage.quitte": "Partage de calendrier quitté",
  "maj.verification": "Recherche de mise à jour",
  "maj.lancement": "Mise à jour lancée",
};
const ALERT = new Set(["auth.echec", "auth.verrouillage", "auth.rafale", "installation.reset_refuse"]);

const TABS = [
  { id: "evenements", label: "Événements", icon: ShieldAlert },
  { id: "requetes", label: "Requêtes", icon: ListTree },
] as const;

/** canExport : export CSV réservé à l'administrateur (le serveur le vérifie aussi). */
export function Audit({ canExport = false }: { canExport?: boolean }) {
  const [params, setParams] = useSearchParams();
  const tab = params.get("onglet") === "requetes" ? "requetes" : "evenements";
  return (
    <>
      <PageHeader title="Journal" intro={tab === "requetes"
        ? "Chaque requête reçue par le serveur : route, statut, durée, compte et adresse. Conservation : 90 jours au plus."
        : "Les 200 derniers événements de sécurité. Conservation : 365 jours."} />
      <div role="tablist" aria-label="Journal" className="mb-5 flex flex-wrap gap-1 border-b hairline">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setParams(t.id === "evenements" ? {} : { onglet: t.id }, { replace: true })}
            className={`-mb-px flex h-10 items-center gap-2 border-b-2 px-3 text-[0.9375rem] transition-colors duration-200 [&_svg]:size-[18px] [&_svg]:stroke-[1.5] ${tab === t.id ? "border-accent text-ink" : "border-transparent text-ink-2 hover:text-ink"}`}>
            <t.icon aria-hidden />{t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel">{tab === "requetes" ? <Requests canExport={canExport} /> : <SecurityEvents canExport={canExport} />}</div>
    </>
  );
}

function SecurityEvents({ canExport }: { canExport: boolean }) {
  const q = useQuery({ queryKey: ["audit"], queryFn: api.audit });
  return (
    <>
      {canExport && <EventsExport />}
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
                  {a.actorName && a.actorName !== a.actor ? <><span className="block">{a.actorName}</span><span className="block text-sm text-ink-3">{a.actor}</span></> : (a.actor ?? "inconnu")}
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

type Filters = { du: string; au: string; utilisateur: string; methode: string; statut: string; route: string; ip: string };
const EMPTY: Filters = { du: "", au: "", utilisateur: "", methode: "", statut: "", route: "", ip: "" };
const STATUTS = ["2xx", "3xx", "4xx", "5xx", "401", "403", "404", "429"];

/** Filtres saisis → paramètres de l'API (champs vides non envoyés ; dates locales converties en UTC). Le serveur valide tout. */
function toQuery(f: Filters, avant?: number) {
  const v = (x: string) => x.trim() || undefined;
  const at = (x: string) => (x ? new Date(x).toISOString() : undefined);
  return { du: at(f.du), au: at(f.au), utilisateur: v(f.utilisateur), methode: v(f.methode), statut: v(f.statut), route: v(f.route), ip: v(f.ip), avant, limite: 100 };
}

function Requests({ canExport }: { canExport: boolean }) {
  const [draft, setDraft] = useState<Filters>(EMPTY);
  const [applied, setApplied] = useState<Filters>(EMPTY);
  const q = useInfiniteQuery({
    queryKey: ["journal-requetes", applied],
    queryFn: ({ pageParam }) => api.journalRequests(toQuery(applied, pageParam)),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => last.next ?? undefined,
  });
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];
  const set = (k: keyof Filters) => (e: { target: { value: string } }) => setDraft({ ...draft, [k]: e.target.value });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setApplied(draft);
  };
  const exp = useExport();
  // Exporter = filtrer avec les mêmes critères, puis télécharger : le fichier correspond à ce qui est affiché.
  const doExport = (format: ExportFormat) => {
    setApplied(draft);
    const { du, au, utilisateur, methode, statut, route, ip } = toQuery(draft);
    exp.mutate({ source: "requetes", format, du, au, utilisateur, methode, statut, route, ip });
  };
  return (
    <>
      <form onSubmit={submit} className="card mb-4 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4" aria-label="Filtrer les requêtes">
        <label className="text-sm text-ink-2">Du<input className="input mt-1" type="datetime-local" value={draft.du} onChange={set("du")} /></label>
        <label className="text-sm text-ink-2">Au<input className="input mt-1" type="datetime-local" value={draft.au} onChange={set("au")} /></label>
        <label className="text-sm text-ink-2">Compte<input className="input mt-1" maxLength={64} placeholder="identifiant ou « anonyme »" value={draft.utilisateur} onChange={set("utilisateur")} /></label>
        <label className="text-sm text-ink-2">Adresse IP<input className="input mt-1" maxLength={64} value={draft.ip} onChange={set("ip")} /></label>
        <label className="text-sm text-ink-2">Méthode
          <select className="input mt-1" value={draft.methode} onChange={set("methode")}>
            <option value="">Toutes</option>
            {JOURNAL_METHODS.map((m) => <option key={m}>{m}</option>)}
          </select>
        </label>
        <label className="text-sm text-ink-2">Statut
          <select className="input mt-1" value={draft.statut} onChange={set("statut")}>
            <option value="">Tous</option>
            {STATUTS.map((s) => <option key={s}>{s}</option>)}
          </select>
        </label>
        <label className="text-sm text-ink-2">Route (début)<input className="input mt-1" maxLength={200} placeholder="/api/tasks" value={draft.route} onChange={set("route")} /></label>
        <div className="flex items-end gap-2">
          <button className="btn-primary"><Filter aria-hidden />Filtrer</button>
          <button type="button" className="btn-ghost" onClick={() => { setDraft(EMPTY); setApplied(EMPTY); }}><RotateCcw aria-hidden />Effacer</button>
        </div>
        {canExport && <ExportAction exp={exp} onClick={doExport} />}
      </form>
      <ErrorText error={q.error} />
      <div className="card overflow-x-auto p-0">
        <table className="w-full text-left text-[0.9375rem]">
          <thead className="border-b hairline text-sm text-ink-2">
            <tr>
              <th scope="col" className="px-5 py-3 font-medium">Date</th>
              <th scope="col" className="px-5 py-3 font-medium">Requête</th>
              <th scope="col" className="px-5 py-3 font-medium">Statut</th>
              <th scope="col" className="px-5 py-3 font-medium">Durée</th>
              <th scope="col" className="px-5 py-3 font-medium">Compte</th>
              <th scope="col" className="px-5 py-3 font-medium">Adresse</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b hairline transition-colors duration-200 last:border-0 hover:bg-surface-2/50">
                <td className="px-5 py-2.5 whitespace-nowrap text-ink-2 tabular-nums">{new Date(r.at).toLocaleString("fr-FR")}</td>
                <td className="px-5 py-2.5"><span className="text-ink-2">{r.method}</span> <span className="break-all">{r.route}</span></td>
                <td className="px-5 py-2.5 tabular-nums">
                  <span className="flex items-center gap-2">
                    <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${r.status >= 500 ? "bg-danger" : "bg-control"}`} />
                    {r.status}
                    {r.status >= 500 && <span className="sr-only"> (erreur serveur)</span>}
                  </span>
                </td>
                <td className="px-5 py-2.5 whitespace-nowrap text-ink-2 tabular-nums">{r.ms} ms</td>
                <td className="px-5 py-2.5">{r.user ?? <span className="text-ink-3">anonyme</span>}</td>
                <td className="px-5 py-2.5 text-ink-2 tabular-nums">{r.ip ?? ""}</td>
              </tr>
            ))}
            {q.isSuccess && !rows.length && (
              <tr><td colSpan={6} className="px-5 py-6 text-ink-2">Aucune requête pour ces filtres.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {q.hasNextPage && (
        <button className="btn-secondary mt-4" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}><History aria-hidden />Plus anciennes</button>
      )}
    </>
  );
}

// ── Export CSV / JSON ──────────────────────────────────────
type ExportQuery = Record<string, string | number | undefined>;
type ExportFormat = "csv" | "json";
const FORMATS: { id: ExportFormat; label: string; hint: string }[] = [
  { id: "csv", label: "CSV", hint: "tableur (Excel), séparateur « ; »" },
  { id: "json", label: "JSON", hint: "outils et scripts" },
];

/** Téléchargement de l'export : nom de fichier horodaté donné par le serveur ; erreur (413 : trop de lignes) affichée. */
function useExport() {
  const toast = useToast();
  return useMutation({
    mutationFn: (f: ExportQuery) => api.journalExport(f),
    onSuccess: ({ blob, disposition }, f) => {
      const format = f.format === "json" ? "json" : "csv";
      downloadBlob(blob, fileNameOf(disposition, `vaeom-journal-${String(f.source)}.${format}`));
      toast({ message: `Export ${format.toUpperCase()} enregistré dans vos téléchargements` });
    },
  });
}

/** Choix du format, à côté du bouton « Exporter » : boutons radio groupés (flèches du clavier entre CSV et JSON). */
function FormatChoice({ value, onChange, name }: { value: ExportFormat; onChange: (f: ExportFormat) => void; name: string }) {
  return (
    <fieldset className="flex items-center gap-1 rounded-lg border hairline p-0.5">
      <legend className="sr-only">Format du fichier</legend>
      {FORMATS.map((f) => (
        <label key={f.id} title={f.hint}
          className={`flex h-8 cursor-pointer items-center rounded-md px-3 text-sm transition-colors duration-200 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent ${value === f.id ? "bg-surface-2 font-medium text-ink" : "text-ink-2 hover:text-ink"}`}>
          <input type="radio" className="sr-only" name={name} value={f.id} checked={value === f.id} onChange={() => onChange(f.id)} />
          {f.label}<span className="sr-only"> : {f.hint}</span>
        </label>
      ))}
    </fieldset>
  );
}

function ExportAction({ exp, onClick }: { exp: ReturnType<typeof useExport>; onClick: (format: ExportFormat) => void }) {
  const [format, setFormat] = useState<ExportFormat>("csv");
  return (
    <div className="space-y-2 sm:col-span-2 lg:col-span-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <button type="button" className="btn-secondary" disabled={exp.isPending} onClick={() => onClick(format)}><Download aria-hidden />{exp.isPending ? "Export en cours…" : "Exporter"}</button>
        <FormatChoice name="format-requetes" value={format} onChange={setFormat} />
        <span className="text-sm text-ink-3">Mêmes filtres que l'affichage · 100 000 lignes au plus{format === "csv" ? " · séparateur « ; », lisible par Excel" : " · tableau d'objets"}</span>
      </div>
      <ErrorText error={exp.error} />
    </div>
  );
}

// Types d'événements proposés : familles (début du code), puis chaque code connu.
const FAMILIES = [
  ["auth.", "Connexions (toutes)"], ["compte.", "Comptes (toutes)"], ["admin.", "Administration (toutes)"], ["equipe.", "Équipes (toutes)"], ["tache.", "Tâches (toutes)"],
  ["installation.", "Installation (toutes)"], ["support.", "Support (toutes)"], ["journal.", "Journal (toutes)"],
  ["partage.", "Partages de calendrier (toutes)"], ["profil.", "Photos de profil (toutes)"], ["maj.", "Mises à jour (toutes)"],
  ["absence.", "Absences (toutes)"],
] as const;

type EventFilters = { du: string; au: string; utilisateur: string; action: string; ip: string };
const NO_EVENT_FILTER: EventFilters = { du: "", au: "", utilisateur: "", action: "", ip: "" };

/** Export des événements du journal complet (journal.db), avec ses propres filtres : la liste ci-dessous reste celle des 200 derniers. */
function EventsExport() {
  const [f, setF] = useState<EventFilters>(NO_EVENT_FILTER);
  const [format, setFormat] = useState<ExportFormat>("csv");
  const exp = useExport();
  const set = (k: keyof EventFilters) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const v = (x: string) => x.trim() || undefined;
  const at = (x: string) => (x ? new Date(x).toISOString() : undefined);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    exp.mutate({ source: "evenements", format, du: at(f.du), au: at(f.au), utilisateur: v(f.utilisateur), action: v(f.action), ip: v(f.ip) });
  };
  return (
    <details className="card mb-4 p-4">
      <summary className="cursor-pointer font-medium text-ink">Exporter les événements (CSV ou JSON)</summary>
      <form onSubmit={submit} className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Filtres de l'export des événements">
        <label className="text-sm text-ink-2">Du<input className="input mt-1" type="datetime-local" value={f.du} onChange={set("du")} /></label>
        <label className="text-sm text-ink-2">Au<input className="input mt-1" type="datetime-local" value={f.au} onChange={set("au")} /></label>
        <label className="text-sm text-ink-2">Compte<input className="input mt-1" maxLength={64} placeholder="identifiant ou « anonyme »" value={f.utilisateur} onChange={set("utilisateur")} /></label>
        <label className="text-sm text-ink-2">Adresse IP<input className="input mt-1" maxLength={64} value={f.ip} onChange={set("ip")} /></label>
        <label className="text-sm text-ink-2 sm:col-span-2">Type d'événement
          <select className="input mt-1" value={f.action} onChange={set("action")}>
            <option value="">Tous</option>
            <optgroup label="Familles">{FAMILIES.map(([id, l]) => <option key={id} value={id}>{l}</option>)}</optgroup>
            <optgroup label="Un type précis">{Object.entries(LABELS).map(([id, l]) => <option key={id} value={id}>{l}</option>)}</optgroup>
          </select>
        </label>
        <div className="flex flex-wrap items-end gap-2 sm:col-span-2">
          <button className="btn-secondary" disabled={exp.isPending}><Download aria-hidden />{exp.isPending ? "Export en cours…" : "Exporter"}</button>
          <FormatChoice name="format-evenements" value={format} onChange={setFormat} />
          <button type="button" className="btn-ghost" onClick={() => setF(NO_EVENT_FILTER)}><RotateCcw aria-hidden />Effacer</button>
        </div>
        <p className="text-sm text-ink-3 sm:col-span-2 lg:col-span-4">Journal complet (connexions, sécurité, administration), selon sa durée de conservation · 100 000 lignes au plus.</p>
        <div className="sm:col-span-2 lg:col-span-4"><ErrorText error={exp.error} /></div>
      </form>
    </details>
  );
}
