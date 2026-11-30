import type { CertificatEtat, CertResume } from "@vaeom/shared";
import { useMutation } from "@tanstack/react-query";
import { Download, Landmark, LoaderCircle, Upload, X } from "lucide-react";
import { useRef, useState } from "react";
import { api } from "../../api";
import { ConfirmCountdown } from "../../components/ConfirmCountdown";
import { ErrorText } from "../../components/Form";
import { downloadBlob, fileNameOf } from "../../lib/download";
import { Dialogue } from "./Dialogue";
import { Ligne, TypeBadge, date, enBase64, triLocal } from "./commun";

/**
 * Confirmation PROPRE à l'ajout d'une autorité de l'entreprise (ADR-010 § 6, décision du 2026-11-30) : empreinte
 * SHA-256 affichée en entier, à comparer avec celle que donne l'administrateur de l'AD (téléphone, en personne) ;
 * case à cocher obligatoire ; l'ajout est journalisé et revérifié par le serveur (CA:TRUE, keyCertSign, 5 au plus).
 */
export function ConfirmerAutorite({ autorite, fichier, onFini, onAnnuler }: { autorite: CertResume; fichier: string; onFini: (e: CertificatEtat) => void; onAnnuler: () => void }) {
  const [compare, setCompare] = useState(false);
  const ajout = useMutation({ mutationFn: () => api.addAuthority({ fichier, empreinte: autorite.empreinte }), onSuccess: onFini });
  return (
    <Dialogue titre="Enregistrer l'autorité de l'entreprise" onClose={onAnnuler}
      actions={<>
        <button type="button" className="btn-ghost" onClick={onAnnuler}><X aria-hidden />Annuler</button>
        <button type="button" className="btn-primary" disabled={!compare || ajout.isPending} onClick={() => ajout.mutate()}>
          {ajout.isPending ? <LoaderCircle aria-hidden className="animate-spin [animation-duration:2s]" /> : <Landmark aria-hidden />}Enregistrer cette autorité
        </button>
      </>}>
      <p className="flex flex-wrap items-center gap-2"><TypeBadge k="autorite" /><strong>{autorite.sujet}</strong></p>
      <p className="text-ink-2">Elle servira à compléter la chaîne quand l'AD ne rend que le certificat (.cer). Le serveur ne lui fait pas confiance pour ses propres connexions.</p>
      <dl>
        <Ligne k="Valable">du {date(autorite.debut)} au {date(autorite.fin)}</Ligne>
        <Ligne k="Empreinte SHA-256"><code className="break-all font-mono text-xs">{autorite.empreinte}</code></Ligne>
      </dl>
      <label className="flex items-start gap-2 rounded-md bg-accent-soft/60 p-3">
        <input type="checkbox" className="mt-0.5 size-4 accent-accent" checked={compare} onChange={(e) => setCompare(e.target.checked)} />
        <span>J'ai comparé cette empreinte avec celle donnée par l'administrateur de l'AD (par téléphone ou en personne). Elles sont identiques.</span>
      </label>
      <p className="meta">L'ajout est inscrit au journal (empreinte, sujet, auteur) et revérifié par le serveur.</p>
      <ErrorText error={ajout.error} />
    </Dialogue>
  );
}

