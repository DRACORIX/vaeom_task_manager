import type { CertificatAnalyse, CertificatEtat, CertResume } from "@vaeom/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, FileKey, LoaderCircle, ShieldCheck, TriangleAlert, Upload, X } from "lucide-react";
import { type DragEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { ErrorText, PageHeader } from "../components/Form";

type Slot = "certificat" | "cle" | "chaine";
type Fichier = { nom: string; texte: string };
const SLOTS: { id: Slot; label: string; aide: string }[] = [
  { id: "certificat", label: "Certificat", aide: "certificat du serveur, ou chaîne complète" },
  { id: "cle", label: "Clé privée", aide: "non chiffrée" },
  { id: "chaine", label: "Chaîne intermédiaire", aide: "facultative si déjà incluse" },
];
const MAX_FICHIER = 70 * 1024;
const ATTENTE_CONFIRMATION = 5;
const MODE: Record<string, string> = {
  fichiers: "certificat fourni (fichiers)",
  internal: "certificat interne (autorité de Caddy)",
  letsencrypt: "Let's Encrypt (renouvelé automatiquement par Caddy)",
  inconnu: "configuration inattendue",
};
const RESULTAT: Record<string, { texte: string; ton: string }> = {
  aucune: { texte: "Aucune demande traitée", ton: "text-ink-2" },
  en_cours: { texte: "Installation en cours…", ton: "text-accent" },
  installe: { texte: "Certificat installé et contrôlé", ton: "text-ok" },
  refuse: { texte: "Demande refusée par le serveur", ton: "text-danger" },
  retour_arriere: { texte: "Échec : ancien certificat remis en service (retour arrière)", ton: "text-danger" },
  echec_critique: { texte: "ÉCHEC CRITIQUE : intervention sur le serveur nécessaire", ton: "text-danger" },
};
const date = (s: string) => new Date(s).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" });
const jours = (s: string) => Math.floor((Date.parse(s) - Date.now()) / 86_400_000);

/** Rôle d'un fichier PEM d'après son contenu (jamais d'après son nom). */
function classer(texte: string): Slot | "pfx" | null {
  if (texte.includes("PRIVATE KEY-----")) return "cle";
  if (texte.includes("-----BEGIN CERTIFICATE-----")) return "certificat";
  // PKCS#12 / PFX (binaire) : prévu dans une version ultérieure.
  if (texte.charCodeAt(0) === 0x30 || texte.includes("�")) return "pfx";
  return null;
}

function Ligne({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 border-b hairline py-2 last:border-0 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-4">
      <dt className="text-ink-2">{k}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function Resume({ r }: { r: CertResume }) {
  const reste = jours(r.fin);
  return (
    <dl className="text-sm">
      <Ligne k="Sujet">{r.sujet}</Ligne>
      <Ligne k="Noms couverts (SAN)">{r.san.length ? r.san.join(", ") : "aucun"}</Ligne>
      <Ligne k="Émetteur">{r.emetteur}</Ligne>
      <Ligne k="Valable">du {date(r.debut)} au {date(r.fin)}{" "}
        <span className={reste < 30 ? "text-danger" : "text-ink-2"}>({reste < 0 ? "expiré" : `${reste} jours restants`})</span>
      </Ligne>
      <Ligne k="Empreinte SHA-256"><code className="break-all font-mono text-xs">{r.empreinte}</code></Ligne>
    </dl>
  );
}

function Messages({ items, ton, icone }: { items: string[]; ton: string; icone: ReactNode }) {
  if (!items.length) return null;
  return (
    <ul className={`space-y-1 text-sm ${ton}`}>
      {items.map((m) => <li key={m} className="flex items-start gap-2">{icone}<span>{m}</span></li>)}
    </ul>
  );
}

export function Certificate() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["certificat"],
    queryFn: api.certificate,
    // Suivi en direct tant qu'une demande attend ou est traitée par le composant root.
    refetchInterval: (query) => {
      const d = query.state.data as CertificatEtat | undefined;
      return d && (d.attente || (d.etat?.etat === "en_cours" && !d.interrompu)) ? 2000 : false;
    },
  });
  const s = q.data;
  // Un traitement interrompu (plus de 10 minutes sans nouvelle) ne bloque plus le dépôt : le serveur le tient pour périmé.
  const occupe = !!s && (s.attente || (s.etat?.etat === "en_cours" && !s.interrompu));
  const bloque = s?.attente && s.attenteDepuis && q.dataUpdatedAt - Date.parse(s.attenteDepuis) > 120_000 && s.etat?.etat !== "en_cours";
  const res = s?.etat ? RESULTAT[s.etat.etat] : null;
  const actuel = s?.etat?.actuel;

  return (
    <>
      <PageHeader title="Certificat" intro="Certificat HTTPS de l'installation. Le serveur vérifie tout avant de l'installer, et remet l'ancien en service si Caddy ne repart pas." />
      <div className="grid max-w-6xl items-start gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="space-y-5">
          <section className="card space-y-3" aria-labelledby="h-actuel">
            <h2 id="h-actuel" className="flex items-center gap-2"><ShieldCheck aria-hidden className="size-5" strokeWidth={1.5} />Certificat actuel</h2>
            <ErrorText error={q.error} />
            {s && !s.composant && (
              <div role="status" className="space-y-1 rounded-lg bg-surface-2 p-4 text-sm">
                <p className="font-medium">Composant d'installation absent</p>
                <p className="text-ink-2">Le dépôt depuis l'interface demande le composant root <code>vaeom-certs</code>, installé par <code>sudo bash install.sh</code> (à relancer après la mise à jour qui l'apporte). En développement, il n'existe pas.</p>
              </div>
            )}
            {s?.composant && !actuel && <p className="text-sm text-ink-2">État du certificat en place pas encore relevé par le serveur.</p>}
            {actuel && (
              <>
                <p className="text-sm">Mode : <strong>{MODE[actuel.mode] ?? actuel.mode}</strong> · adresse <strong>{actuel.domaine}</strong></p>
                {actuel.certificat ? <Resume r={actuel.certificat} /> : <p className="text-sm text-ink-2">Certificat présenté illisible ou absent.</p>}
                <p className="meta">Relevé le {date(actuel.releve)}</p>
              </>
            )}
          </section>
          {s?.composant && (
            <Depot etat={s} occupe={!!occupe} onDepose={(e) => qc.setQueryData(["certificat"], e)} />
          )}
        </div>
        <section className="card space-y-3" aria-labelledby="h-demande" aria-live="polite">
          <h2 id="h-demande">Dernière demande</h2>
          {!s?.etat || !res ? (
            <p className="text-sm text-ink-3">Aucune</p>
          ) : (
            <>
              <p role="status" className={`flex items-center gap-2 text-sm font-medium ${res.ton}`}>
                {occupe ? <LoaderCircle aria-hidden className="size-4 animate-spin [animation-duration:2s]" strokeWidth={1.5} /> : s.etat.etat === "installe" ? <CircleCheck aria-hidden className="size-4" strokeWidth={1.5} /> : null}
                {s.interrompu ? "Traitement interrompu : relancez le dépôt" : s.attente && s.etat.etat !== "en_cours" ? "Demande déposée, en attente de prise en charge…" : res.texte}
              </p>
              {bloque && <p className="text-sm text-danger">La demande n'est pas prise en charge : vérifier le composant sur le serveur (<code>vaeom journaux certs</code>).</p>}
              {s.etat.raison && <p className="text-sm">{s.etat.raison}</p>}
              <Messages items={s.etat.avertissements} ton="text-ink-2" icone={<TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" strokeWidth={1.5} />} />
              {s.etat.certificat && <Resume r={s.etat.certificat} />}
              <p className="meta">Mis à jour le {date(s.etat.maj)}</p>
            </>
          )}
        </section>
      </div>
    </>
  );
}

function Depot({ etat, occupe, onDepose }: { etat: CertificatEtat; occupe: boolean; onDepose: (e: CertificatEtat) => void }) {
  const [fichiers, setFichiers] = useState<Partial<Record<Slot, Fichier>>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [survol, setSurvol] = useState(false);
  const [confEmetteur, setConfEmetteur] = useState(false);
  const [confBascule, setConfBascule] = useState(false);
  // Instant de la confirmation d'un changement risqué, et horloge du compte à rebours.
  const [confirmeA, setConfirmeA] = useState(0);
  const [maintenant, setMaintenant] = useState(0);
  const choix = useRef<HTMLInputElement>(null);
  const choixSlot = useRef<Partial<Record<Slot, HTMLInputElement | null>>>({});

  const corpsDe = (fx: Partial<Record<Slot, Fichier>>) => ({ certificat: fx.certificat?.texte ?? "", chaine: fx.chaine?.texte, cle: fx.cle?.texte ?? "" });
  const corps = () => corpsDe(fichiers);
  const analyse = useMutation({ mutationFn: (b: ReturnType<typeof corpsDe>) => api.analyseCertificate(b) });
  const depot = useMutation({
    mutationFn: () => api.depositCertificate({ ...corps(), confirmeEmetteur: confEmetteur, confirmeBascule: confBascule }),
    onSuccess: (e) => {
      // La clé ne reste pas dans la page une fois transmise.
      changer({});
      onDepose(e);
    },
  });

  const pret = !!fichiers.certificat && !!fichiers.cle;
  /** Nouveaux fichiers : confirmations remises à zéro, aperçu recalculé par le serveur dès que certificat et clé sont là. */
  const changer = (fx: Partial<Record<Slot, Fichier>>) => {
    setFichiers(fx);
    setConfEmetteur(false);
    setConfBascule(false);
    setConfirmeA(0);
    if (fx.certificat && fx.cle) analyse.mutate(corpsDe(fx));
    else analyse.reset();
  };

  const a: CertificatAnalyse | undefined = analyse.data;
  const risque = !!a && (a.changementEmetteur || a.bascule);
  const confirme = !!a && (!a.changementEmetteur || confEmetteur) && (!a.bascule || confBascule);
  // Erreurs de confirmation : remplacées par les cases à cocher ci-dessous.
  const erreurs = a?.erreurs.filter((m) => !(a.changementEmetteur && m.startsWith("émetteur différent")) && !(a.bascule && m.startsWith("passage du mode"))) ?? [];
  const valide = !!a && erreurs.length === 0;

  // Compte à rebours après confirmation d'un changement risqué (autre émetteur, changement de mode).
  const enAttente = risque && confirme && confirmeA > 0;
  useEffect(() => {
    if (!enAttente) return;
    const t = setInterval(() => setMaintenant(Date.now()), 250);
    return () => clearInterval(t);
  }, [enAttente]);
  const compte = enAttente ? Math.max(0, ATTENTE_CONFIRMATION - Math.floor((Math.max(maintenant, confirmeA) - confirmeA) / 1000)) : 0;
  const cocher = (set: (v: boolean) => void) => (v: boolean) => {
    set(v);
    const t = Date.now();
    setConfirmeA(v ? t : 0);
    setMaintenant(t);
  };

  const ajouter = async (liste: FileList | File[], force?: Slot) => {
    setMessage(null);
    const suivants = { ...fichiers };
    for (const f of Array.from(liste)) {
      if (f.size > MAX_FICHIER) {
        setMessage(`${f.name} : fichier trop volumineux (64 Kio au plus)`);
        continue;
      }
      const texte = await f.text();
      const genre = classer(texte);
      if (genre === "pfx") {
        setMessage(`${f.name} : format PFX / PKCS#12 pas encore pris en charge. Le convertir en PEM sur un poste : openssl pkcs12 -in fichier.pfx -nokeys -out certificat.pem puis -nocerts -nodes -out cle.pem`);
        continue;
      }
      if (!genre) {
        setMessage(`${f.name} : ni certificat ni clé PEM reconnu`);
        continue;
      }
      const slot = force ?? (genre === "certificat" && suivants.certificat ? "chaine" : genre);
      suivants[slot] = { nom: f.name, texte };
    }
    changer(suivants);
  };

  const deposer = (e: DragEvent) => {
    e.preventDefault();
    setSurvol(false);
    if (!occupe && e.dataTransfer.files.length) void ajouter(e.dataTransfer.files);
  };

  return (
    <section className="card space-y-4" aria-labelledby="h-depot">
      <div>
        <h2 id="h-depot" className="flex items-center gap-2"><FileKey aria-hidden className="size-5" strokeWidth={1.5} />Installer un nouveau certificat</h2>
        <p className="text-sm text-ink-2">Fichiers PEM : certificat, clé privée non chiffrée et chaîne intermédiaire (ou une chaîne complète). Le certificat doit couvrir <strong>{etat.domaine}</strong>.</p>
      </div>
      {occupe && <p role="status" className="text-sm text-ink-2">Une demande est en cours : attendre son résultat avant d'en déposer une autre.</p>}
      <div
        role="group"
        aria-label="Zone de dépôt des fichiers du certificat"
        aria-describedby="depot-aide"
        onDragOver={(e) => { e.preventDefault(); if (!occupe) setSurvol(true); }}
        onDragLeave={() => setSurvol(false)}
        onDrop={deposer}
        className={`flex flex-col items-center gap-3 rounded-lg border-2 border-dashed p-6 text-center ${survol ? "border-accent bg-accent-soft/40" : "border-control/50"} ${occupe ? "opacity-60" : ""}`}
      >
        <Upload aria-hidden className="size-6 text-ink-2" strokeWidth={1.5} />
        <p id="depot-aide" className="text-sm text-ink-2">Glissez ici les fichiers (le rôle de chacun est reconnu à son contenu), ou</p>
        <button type="button" className="btn-secondary" disabled={occupe} onClick={() => choix.current?.click()}>Choisir des fichiers…</button>
        <input ref={choix} type="file" multiple accept=".pem,.crt,.cer,.key,.txt,.pfx,.p12" className="sr-only" tabIndex={-1} aria-hidden
          onChange={(e) => { if (e.target.files) void ajouter(e.target.files); e.target.value = ""; }} />
      </div>
      {message && <p role="alert" className="text-sm text-danger">{message}</p>}
      <ul className="divide-y divide-[var(--line)] text-sm">
        {SLOTS.map((sl) => {
          const f = fichiers[sl.id];
          return (
            <li key={sl.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <span className="w-44 font-medium">{sl.label} <span className="meta block font-normal">{sl.aide}</span></span>
              <span className={`min-w-0 flex-1 truncate ${f ? "" : "text-ink-3"}`}>{f?.nom ?? "aucun fichier"}</span>
              <button type="button" className="btn-ghost" disabled={occupe} onClick={() => choixSlot.current[sl.id]?.click()} aria-label={`Choisir le fichier : ${sl.label}`}>Choisir…</button>
              <input ref={(el) => { choixSlot.current[sl.id] = el; }} type="file" accept=".pem,.crt,.cer,.key,.txt" className="sr-only" tabIndex={-1} aria-hidden
                onChange={(e) => { if (e.target.files) void ajouter(e.target.files, sl.id); e.target.value = ""; }} />
              {f && <button type="button" className="btn-icon hover:text-danger" aria-label={`Retirer : ${sl.label}`} title="Retirer" onClick={() => changer({ ...fichiers, [sl.id]: undefined })}><X aria-hidden /></button>}
            </li>
          );
        })}
      </ul>

      {pret && analyse.isPending && <p role="status" className="flex items-center gap-2 text-sm text-ink-2"><LoaderCircle aria-hidden className="size-4 animate-spin" strokeWidth={1.5} />Vérification…</p>}
      <ErrorText error={analyse.error ?? depot.error} />
      {a && (
        <div className="space-y-3 rounded-lg bg-surface-2 p-4" aria-live="polite">
          <h3 className="label">Aperçu (vérifié de nouveau par le serveur avant installation)</h3>
          {a.resume && <Resume r={a.resume} />}
          {a.chaine.length > 1 && <p className="text-sm text-ink-2">Chaîne : {a.chaine.map((c) => c.sujet).join(" → ")}</p>}
          <Messages items={erreurs} ton="text-danger" icone={<X aria-hidden className="mt-0.5 size-4 shrink-0" strokeWidth={1.5} />} />
          <Messages items={a.avertissements} ton="text-ink-2" icone={<TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" strokeWidth={1.5} />} />
          {valide && a.changementEmetteur && (
            <label className="flex items-start gap-2 rounded-md bg-danger-soft p-3 text-sm">
              <input type="checkbox" className="mt-0.5 size-4 accent-accent" checked={confEmetteur} onChange={(e) => cocher(setConfEmetteur)(e.target.checked)} />
              <span><strong>Émetteur différent</strong> du certificat actuel ({etat.etat?.actuel?.certificat?.emetteur ?? "inconnu"}). Je confirme que ce changement d'autorité est voulu et que les postes reconnaissent la nouvelle.</span>
            </label>
          )}
          {valide && a.bascule && (
            <label className="flex items-start gap-2 rounded-md bg-danger-soft p-3 text-sm">
              <input type="checkbox" className="mt-0.5 size-4 accent-accent" checked={confBascule} onChange={(e) => cocher(setConfBascule)(e.target.checked)} />
              <span><strong>Changement de mode</strong> : l'installation utilise aujourd'hui « {MODE[etat.etat?.actuel?.mode ?? "inconnu"]} ». Je confirme le passage au certificat fourni ; il ne sera plus renouvelé automatiquement et devra être remplacé avant sa date de fin.</span>
            </label>
          )}
          {valide && (
            <div className="flex flex-wrap items-center gap-3 border-t hairline pt-3">
              <button type="button" className="btn-primary" disabled={!confirme || compte > 0 || depot.isPending || occupe} onClick={() => depot.mutate()}>
                <ShieldCheck aria-hidden />{compte > 0 ? `Installer (${compte})` : "Installer ce certificat"}
              </button>
              <span className="text-sm text-ink-2">Caddy est rechargé : les connexions temps réel se rétablissent seules en quelques secondes.</span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
