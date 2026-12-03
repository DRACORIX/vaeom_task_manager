import type { CertificatAnalyse, CertificatEtat } from "@vaeom/shared";
import { useMutation } from "@tanstack/react-query";
import { FileKey, LoaderCircle, ShieldCheck, TriangleAlert, Upload, X } from "lucide-react";
import { type DragEvent, useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { ErrorText } from "../../components/Form";
import { type Kind, Messages, Resume, TypeBadge } from "./commun";

/** « Importer un certificat existant » : certificat, clé et chaîne en PEM (ADR-008, inchangé sur le fond). */
type Slot = "certificat" | "cle" | "chaine";
type Fichier = { nom: string; texte: string };
const SLOTS: { id: Slot; label: string; aide: string; k: Kind }[] = [
  { id: "certificat", label: "Certificat (.crt, .cer, .pem)", aide: "le certificat du serveur, ou la chaîne complète", k: "cert" },
  { id: "cle", label: "Clé privée (.key, .pem)", aide: "non chiffrée ; elle reste sur le serveur", k: "cle" },
  { id: "chaine", label: "Chaîne (.crt, .pem, .p7b)", aide: "facultative si elle est déjà dans le certificat", k: "chaine" },
];
const MAX_FICHIER = 70 * 1024;
const ATTENTE_CONFIRMATION = 5;
export const MODE: Record<string, string> = {
  fichiers: "certificat fourni (fichiers)",
  internal: "certificat local (autorité de Caddy)",
  letsencrypt: "Let's Encrypt (renouvelé automatiquement par Caddy)",
  inconnu: "configuration inattendue",
};

/** Rôle d'un fichier PEM d'après son contenu (jamais d'après son nom). */
function classer(texte: string): Slot | "pfx" | "csr" | null {
  if (texte.includes("PRIVATE KEY-----")) return "cle";
  if (/BEGIN (NEW )?CERTIFICATE REQUEST/.test(texte)) return "csr";
  if (texte.includes("-----BEGIN CERTIFICATE-----")) return "certificat";
  if (texte.charCodeAt(0) === 0x30 || texte.includes(String.fromCharCode(0xfffd))) return "pfx";
  return null;
}

export function ImportPem({ etat, occupe, onDepose }: { etat: CertificatEtat; occupe: boolean; onDepose: (e: CertificatEtat) => void }) {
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
        setMessage(`${f.name} : fichier trop gros (64 Kio au plus).`);
        continue;
      }
      const texte = await f.text();
      const genre = classer(texte);
      if (genre === "pfx") {
        setMessage(`${f.name} : fichier PFX ou binaire, refusé ici. Convertissez-le en PEM sur un poste (openssl pkcs12 -in fichier.pfx -nokeys -out certificat.pem, puis -nocerts -nodes -out cle.pem). Pour l'AD, utilisez plutôt « Demander à l'AD de l'entreprise ».`);
        continue;
      }
      if (genre === "csr") {
        setMessage(`${f.name} : ceci est une demande (.csr), pas un certificat.`);
        continue;
      }
      if (!genre) {
        setMessage(`${f.name} : ni certificat ni clé reconnu (format PEM attendu).`);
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
        <h2 id="h-depot" className="flex items-center gap-2"><FileKey aria-hidden className="size-5" strokeWidth={1.5} />Importer un certificat existant</h2>
        <p className="text-sm text-ink-2">Vous avez déjà le certificat et sa clé, en fichiers PEM. Le certificat doit couvrir <strong>{etat.domaine}</strong>.</p>
      </div>
      {occupe && <p role="status" className="text-sm text-ink-2">Une demande est en cours. Attendez son résultat.</p>}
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
        <p id="depot-aide" className="text-sm text-ink-2">Glissez ici les fichiers. Le rôle de chacun est reconnu à son contenu.</p>
        <button type="button" className="btn-secondary" disabled={occupe} onClick={() => choix.current?.click()}><Upload aria-hidden />Choisir des fichiers…</button>
        <input ref={choix} type="file" multiple accept=".pem,.crt,.cer,.key,.txt,.pfx,.p12" className="sr-only" tabIndex={-1} aria-hidden
          onChange={(e) => { if (e.target.files) void ajouter(e.target.files); e.target.value = ""; }} />
      </div>
      {message && <p role="alert" className="text-sm text-danger">{message}</p>}
      <ul className="divide-y divide-[var(--line)] text-sm">
        {SLOTS.map((sl) => {
          const f = fichiers[sl.id];
          return (
            <li key={sl.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <span className="w-56 font-medium">{sl.label} <span className="meta block font-normal">{sl.aide}</span></span>
              <span className={`min-w-0 flex-1 truncate ${f ? "" : "text-ink-3"}`}>
                {/* Ici la clé est déposée sur CE serveur (rien d'autre) : pas le badge « ne jamais envoyer » du parcours AD. */}
                {f ? <>{sl.k !== "cle" && <TypeBadge k={sl.k} />} {f.nom}</> : "aucun fichier"}
              </span>
              <button type="button" className="btn-ghost" disabled={occupe} onClick={() => choixSlot.current[sl.id]?.click()} aria-label={`Choisir le fichier : ${sl.label}`}><Upload aria-hidden />Choisir…</button>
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
          <h3 className="label">Aperçu (le serveur vérifie tout de nouveau avant d'installer)</h3>
          {a.resume && <Resume r={a.resume} />}
          {a.chaine.length > 1 && <p className="text-sm text-ink-2">Chaîne : {a.chaine.map((c) => c.sujet).join(" → ")}</p>}
          <Messages items={erreurs} ton="text-danger" icone={<X aria-hidden className="mt-0.5 size-4 shrink-0" strokeWidth={1.5} />} />
          <Messages items={a.avertissements} ton="text-ink-2" icone={<TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" strokeWidth={1.5} />} />
          {valide && a.changementEmetteur && (
            <label className="flex items-start gap-2 rounded-md bg-danger-soft p-3 text-sm">
              <input type="checkbox" className="mt-0.5 size-4 accent-accent" checked={confEmetteur} onChange={(e) => cocher(setConfEmetteur)(e.target.checked)} />
              <span><strong>Autre émetteur</strong> que le certificat actuel ({etat.etat?.actuel?.certificat?.emetteur ?? "inconnu"}). Je confirme ce changement. Les postes doivent reconnaître la nouvelle autorité. Le serveur demandera ensuite une confirmation sur place (sudo vaeom certificat-confirmer).</span>
            </label>
          )}
          {valide && a.bascule && (
            <label className="flex items-start gap-2 rounded-md bg-danger-soft p-3 text-sm">
              <input type="checkbox" className="mt-0.5 size-4 accent-accent" checked={confBascule} onChange={(e) => cocher(setConfBascule)(e.target.checked)} />
              <span><strong>Changement de mode</strong> : aujourd'hui, « {MODE[etat.etat?.actuel?.mode ?? "inconnu"]} ». Je confirme. Ce certificat ne sera plus renouvelé seul : il faudra le remplacer avant sa date de fin. Le serveur demandera ensuite une confirmation sur place (sudo vaeom certificat-confirmer).</span>
            </label>
          )}
          {valide && (
            <div className="flex flex-wrap items-center gap-3 border-t hairline pt-3">
              <button type="button" className="btn-primary" disabled={!confirme || compte > 0 || depot.isPending || occupe} onClick={() => depot.mutate()}>
                <ShieldCheck aria-hidden />{compte > 0 ? `Installer (${compte})` : "Installer ce certificat"}
              </button>
              <button type="button" className="btn-ghost" disabled={depot.isPending} onClick={() => changer({})}><X aria-hidden />Annuler</button>
              <span className="text-sm text-ink-2">Caddy redémarre sa configuration : la page se reconnecte seule en quelques secondes.</span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