/** Autorités de l'entreprise enregistrées : empreinte toujours visible, téléchargement pour les postes, retrait confirmé. */
export function Autorites({ etat, occupe, onEtat }: { etat: CertificatEtat; occupe: boolean; onEtat: (e: CertificatEtat) => void }) {
  const [retrait, setRetrait] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [proposee, setProposee] = useState<{ autorite: CertResume; fichier: string } | null>(null);
  const choix = useRef<HTMLInputElement>(null);
  const retirer = useMutation({ mutationFn: (e: string) => api.removeAuthority(e), onSuccess: (e) => { setRetrait(null); onEtat(e); } });
  const telecharger = useMutation({
    mutationFn: async (e: string) => {
      const { blob, disposition } = await api.downloadAuthority(e);
      downloadBlob(blob, fileNameOf(disposition, "autorite-entreprise.crt"));
    },
  });
  const lire = async (f: File) => {
    setMessage(null);
    if (f.size > 64 * 1024) return setMessage(`${f.name} : fichier trop gros (64 Kio au plus).`);
    const { octets, b64 } = await enBase64(f);
    const t = triLocal(octets);
    if (t) return setMessage(`${f.name} : ${t === "pfx" ? "fichier PFX" : "clé privée"}. Il n'a pas été envoyé. Une autorité se dépose sans clé.`);
    try {
      const a = await api.analyseAdFile(b64);
      const candidates = a.autoritesDuFichier.filter((x) => !x.enregistree && x.erreurs.length === 0);
      if (!candidates.length) {
        const deja = a.autoritesDuFichier.some((x) => x.enregistree);
        if (deja) return setMessage("Cette autorité est déjà enregistrée.");
        const erreurs = a.autoritesDuFichier[0]?.erreurs.join(" ; ");
        if (erreurs) return setMessage(erreurs);
        // Erreur fréquente : le certificat du serveur (certnew.cer) déposé ici au lieu de l'étape 3 de l'assistant.
        if (a.genre === "certificat") return setMessage(`${f.name} est le certificat d'un serveur, pas celui de l'autorité. Déposez-le à l'étape 3 « Déposer le fichier reçu » de l'assistant. Le certificat de l'autorité se télécharge sur /certsrv : « Download a CA certificate, certificate chain, or CRL » → « Base 64 » → « Download CA certificate ».`);
        return setMessage("Aucune autorité dans ce fichier (il faut le certificat de l'autorité, ou la chaîne .p7b).");
      }
      setProposee({ autorite: candidates[candidates.length - 1]!, fichier: b64 });
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Fichier illisible");
    }
  };

  return (
    <section className="card space-y-3" aria-labelledby="h-autorites">
      <h2 id="h-autorites" className="flex items-center gap-2"><Landmark aria-hidden className="size-5" strokeWidth={1.5} />Autorité de l'entreprise</h2>
      <p className="text-sm text-ink-2">Enregistrée une fois, elle complète la chaîne quand l'AD ne rend que le certificat (.cer). Elle se télécharge pour les appareils hors domaine.</p>
      {etat.autorites.length === 0 && <p className="text-sm text-ink-3">Aucune autorité enregistrée.</p>}
      <ul className="space-y-2">
        {etat.autorites.map((x) => (
          <li key={x.empreinte} className="space-y-1 rounded-lg border hairline p-3 text-sm">
            <p className="flex flex-wrap items-center gap-2"><TypeBadge k="autorite" /><strong>{x.sujet}</strong></p>
            <p className="text-ink-2">Valable jusqu'au {date(x.fin)} · empreinte SHA-256 (à comparer avec celle de l'administrateur de l'AD) :</p>
            <p className="break-all font-mono text-xs">{x.empreinte}</p>
            <div className="flex flex-wrap gap-2 pt-1">
              <button type="button" className="btn-secondary h-8 px-3 text-sm" disabled={telecharger.isPending} onClick={() => telecharger.mutate(x.empreinte)}><Download aria-hidden />Télécharger pour les postes (.crt)</button>
              {retrait !== x.empreinte && <button type="button" className="btn-ghost h-8 px-3 text-sm hover:text-danger" disabled={occupe} onClick={() => setRetrait(x.empreinte)}><X aria-hidden />Retirer</button>}
            </div>
            {retrait === x.empreinte && (
              <ConfirmCountdown title="Retirer cette autorité ?" confirmLabel="Retirer" confirmIcon={X} danger pending={retirer.isPending}
                onConfirm={() => retirer.mutate(x.empreinte)} onCancel={() => setRetrait(null)}>
                Un certificat seul (.cer) ne pourra plus être complété. Le certificat en service ne change pas.
              </ConfirmCountdown>
            )}
          </li>
        ))}
      </ul>
      <ErrorText error={retirer.error ?? telecharger.error} />
      {etat.adDisponible && (
        <div className="space-y-2 rounded-lg border-2 border-dashed border-control/50 p-3 text-sm">
          <p className="text-ink-2">Ajouter : sur la page <span className="font-mono">/certsrv</span> de l'AD, « Télécharger un certificat d'autorité de certification » (en anglais : « Download a CA certificate, certificate chain, or CRL ») → « Base 64 » → « Download CA certificate ». Ou déposez la chaîne .p7b : l'autorité y est déjà. Le certificat du serveur (certnew.cer) ne se dépose pas ici, mais à l'étape 3 de l'assistant.</p>
          <button type="button" className="btn-secondary" disabled={occupe} onClick={() => choix.current?.click()}><Upload aria-hidden />Déposer le certificat de l'autorité…</button>
          <input ref={choix} type="file" accept=".cer,.crt,.pem,.p7b,.der" className="sr-only" tabIndex={-1} aria-hidden
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void lire(f); e.target.value = ""; }} />
          {message && <p role="alert" className="text-danger">{message}</p>}
        </div>
      )}
      {proposee && <ConfirmerAutorite autorite={proposee.autorite} fichier={proposee.fichier} onAnnuler={() => setProposee(null)} onFini={(e) => { setProposee(null); onEtat(e); }} />}
    </section>
  );
}
