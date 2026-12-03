import type { CertActuel, CertificatEtat } from "@vaeom/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, CircleX, FileKey, Info, Landmark, LoaderCircle, MonitorCog, ShieldCheck, TriangleAlert, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { api } from "../api";
import { ErrorText, PageHeader } from "../components/Form";
import { AssistantAd } from "./certificat/AssistantAd";
import { ConfirmationServeur, confirmationDe } from "./certificat/Confirmation";
import { Autorites } from "./certificat/Autorites";
import { Dialogue } from "./certificat/Dialogue";
import { ImportPem, MODE } from "./certificat/ImportPem";
import { Ligne, Messages, RenouveleAuto, Resume, date, duree, jourDate } from "./certificat/commun";

const RESULTAT: Record<string, { texte: string; ton: string }> = {
  aucune: { texte: "Aucune demande traitée", ton: "text-ink-2" },
  en_cours: { texte: "Traitement en cours…", ton: "text-accent" },
  installe: { texte: "Installé et contrôlé", ton: "text-ok" },
  refuse: { texte: "Refusé par le serveur", ton: "text-danger" },
  retour_arriere: { texte: "Échec : l'ancien certificat est remis en service (retour arrière)", ton: "text-danger" },
  echec_critique: { texte: "ÉCHEC CRITIQUE : intervention sur le serveur nécessaire", ton: "text-danger" },
  demande_creee: { texte: "Demande à l'AD créée", ton: "text-ok" },
  demande_annulee: { texte: "Demande à l'AD annulée", ton: "text-ink-2" },
  autorite_ajoutee: { texte: "Autorité de l'entreprise enregistrée", ton: "text-ok" },
  autorite_retiree: { texte: "Autorité de l'entreprise retirée", ton: "text-ink-2" },
  attente_confirmation: { texte: "Vérifié, en attente de confirmation sur le serveur (sudo vaeom certificat-confirmer)", ton: "text-danger" },
};
const TYPE: Record<string, string> = {
  installer: "Import d'un certificat", installer_ad: "Certificat de l'AD", creer_demande_ad: "Demande à l'AD", annuler_demande_ad: "Annulation de la demande à l'AD",
  interne: "Passage au certificat local", autorite: "Autorité de l'entreprise",
};

type Choix = "local" | "ad" | "import";

export function Certificate() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["certificat"],
    queryFn: api.certificate,
    // Suivi en direct tant qu'une demande attend ou est traitée par le composant root.
    refetchInterval: (query) => {
      const d = query.state.data as CertificatEtat | undefined;
      if (d && (d.attente || (d.etat?.etat === "en_cours" && !d.interrompu))) return 2000;
      // Changement en attente de la commande sur le serveur : la page suit la confirmation sans être rechargée.
      return confirmationDe(d) ? 10_000 : false;
    },
  });
  const s = q.data;
  const [choix, setChoix] = useState<Choix | null>(null);
  // Un traitement interrompu (plus de 10 minutes sans nouvelle) ne bloque plus le dépôt : le serveur le tient pour périmé.
  const occupe = !!s && (s.attente || (s.etat?.etat === "en_cours" && !s.interrompu));
  const bloque = s?.attente && s.attenteDepuis && q.dataUpdatedAt - Date.parse(s.attenteDepuis) > 120_000 && s.etat?.etat !== "en_cours";
  const res = s?.etat ? RESULTAT[s.etat.etat] : null;
  const actuel = s?.etat?.actuel;
  const majEtat = (e: CertificatEtat) => qc.setQueryData(["certificat"], e);
  const confirmation = confirmationDe(s);
  // Une demande à l'AD en attente : l'assistant s'ouvre de lui-même (étape 2).
  const vue: Choix | null = choix ?? (s?.demandeAd && s.adDisponible ? "ad" : null);

  return (
    <>
      <PageHeader title="Certificat" intro="Certificat HTTPS du serveur. Le serveur vérifie tout avant d'installer, et remet l'ancien en service si besoin." />
      <div className="grid max-w-6xl items-start gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="space-y-5">
          <section className="card space-y-3" aria-labelledby="h-actuel">
            <h2 id="h-actuel" className="flex items-center gap-2"><ShieldCheck aria-hidden className="size-5" strokeWidth={1.5} />Certificat actuel</h2>
            <ErrorText error={q.error} />
            {s && !s.composant && (
              <div role="status" className="space-y-1 rounded-lg bg-surface-2 p-4 text-sm">
                <p className="font-medium">Composant d'installation absent</p>
                <p className="text-ink-2">Les changements depuis l'interface demandent le composant <code>vaeom-certs</code>. Il s'installe avec <code>sudo bash install.sh</code> sur le serveur. En développement, il n'existe pas.</p>
              </div>
            )}
            {s?.composant && !actuel && <p className="text-sm text-ink-2">État du certificat pas encore relevé par le serveur.</p>}
            {actuel && <EnService a={actuel} maintenant={q.dataUpdatedAt} />}
          </section>
          {s?.composant && confirmation && <ConfirmationServeur c={confirmation} />}
          {s?.composant && <NouveauCertificat etat={s} choix={vue} setChoix={setChoix} />}
          {s?.composant && vue === "local" && <ModeLocal etat={s} occupe={occupe} onEtat={majEtat} fermer={() => setChoix(null)} />}
          {s?.composant && vue === "ad" && s.adDisponible && <AssistantAd etat={s} occupe={occupe} onEtat={majEtat} />}
          {s?.composant && vue === "import" && <ImportPem etat={s} occupe={occupe} onDepose={majEtat} />}
          {s?.composant && (vue === "ad" || s.autorites.length > 0) && <Autorites etat={s} occupe={occupe} onEtat={majEtat} />}
        </div>
        <section className="card space-y-3" aria-labelledby="h-demande" aria-live="polite">
          <h2 id="h-demande">Dernière demande</h2>
          {!s?.etat || !res ? (
            <p className="text-sm text-ink-3">Aucune</p>
          ) : (
            <>
              <p className="meta">{TYPE[s.etat.type] ?? s.etat.type}</p>
              <p role="status" className={`flex items-center gap-2 text-sm font-medium ${res.ton}`}>
                {occupe ? <LoaderCircle aria-hidden className="size-4 animate-spin [animation-duration:2s]" strokeWidth={1.5} />
                  : res.ton === "text-ok" ? <CircleCheck aria-hidden className="size-4" strokeWidth={1.5} />
                    : res.ton === "text-danger" ? <CircleX aria-hidden className="size-4" strokeWidth={1.5} /> : null}
                {s.interrompu ? "Traitement interrompu : recommencez" : s.attente && s.etat.etat !== "en_cours" ? "Demande déposée, en attente de prise en charge…" : res.texte}
              </p>
              {(bloque || s.interrompu) && <p className="text-sm text-danger">La demande n'est pas prise en charge : sur le serveur, <code>sudo vaeom certificat-relancer</code> remet le composant en route (trop de demandes en peu de temps), puis <code>vaeom journaux certs</code> pour le détail.</p>}
              {s.etat.raison && <p className="text-sm">{s.etat.raison}</p>}
              <Messages items={s.etat.avertissements} ton="text-ink-2" icone={<TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" strokeWidth={1.5} />} />
              {s.etat.certificat && <Resume r={s.etat.certificat} validite={false} />}
              <p className="meta">Mis à jour le {date(s.etat.maj)}</p>
            </>
          )}
        </section>
      </div>
    </>
  );
}

/**
 * Certificat en service. Modes renouvelés par Caddy (local, Let's Encrypt) : aucun compte à rebours ni couleur d'alerte,
 * « Renouvelé automatiquement » ; en mode local, validité de l'autorité racine de Caddy (et pas du certificat de 12 h).
 * Alerte seulement si le certificat présenté est réellement expiré (renouvellement en échec).
 */
export function EnService({ a, maintenant }: { a: CertActuel; maintenant: number }) {
  const c = a.certificat;
  const auto = a.mode === "internal" || a.mode === "letsencrypt";
  const expire = !!c && Date.parse(c.fin) <= maintenant;
  return (
    <>
      <p className="flex flex-wrap items-center gap-2 text-sm">Mode : <strong>{MODE[a.mode] ?? a.mode}</strong> · adresse <strong>{a.domaine}</strong>{auto && <RenouveleAuto />}</p>
      {auto && !expire && (
        <p className="flex items-start gap-2 rounded-lg bg-ok-soft/60 p-3 text-sm">
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" strokeWidth={1.5} />
          <span>Aucune action nécessaire. {a.mode === "internal" ? "Caddy fabrique un certificat de quelques heures et le remplace seul, bien avant sa fin." : "Caddy renouvelle seul le certificat auprès de Let's Encrypt."}</span>
        </p>
      )}
      {auto && expire && (
        <p role="alert" className="flex items-start gap-2 rounded-lg bg-danger-soft p-3 text-sm">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" strokeWidth={1.5} />
          <span><strong>Certificat expiré</strong> : le renouvellement automatique a échoué. Consultez <code>vaeom journaux caddy</code> sur le serveur.</span>
        </p>
      )}
      {!c ? <p className="text-sm text-ink-2">Certificat présenté illisible ou absent.</p> : auto ? (
        <dl className="text-sm">
          {c.sujet.trim() && <Ligne k="Sujet">{c.sujet}</Ligne>}
          <Ligne k="Noms couverts">{c.san.length ? c.san.join(", ") : "aucun"}</Ligne>
          <Ligne k="Émetteur">{a.mode === "internal" ? "Autorité locale de Caddy" : c.emetteur}</Ligne>
          {/* Numéro de série : celui que l'administrateur de l'AD cherche pour révoquer l'ancien certificat. */}
          {a.mode !== "internal" && c.serie && <Ligne k="Numéro de série"><span className="break-all font-mono text-xs">{c.serie}</span></Ligne>}
          <Ligne k="Certificat du moment">renouvelé il y a {duree(maintenant - Date.parse(c.debut))} · durée de vie {duree(Date.parse(c.fin) - Date.parse(c.debut))}{a.mode === "internal" ? " (normal dans ce mode)" : ""}</Ligne>
          {a.mode === "internal" && (
            <Ligne k="Autorité racine de Caddy">{a.autoriteLocale ? <>valable jusqu'au {jourDate(a.autoriteLocale.fin)} · à installer sur les postes pour éviter l'avertissement du navigateur</> : "pas encore relevée"}</Ligne>
          )}
        </dl>
      ) : <Resume r={c} />}
      <p className="meta">Relevé le {date(a.releve)}</p>
    </>
  );
}

/** Choix du mode pour un nouveau certificat : local (Caddy), demande à l'AD, ou import (décision du 2026-11-30). */
export function NouveauCertificat({ etat, choix, setChoix }: { etat: CertificatEtat; choix: Choix | null; setChoix: (c: Choix | null) => void }) {
  const options: { id: Choix; titre: string; texte: string; Icon: typeof Landmark; v3: boolean }[] = [
    { id: "local", titre: "Local, généré automatiquement", texte: "Caddy fabrique et renouvelle seul le certificat. Le navigateur avertit tant que l'autorité de Caddy n'est pas installée sur les postes.", Icon: MonitorCog, v3: true },
    { id: "ad", titre: "Demander à l'AD de l'entreprise", texte: "Le serveur prépare une demande. Vous la faites signer par l'AD, puis vous déposez le fichier reçu. Reconnu par les postes du domaine.", Icon: Landmark, v3: true },
    { id: "import", titre: "Importer un certificat existant", texte: "Vous avez déjà le certificat et sa clé privée (fichiers PEM).", Icon: FileKey, v3: false },
  ];
  return (
    <section className="card space-y-3" aria-labelledby="h-nouveau">
      <h2 id="h-nouveau">Nouveau certificat</h2>
      <p className="text-sm text-ink-2">Choisissez comment obtenir le certificat.</p>
      {!etat.adDisponible && (
        <p role="status" className="rounded-lg bg-surface-2 p-3 text-sm">Pour activer « Local » et « Demander à l'AD », relancez <code>sudo bash install.sh</code> sur le serveur (une fois). L'import reste possible.</p>
      )}
      <div className="grid gap-3 md:grid-cols-3" role="group" aria-label="Mode du nouveau certificat">
        {options.map((o) => {
          const off = o.v3 && !etat.adDisponible;
          return (
            <button key={o.id} type="button" aria-pressed={choix === o.id} disabled={off} onClick={() => setChoix(choix === o.id ? null : o.id)}
              className={`flex h-full flex-col items-start gap-1 rounded-lg border p-3 text-left text-sm disabled:opacity-60 ${choix === o.id ? "border-accent bg-accent-soft" : "hairline bg-surface hover:bg-surface-2"}`}>
              <span className="flex items-center gap-2 font-medium text-ink"><o.Icon aria-hidden className="size-4" strokeWidth={1.5} />{o.titre}</span>
              <span className="text-ink-2">{o.texte}</span>
              {o.id === "local" && etat.etat?.actuel?.mode === "internal" && <span className="meta">Déjà utilisé</span>}
              {o.id === "ad" && etat.demandeAd && <span className="meta">Une demande est en attente</span>}
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** Passage au certificat local (autorité interne de Caddy), par le composant root, avec confirmation et retour arrière. */
function ModeLocal({ etat, occupe, onEtat, fermer }: { etat: CertificatEtat; occupe: boolean; onEtat: (e: CertificatEtat) => void; fermer: () => void }) {
  const [dialogue, setDialogue] = useState(false);
  const [confirme, setConfirme] = useState(false);
  const passer = useMutation({ mutationFn: api.certificateLocal, onSuccess: (e) => { setDialogue(false); onEtat(e); } });
  const mode = etat.etat?.actuel?.mode ?? "inconnu";
  const deja = mode === "internal";
  const texte: ReactNode = (
    <ul className="list-disc space-y-1 pl-5">
      <li>Caddy fabrique le certificat et le renouvelle seul. Rien à surveiller.</li>
      <li>Les postes doivent avoir l'autorité de Caddy, sinon le navigateur avertit (voir le guide d'installation).</li>
      {mode === "fichiers" && <li>Le certificat fourni actuel et sa clé sont retirés de Caddy après le passage (copie gardée sur le serveur, lisible par root seulement).</li>}
      <li>Si Caddy ne repart pas, l'ancienne configuration est remise en service automatiquement.</li>
      <li>Rien ne change avant la confirmation sur le serveur : <code>sudo vaeom certificat-confirmer</code> (session SSH).</li>
    </ul>
  );
  return (
    <section className="card space-y-3" aria-labelledby="h-local">
      <h2 id="h-local" className="flex items-center gap-2"><MonitorCog aria-hidden className="size-5" strokeWidth={1.5} />Certificat local, généré automatiquement</h2>
      {deja ? (
        <p className="text-sm">Ce mode est déjà utilisé. Rien à faire.</p>
      ) : (
        <>
          <div className="text-sm text-ink-2">{texte}</div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-primary" disabled={occupe || passer.isPending} onClick={() => { setConfirme(false); setDialogue(true); }}><MonitorCog aria-hidden />Passer au certificat local…</button>
            <button type="button" className="btn-ghost" onClick={fermer}><X aria-hidden />Annuler</button>
          </div>
          {passer.isSuccess && <p role="status" className="text-sm text-ink-2">Passage demandé. Suivez le résultat dans « Dernière demande ».</p>}
        </>
      )}
      {dialogue && (
        <Dialogue titre="Passer au certificat local ?" onClose={() => setDialogue(false)}
          actions={<>
            <button type="button" className="btn-ghost" onClick={() => setDialogue(false)}><X aria-hidden />Annuler</button>
            <button type="button" className="btn-primary" disabled={!confirme || passer.isPending} onClick={() => passer.mutate()}>
              {passer.isPending ? <LoaderCircle aria-hidden className="animate-spin [animation-duration:2s]" /> : <MonitorCog aria-hidden />}Passer au certificat local
            </button>
          </>}>
          <p>Aujourd'hui : <strong>{MODE[mode] ?? mode}</strong>.</p>
          {texte}
          <label className="flex items-start gap-2 rounded-md bg-danger-soft p-3">
            <input type="checkbox" className="mt-0.5 size-4 accent-accent" checked={confirme} onChange={(e) => setConfirme(e.target.checked)} />
            <span>Je confirme le passage au certificat local.</span>
          </label>
          <ErrorText error={passer.error} />
        </Dialogue>
      )}
    </section>
  );
}
