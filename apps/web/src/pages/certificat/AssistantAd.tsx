import type { CertificatAnalyseAd, CertificatEtat, CertResume } from "@vaeom/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  ArrowLeft, ArrowRight, CircleCheck, CircleX, ClipboardCopy, Download, FileText, Globe, Hourglass, KeyRound, Landmark, LoaderCircle, Lock, Mail, Plus,
  RotateCcw, ShieldCheck, Terminal, TriangleAlert, Upload, X,
} from "lucide-react";
import { type DragEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { api } from "../../api";
import { ConfirmCountdown } from "../../components/ConfirmCountdown";
import { ErrorText } from "../../components/Form";
import { downloadBlob, fileNameOf } from "../../lib/download";
import { ConfirmerAutorite } from "./Autorites";
import { Dialogue } from "./Dialogue";
import { MODE } from "./ImportPem";
import { type Kind, Ligne, Messages, TypeBadge, cnDe, date, enBase64, jourDate, kindDe, triLocal } from "./commun";

/**
 * « Demander à l'AD de l'entreprise » (ADR-010) : 1. créer la demande (le serveur crée la clé et la garde), 2. la
 * transmettre, 3. déposer le fichier rendu par l'AD, 4. vérifier et installer (boîte de confirmation, toujours un clic
 * « Installer »). Le serveur et le composant root revérifient tout ; aucune clé ne passe par cette page.
 */
const ETAPES = ["Créer la demande", "Transmettre à l'AD", "Déposer le fichier reçu", "Vérifier et installer"];
type Algo = "rsa3072" | "rsa2048";
const ALGOS: { id: Algo; label: string; aide: string }[] = [
  { id: "rsa3072", label: "RSA 3072 bits", aide: "Recommandé. Accepté par le modèle « Serveur Web »." },
  { id: "rsa2048", label: "RSA 2048 bits", aide: "Seulement si l'AD refuse 3072." },
];

function Etapes({ active }: { active: number }) {
  return (
    <ol className="grid gap-2 sm:grid-cols-4" aria-label="Étapes">
      {ETAPES.map((e, i) => (
        <li key={e} aria-current={i === active ? "step" : undefined}
          className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${i === active ? "border-accent bg-accent-soft text-ink" : i < active ? "border-ok/40 bg-ok-soft/60 text-ink" : "hairline bg-surface text-ink-2"}`}>
          <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full border border-current text-xs tabular-nums">
            {i < active ? <CircleCheck aria-label="faite" className="size-4" strokeWidth={1.5} /> : i + 1}
          </span>
          {e}
        </li>
      ))}
    </ol>
  );
}

function Copier({ texte, label }: { texte: string; label: string }) {
  const [etat, setEtat] = useState<"" | "ok" | "non">("");
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button type="button" className="btn-secondary" onClick={() => { navigator.clipboard.writeText(texte).then(() => setEtat("ok"), () => setEtat("non")); }}>
        <ClipboardCopy aria-hidden />{label}
      </button>
      <span role="status" className="text-sm text-ink-2">{etat === "ok" ? "Copié" : etat === "non" ? "Copie refusée : sélectionnez le texte" : ""}</span>
    </span>
  );
}

export function AssistantAd({ etat, occupe, onEtat }: { etat: CertificatEtat; occupe: boolean; onEtat: (e: CertificatEtat) => void }) {
  const d = etat.demandeAd;
  const [vue, setVue] = useState<1 | 2 | 3>(1);
  const [fichier, setFichier] = useState<{ nom: string; b64: string; a: CertificatAnalyseAd } | null>(null);
  // Une nouvelle demande (ou plus de demande) : on repart de la transmission, sans fichier.
  const cle = d?.empreinteSpki ?? null;
  const [vuePour, setVuePour] = useState(cle);
  if (vuePour !== cle) {
    setVuePour(cle);
    setVue(1);
    setFichier(null);
  }
  const fait = etat.etat?.type === "installer_ad" && etat.etat.etat === "installe" && !d;

  return (
    <section className="card space-y-4" aria-labelledby="h-ad">
      <div>
        <h2 id="h-ad" className="flex items-center gap-2"><Landmark aria-hidden className="size-5" strokeWidth={1.5} />Demander un certificat à l'AD de l'entreprise</h2>
        <p className="text-sm text-ink-2">Le serveur prépare une demande. Vous la faites signer par l'autorité de l'AD. Puis vous déposez ici le fichier reçu.</p>
      </div>
      {fait && <p role="status" className="flex items-center gap-2 rounded-lg bg-ok-soft/60 p-3 text-sm"><CircleCheck aria-hidden className="size-5 text-ok" strokeWidth={1.5} />Le certificat de l'AD est installé. La demande et sa clé en attente sont effacées.</p>}
      <Etapes active={d ? vue : 0} />
      {!d && <Creer etat={etat} occupe={occupe} onEtat={onEtat} />}
      {d && vue === 1 && <Transmettre etat={etat} occupe={occupe} onEtat={onEtat} suite={() => setVue(2)} />}
      {d && vue === 2 && <Deposer etat={etat} fichier={fichier} setFichier={setFichier} onEtat={onEtat} retour={() => setVue(1)} suite={() => setVue(3)} />}
      {d && vue === 3 && fichier && <Installer etat={etat} occupe={occupe} fichier={fichier} onEtat={onEtat} retour={() => setVue(2)} />}
    </section>
  );
}

// ── Étape 1 : créer la demande (noms pré-remplis, modifiables, contrôlés par le serveur) ──
function Creer({ etat, occupe, onEtat }: { etat: CertificatEtat; occupe: boolean; onEtat: (e: CertificatEtat) => void }) {
  const id = useId();
  const [cn, setCn] = useState(etat.nomsProposes.cn);
  const [san, setSan] = useState<string[]>(etat.nomsProposes.san);
  const [ajout, setAjout] = useState("");
  const [algo, setAlgo] = useState<Algo>("rsa3072");
  // Vérification par le serveur, 400 ms après la dernière modification.
  const [aVerifier, setAVerifier] = useState({ cn, san });
  useEffect(() => {
    const t = setTimeout(() => setAVerifier({ cn, san }), 400);
    return () => clearTimeout(t);
  }, [cn, san]);
  const verif = useQuery({ queryKey: ["certificat-noms", aVerifier], queryFn: () => api.checkAdNames(aVerifier), staleTime: 60_000 });
  const creer = useMutation({ mutationFn: () => api.createAdRequest({ cn: cn.trim(), san, algo }), onSuccess: onEtat });
  const v = verif.data;
  const aJour = aVerifier.cn === cn && aVerifier.san === san;
  // Le CN doit figurer dans les noms couverts : modifier le CN remplace l'ancien dans la liste (une IP y reste).
  const estIp = (x: string) => /^[0-9.]+$|:/.test(x);
  // Seul le nom ajouté par cette synchronisation est retiré ensuite : un nom ajouté à la main reste.
  const ajoutAuto = useRef<string | null>(null);
  const changerCn = (v: string) => {
    const nouveau = v.trim().toLowerCase();
    const auto = ajoutAuto.current;
    setCn(v);
    setSan((l) => {
      const base = auto ? l.filter((x) => x !== auto) : l;
      if (nouveau && !estIp(nouveau) && !base.includes(nouveau)) {
        ajoutAuto.current = nouveau;
        return [nouveau, ...base];
      }
      ajoutAuto.current = null;
      return base;
    });
  };
  const ajouter = () => {
    const n = ajout.trim().toLowerCase();
    if (n && !san.includes(n)) setSan([...san, n]);
    setAjout("");
  };
  const ip = /^[0-9.]+$|:/.test(etat.domaine);

  return (
    <div className="space-y-4">
      <p className="text-sm text-ink-2">Vérifiez les noms. Ils sont repris de l'installation. Vous pouvez les corriger si besoin.</p>
      {ip && <p role="alert" className="rounded-lg bg-danger-soft p-3 text-sm">L'adresse officielle est une adresse IP. L'AD exige un nom : relancez <code>sudo bash install.sh</code> avec un nom (par exemple taches.exemple.local).</p>}
      <div className="space-y-3 rounded-lg border hairline p-3">
        <label className="block text-sm">
          <span className="label">Nom principal (CN)</span>
          <input className="input font-mono" value={cn} maxLength={64} onChange={(e) => changerCn(e.target.value)} aria-describedby={`${id}-cn`} />
          <span id={`${id}-cn`} className="meta">Un nom, pas une adresse IP. 64 caractères au plus. Il doit aussi être dans la liste ci-dessous.</span>
        </label>
        <div>
          <p className="label">Noms couverts (SAN)</p>
          <ul className="flex flex-wrap gap-2" aria-label="Noms couverts">
            {san.map((n) => (
              <li key={n} className="inline-flex items-center gap-1 rounded-full border border-control bg-surface py-0.5 pr-0.5 pl-2.5 font-mono text-sm">
                {n}
                <button type="button" className="btn-icon h-6 w-6 rounded-full" aria-label={`Retirer ${n}`} title="Retirer" onClick={() => setSan(san.filter((x) => x !== n))}><X aria-hidden /></button>
              </li>
            ))}
          </ul>
          <div className="mt-2 flex flex-wrap gap-2">
            <input className="input max-w-sm font-mono" value={ajout} maxLength={253} placeholder="autre-nom.exemple.local ou 192.0.2.20" aria-label="Nom à ajouter"
              onChange={(e) => setAjout(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); ajouter(); } }} />
            <button type="button" className="btn-secondary" disabled={!ajout.trim() || san.length >= 20} onClick={ajouter}><Plus aria-hidden />Ajouter</button>
            <button type="button" className="btn-ghost" onClick={() => { setCn(etat.nomsProposes.cn); setSan(etat.nomsProposes.san); }}><RotateCcw aria-hidden />Revenir aux noms de l'installation</button>
          </div>
          <p className="meta mt-1">Noms (lettres, chiffres, tirets, points) ou adresses IP. Pas de nom générique (*). 20 au plus.</p>
        </div>
        <div aria-live="polite" className="space-y-1 text-sm">
          {verif.isFetching && <p className="flex items-center gap-2 text-ink-2"><LoaderCircle aria-hidden className="size-4 animate-spin" strokeWidth={1.5} />Vérification…</p>}
          {v?.erreur && <p className="flex items-start gap-2 text-danger"><CircleX aria-hidden className="mt-0.5 size-4 shrink-0" strokeWidth={1.5} />{v.erreur}</p>}
          <Messages items={v?.avertissements ?? []} ton="text-ink-2" icone={<TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" strokeWidth={1.5} />} />
          {v && !v.erreur && aJour && !verif.isFetching && <p className="flex items-center gap-2 text-ok"><CircleCheck aria-hidden className="size-4" strokeWidth={1.5} />Noms valides.</p>}
        </div>
      </div>
      <fieldset className="space-y-2">
        <legend className="label">Type de clé</legend>
        {ALGOS.map((a) => (
          <label key={a.id} className="flex items-start gap-2 text-sm">
            <input type="radio" name={`${id}-algo`} className="mt-1 size-4 accent-accent" checked={algo === a.id} onChange={() => setAlgo(a.id)} />
            <span><span className="font-medium">{a.label}</span><span className="block text-ink-2">{a.aide}</span></span>
          </label>
        ))}
      </fieldset>
      <p className="flex items-start gap-2 rounded-lg bg-surface-2 p-3 text-sm">
        <Lock aria-hidden className="mt-0.5 size-4 shrink-0" strokeWidth={1.5} />
        <span>La <strong>clé privée</strong> est créée par le serveur et y reste. Personne ne peut la lire, pas même cette page. Vous n'aurez jamais à la manipuler.</span>
      </p>
      <ErrorText error={creer.error} />
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-primary" disabled={occupe || creer.isPending || !aJour || !v || !!v.erreur || ip} onClick={() => creer.mutate()}>
          {creer.isPending || occupe ? <LoaderCircle aria-hidden className="animate-spin [animation-duration:2s]" /> : <FileText aria-hidden />}Créer la demande
        </button>
        {occupe && <span role="status" className="text-sm text-ink-2">Le serveur crée la clé et la demande…</span>}
      </div>
    </div>
  );
}

// ── Étape 2 : transmettre la demande ──
type Voie = "web" | "certreq" | "admin";
function Transmettre({ etat, occupe, onEtat, suite }: { etat: CertificatEtat; occupe: boolean; onEtat: (e: CertificatEtat) => void; suite: () => void }) {
  const d = etat.demandeAd!;
  const [voie, setVoie] = useState<Voie>("web");
  const [annuler, setAnnuler] = useState(false);
  const nomCsr = `demande-${d.cn}.csr`;
  const certreq = `certreq -submit -attrib "CertificateTemplate:WebServer" ${nomCsr} certificat.cer`;
  const message = `Bonjour,

Pouvez-vous signer la demande de certificat jointe (${nomCsr}) pour le serveur ${d.cn} ?
- Modèle de certificat : Serveur Web (WebServer)
- Noms couverts : ${d.san.map((n) => n.replace(/^(DNS|IP):/, "")).join(", ")}
- Fichier à me renvoyer : la chaîne de certificats (.p7b), codée en Base 64

La clé privée reste sur le serveur : je ne vous l'envoie pas, et vous n'en avez pas besoin.
Merci.`;
  const telecharger = useMutation({
    mutationFn: async () => {
      const { blob, disposition } = await api.downloadAdRequest();
      downloadBlob(blob, fileNameOf(disposition, nomCsr));
    },
  });
  const annulation = useMutation({ mutationFn: api.cancelAdRequest, onSuccess: (e) => { setAnnuler(false); onEtat(e); } });

  return (
    <div className="space-y-4">
      <p className="meta flex items-center gap-1"><Hourglass aria-hidden className="size-3.5" strokeWidth={1.5} />Demande créée le {date(d.creee)}. Elle expire le {jourDate(d.expire)} si elle n'est pas utilisée.</p>
      <div className="grid gap-3 md:grid-cols-3">
        <div className="rounded-lg border border-accent/40 p-3">
          <p className="text-sm font-medium">Vous envoyez</p>
          <p className="mt-1"><TypeBadge k="csr" /></p>
          <p className="mt-1 text-sm text-ink-2">Le fichier <span className="font-mono">.csr</span>. Il commence par <code className="text-xs">-----BEGIN CERTIFICATE REQUEST-----</code>.</p>
        </div>
        <div className="rounded-lg border border-ok/40 p-3">
          <p className="text-sm font-medium">Vous rapportez</p>
          <p className="mt-1 flex flex-wrap gap-1"><TypeBadge k="chaine" /><TypeBadge k="cert" /></p>
          <p className="mt-1 text-sm text-ink-2">De préférence la chaîne <span className="font-mono">.p7b</span> en Base 64. Sinon le certificat <span className="font-mono">.cer</span>.</p>
        </div>
        <div className="rounded-lg border border-danger/50 p-3">
          <p className="text-sm font-medium">Vous n'envoyez jamais</p>
          <p className="mt-1"><TypeBadge k="cle" /></p>
          <p className="mt-1 text-sm text-ink-2">Elle reste sur le serveur. Personne n'en a besoin pour signer.</p>
        </div>
      </div>
      <dl className="rounded-lg border hairline px-3 text-sm">
        <Ligne k="Nom principal (CN)"><span className="font-mono">{d.cn}</span></Ligne>
        <Ligne k="Noms couverts (SAN)"><span className="font-mono">{d.san.join(", ")}</span></Ligne>
        <Ligne k="Type de clé">{d.algo === "rsa2048" ? "RSA 2048 bits" : d.algo === "p256" ? "ECDSA P-256" : "RSA 3072 bits"}</Ligne>
      </dl>
      <div className="space-y-2 rounded-lg border hairline p-3">
        <p className="flex flex-wrap items-center gap-2 text-sm"><TypeBadge k="csr" /><span className="font-mono">{nomCsr}</span></p>
        {d.pem && <pre className="max-h-40 overflow-auto rounded-md bg-field p-2 font-mono text-xs">{d.pem}</pre>}
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="btn-primary" disabled={telecharger.isPending} onClick={() => telecharger.mutate()}><Download aria-hidden />Télécharger la demande (.csr)</button>
          {d.pem && <Copier texte={d.pem} label="Copier le texte de la demande" />}
        </div>
        <ErrorText error={telecharger.error} />
      </div>
      <div className="space-y-3">
        <div role="group" aria-label="Comment transmettre la demande" className="inline-flex flex-wrap rounded-lg border border-control bg-surface p-0.5">
          {([["web", "Page web de l'AD", Globe], ["certreq", "Commande certreq", Terminal], ["admin", "Par l'administrateur de l'AD", Mail]] as const).map(([k, l, I]) => (
            <button key={k} type="button" aria-pressed={voie === k} onClick={() => setVoie(k)}
              className={`btn h-8 px-3 text-sm ${voie === k ? "bg-ink text-paper" : "text-ink-2 hover:bg-surface-2 hover:text-ink"}`}><I aria-hidden />{l}</button>
          ))}
        </div>
        {voie === "web" && (
          <ol className="list-decimal space-y-1.5 pl-5 text-sm text-ink-2">
            <li>Ouvrez la page de l'autorité, par exemple <span className="font-mono text-ink">https://ac.exemple.local/certsrv</span>. L'administrateur de l'AD vous donne l'adresse.</li>
            <li>Cliquez <strong className="text-ink">« Demander un certificat »</strong>, puis <strong className="text-ink">« demande de certificat avancée »</strong>.</li>
            <li>Collez <strong className="text-ink">tout</strong> le texte de la demande, lignes <code className="text-xs">BEGIN</code> et <code className="text-xs">END</code> comprises.</li>
            <li>Modèle de certificat : <strong className="text-ink">Serveur Web</strong>. <span className="text-danger">Pas « Utilisateur »</span> : ce certificat serait refusé.</li>
            <li>Cliquez <strong className="text-ink">« Envoyer »</strong>. Si la page dit « en attente », l'administrateur de l'AD doit approuver. Revenez ensuite par « Afficher le statut d'une requête de certificat en attente ».</li>
            <li>Choisissez <strong className="text-ink">« Codé en Base 64 »</strong>.</li>
            <li>Cliquez <strong className="text-ink">« Télécharger la chaîne de certificats »</strong> : fichier <span className="font-mono text-ink">certnew.p7b</span> (conseillé). « Télécharger le certificat » (<span className="font-mono text-ink">certnew.cer</span>) marche aussi si l'autorité de l'entreprise est enregistrée.</li>
          </ol>
        )}
        {voie === "certreq" && (
          <div className="space-y-2 text-sm text-ink-2">
            <p>Sur un poste Windows du domaine, dans le dossier où se trouve la demande :</p>
            <pre className="overflow-x-auto rounded-md bg-field p-2 font-mono text-xs text-ink">{certreq}</pre>
            <Copier texte={certreq} label="Copier la commande" />
            <p>Choisissez l'autorité dans la fenêtre qui s'ouvre. Le fichier <span className="font-mono text-ink">certificat.cer</span> se dépose tel quel à l'étape suivante. Si la demande reste en attente d'approbation : <code className="text-xs">certreq -retrieve &lt;numéro&gt; certificat.cer</code>.</p>
          </div>
        )}
        {voie === "admin" && (
          <div className="space-y-2 text-sm text-ink-2">
            <p>Envoyez le fichier <span className="font-mono text-ink">{nomCsr}</span> en pièce jointe, avec ce message :</p>
            <textarea readOnly className="input h-auto py-2 font-mono text-xs" rows={10} value={message} aria-label="Message pour l'administrateur de l'AD" />
            <Copier texte={message} label="Copier le message" />
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t hairline pt-3">
        <button type="button" className="btn-primary" onClick={suite}><ArrowRight aria-hidden />J'ai reçu le fichier : le déposer</button>
        {!annuler && <button type="button" className="btn-ghost hover:text-danger" disabled={occupe} onClick={() => setAnnuler(true)}><X aria-hidden />Annuler cette demande</button>}
      </div>
      {annuler && (
        <ConfirmCountdown title="Annuler la demande ?" confirmLabel="Annuler la demande" confirmIcon={X} danger seconds={3} pending={annulation.isPending}
          onConfirm={() => annulation.mutate()} onCancel={() => setAnnuler(false)}>
          La clé en attente est effacée. Si l'AD a déjà signé cette demande, son certificat ne pourra plus être installé.
        </ConfirmCountdown>
      )}
      <ErrorText error={annulation.error} />
    </div>
  );
}

// ── Étape 3 : déposer le fichier reçu ──
type Verdict = { kind: Kind; ok: boolean; titre: string; detail?: ReactNode; quoi?: string };

function verdictDe(a: CertificatAnalyseAd): Verdict {
  const k = kindDe(a.genre);
  switch (a.genre) {
    case "demande": return { kind: k, ok: false, titre: "Ceci est votre demande, pas le certificat", detail: "C'est le fichier que vous avez envoyé à l'AD.", quoi: "Déposez le fichier que l'AD vous a rendu (certnew.p7b ou certnew.cer)." };
    case "inconnu": return { kind: k, ok: false, titre: "Fichier non reconnu", detail: a.erreurs[0] ?? "Ni certificat, ni chaîne, ni demande.", quoi: "Déposez le fichier .p7b ou .cer rendu par l'AD." };
    case "autorite": return { kind: k, ok: false, titre: "Ceci est l'autorité de l'entreprise, pas le certificat du serveur", detail: "Vous pouvez l'enregistrer ci-dessous, puis déposer le certificat du serveur.", quoi: "Déposez ensuite le fichier rendu pour votre demande." };
    default: break;
  }
  if (!a.correspond) return { kind: k, ok: false, titre: "Ce certificat ne correspond pas à la demande en attente", detail: a.erreurs[0], quoi: "Faites signer la demande créée à l'étape 1 (demande-….csr), puis déposez le résultat." };
  const erreurs = erreursBloquantes(a);
  if (erreurs.length) return { kind: k, ok: false, titre: "Certificat reçu, mais refusé", detail: <Messages items={erreurs} ton="text-ink" icone={<CircleX aria-hidden className="mt-0.5 size-4 shrink-0 text-danger" strokeWidth={1.5} />} /> };
  const format = a.format === "pkcs7" ? "Chaîne de certificats (.p7b). Acceptée, convertie automatiquement." : a.format === "der" ? "Certificat au format binaire (DER). Accepté, converti automatiquement." : a.nbCertificats > 1 ? "Certificat et chaîne, en Base 64." : "Certificat seul, en Base 64.";
  return { kind: k, ok: true, titre: "C'est bien le certificat attendu", detail: `${format}${a.autoriteUtilisee ? " La chaîne est complétée avec l'autorité de l'entreprise enregistrée." : ""}` };
}
/** Erreurs hors confirmations (autre émetteur, changement de mode : cases à cocher de l'étape 4). */
const erreursBloquantes = (a: CertificatAnalyseAd) => a.erreurs.filter((m) => !(a.changementEmetteur && m.startsWith("émetteur différent")) && !(a.bascule && m.startsWith("passage du mode")));

function Deposer({ etat, fichier, setFichier, onEtat, retour, suite }: {
  etat: CertificatEtat; fichier: { nom: string; b64: string; a: CertificatAnalyseAd } | null; setFichier: (f: { nom: string; b64: string; a: CertificatAnalyseAd } | null) => void;
  onEtat: (e: CertificatEtat) => void; retour: () => void; suite: () => void;
}) {
  const [survol, setSurvol] = useState(false);
  const [local, setLocal] = useState<{ nom: string; v: Verdict } | null>(null);
  const [enregistrer, setEnregistrer] = useState<CertResume | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const analyse = useMutation({ mutationFn: (b64: string) => api.analyseAdFile(b64) });
  const lire = async (f: File) => {
    setFichier(null);
    setLocal(null);
    if (f.size > 64 * 1024) return setLocal({ nom: f.name, v: { kind: "inconnu", ok: false, titre: "Fichier trop gros", detail: "64 Kio au plus. Un certificat ou une chaîne fait quelques Kio." } });
    const { octets, b64 } = await enBase64(f);
    // Une clé ou un PFX ne quitte JAMAIS le poste (le serveur les refuserait aussi).
    const t = triLocal(octets);
    if (t === "cle") return setLocal({ nom: f.name, v: { kind: "cle", ok: false, titre: "Ceci est une clé privée : ne l'envoyez jamais", detail: "Le fichier n'a pas été envoyé au serveur. Une clé privée ne doit circuler ni par courriel, ni par partage.", quoi: "Supprimez les copies de ce fichier et prévenez la personne qui vous l'a donné." } });
    if (t === "pfx") return setLocal({ nom: f.name, v: { kind: "pfx", ok: false, titre: "Fichier PFX : il contient une clé privée", detail: "Le fichier n'a pas été envoyé au serveur. Un PFX (.pfx, .p12) regroupe un certificat et sa clé : ce n'est pas ce que rend l'AD pour une demande.", quoi: "Ne l'envoyez pas. Déposez le fichier .p7b ou .cer rendu par l'AD, et supprimez les copies de ce PFX." } });
    analyse.mutate(b64, { onSuccess: (a) => setFichier({ nom: f.name, b64, a }) });
  };
  const deposer = (e: DragEvent) => {
    e.preventDefault();
    setSurvol(false);
    const f = e.dataTransfer.files[0];
    if (f) void lire(f);
  };
  const affiche = local ?? (fichier ? { nom: fichier.nom, v: verdictDe(fichier.a) } : null);
  const aEnregistrer = fichier?.a.autoritesDuFichier.filter((x) => !x.enregistree && x.erreurs.length === 0) ?? [];

  return (
    <div className="space-y-4">
      <p className="text-sm text-ink-2">Attendu : le fichier rendu par l'AD, <TypeBadge k="chaine" /> ou <TypeBadge k="cert" />. Le type est reconnu au contenu, pas au nom.</p>
      <div role="group" aria-label="Zone de dépôt du fichier reçu"
        onDragOver={(e) => { e.preventDefault(); setSurvol(true); }} onDragLeave={() => setSurvol(false)} onDrop={deposer}
        className={`flex flex-col items-center gap-3 rounded-lg border-2 border-dashed p-6 text-center ${survol ? "border-accent bg-accent-soft/40" : "border-control/50"}`}>
        <Upload aria-hidden className="size-6 text-ink-2" strokeWidth={1.5} />
        <p className="text-sm text-ink-2">Glissez ici le fichier reçu (un seul), ou</p>
        <button type="button" className="btn-secondary" onClick={() => input.current?.click()}><Upload aria-hidden />Choisir le fichier…</button>
        <input ref={input} type="file" accept=".p7b,.p7c,.cer,.crt,.pem,.der" className="sr-only" tabIndex={-1} aria-hidden
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void lire(f); e.target.value = ""; }} />
      </div>
      {analyse.isPending && <p role="status" className="flex items-center gap-2 text-sm text-ink-2"><LoaderCircle aria-hidden className="size-4 animate-spin" strokeWidth={1.5} />Vérification…</p>}
      <ErrorText error={analyse.error} />
      {affiche && (
        <div role="alert" className={`space-y-2 rounded-lg border p-3 ${affiche.v.ok ? "border-ok/50 bg-ok-soft/60" : "border-danger/50 bg-danger-soft"}`}>
          <p className="flex flex-wrap items-center gap-2 text-sm"><span className="font-mono">{affiche.nom}</span><TypeBadge k={affiche.v.kind} /></p>
          <p className="flex items-center gap-2 font-medium">
            {affiche.v.ok ? <CircleCheck aria-hidden className="size-5 text-ok" strokeWidth={1.5} /> : affiche.v.kind === "cle" || affiche.v.kind === "pfx" ? <KeyRound aria-hidden className="size-5 text-danger" strokeWidth={1.5} /> : <CircleX aria-hidden className="size-5 text-danger" strokeWidth={1.5} />}
            {affiche.v.titre}
          </p>
          {affiche.v.detail && <div className="text-sm text-ink-2">{affiche.v.detail}</div>}
          {affiche.v.quoi && <p className="text-sm"><strong>Que faire :</strong> {affiche.v.quoi}</p>}
          <div className="flex flex-wrap gap-2 pt-1">
            {affiche.v.ok && <button type="button" className="btn-primary" onClick={suite}><ArrowRight aria-hidden />Continuer : vérifier et installer</button>}
            <button type="button" className="btn-ghost" onClick={() => { setFichier(null); setLocal(null); }}><X aria-hidden />Retirer ce fichier</button>
          </div>
        </div>
      )}
      {aEnregistrer.length > 0 && etat.adDisponible && (
        <div className="space-y-2 rounded-lg border hairline p-3 text-sm">
          <p className="flex flex-wrap items-center gap-2"><TypeBadge k="autorite" />Ce fichier contient l'autorité de l'entreprise, pas encore enregistrée.</p>
          {aEnregistrer.map((x) => (
            <button key={x.empreinte} type="button" className="btn-secondary" onClick={() => setEnregistrer(x)}><Landmark aria-hidden />Enregistrer « {cnDe(x.sujet) ?? x.sujet} » pour les prochaines fois…</button>
          ))}
          <p className="meta">Facultatif. Utile si l'AD ne rend parfois que le certificat (.cer).</p>
        </div>
      )}
      {enregistrer && fichier && <ConfirmerAutorite autorite={enregistrer} fichier={fichier.b64} onAnnuler={() => setEnregistrer(null)} onFini={(e) => { setEnregistrer(null); onEtat(e); }} />}
      <div className="border-t hairline pt-3">
        <button type="button" className="btn-ghost" onClick={retour}><ArrowLeft aria-hidden />Revenir à la transmission</button>
      </div>
    </div>
  );
}

// ── Étape 4 : vérifier et installer (boîte de confirmation, puis un clic « Installer ») ──
function Coche({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <li className="flex items-start gap-2">
      {ok ? <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-ok" strokeWidth={1.5} /> : <CircleX aria-hidden className="mt-0.5 size-4 shrink-0 text-danger" strokeWidth={1.5} />}
      <span>{children} <span className="sr-only">{ok ? "(oui)" : "(non)"}</span></span>
    </li>
  );
}

function Installer({ etat, occupe, fichier, onEtat, retour }: { etat: CertificatEtat; occupe: boolean; fichier: { nom: string; b64: string; a: CertificatAnalyseAd }; onEtat: (e: CertificatEtat) => void; retour: () => void }) {
  const a = fichier.a;
  const r = a.resume!;
  const [confEmetteur, setConfEmetteur] = useState(false);
  const [confBascule, setConfBascule] = useState(false);
  const [dialogue, setDialogue] = useState(false);
  const depot = useMutation({
    mutationFn: () => api.depositAdFile({ fichier: fichier.b64, confirmeEmetteur: confEmetteur, confirmeBascule: confBascule }),
    onSuccess: (e) => { setDialogue(false); onEtat(e); },
  });
  const confirme = (!a.changementEmetteur || confEmetteur) && (!a.bascule || confBascule);
  const racine = a.chaine[a.chaine.length - 1];
  const enCours = occupe || depot.isSuccess;
  const jours = Math.floor((Date.parse(r.fin) - Date.parse(r.debut)) / 86_400_000);

  return (
    <div className="space-y-4">
      <ul className="space-y-1.5 text-sm">
        <Coche ok>Fichier reconnu : <TypeBadge k={kindDe(a.genre)} /> ({a.nbCertificats} certificat{a.nbCertificats > 1 ? "s" : ""})</Coche>
        <Coche ok={a.correspond}>Correspond à la demande en attente (même clé)</Coche>
        <Coche ok>Noms couverts : <span className="font-mono">{r.san.join(", ")}</span></Coche>
        <Coche ok>Valable du {jourDate(r.debut)} au {jourDate(r.fin)} ({jours} jours)</Coche>
        <Coche ok={a.chaineComplete}>Chaîne complète et vérifiée{a.autoriteUtilisee ? " (complétée par l'autorité enregistrée)" : ""}</Coche>
        {a.algoCle && <Coche ok>Clé {a.algoCle} · signature vérifiée</Coche>}
      </ul>
      <Messages items={a.avertissements.filter((m) => !m.endsWith(": confirmé"))} ton="text-ink-2" icone={<TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" strokeWidth={1.5} />} />
      {a.changementEmetteur && (
        <label className="flex items-start gap-2 rounded-md bg-danger-soft p-3 text-sm">
          <input type="checkbox" className="mt-0.5 size-4 accent-accent" checked={confEmetteur} disabled={enCours} onChange={(e) => setConfEmetteur(e.target.checked)} />
          <span><strong>Autre émetteur</strong> que le certificat actuel ({etat.etat?.actuel?.certificat?.emetteur ?? "inconnu"}). Je confirme ce changement. Le serveur demandera ensuite une confirmation sur place (sudo vaeom certificat-confirmer).</span>
        </label>
      )}
      {a.bascule && (
        <label className="flex items-start gap-2 rounded-md bg-danger-soft p-3 text-sm">
          <input type="checkbox" className="mt-0.5 size-4 accent-accent" checked={confBascule} disabled={enCours} onChange={(e) => setConfBascule(e.target.checked)} />
          <span><strong>Changement de mode</strong> : aujourd'hui, « {MODE[etat.etat?.actuel?.mode ?? "inconnu"]} ». Je confirme le passage au certificat de l'AD. Il ne sera plus renouvelé seul : il faudra le remplacer avant le {jourDate(r.fin)}. Le serveur demandera ensuite une confirmation sur place (sudo vaeom certificat-confirmer).</span>
        </label>
      )}
      {enCours ? (
        <p role="status" className="flex items-center gap-2 text-sm"><LoaderCircle aria-hidden className="size-4 animate-spin [animation-duration:2s]" strokeWidth={1.5} />Installation demandée. Suivez le résultat dans « Dernière demande ».</p>
      ) : (
        <div className="flex flex-wrap items-center gap-3 border-t hairline pt-3">
          <button type="button" className="btn-primary" disabled={!confirme} onClick={() => setDialogue(true)}><ShieldCheck aria-hidden />Vérifier et installer…</button>
          <button type="button" className="btn-ghost" onClick={retour}><ArrowLeft aria-hidden />Revenir au dépôt</button>
        </div>
      )}
      {dialogue && (
        <Dialogue titre="Installer ce certificat ?" onClose={() => setDialogue(false)}
          actions={<>
            <button type="button" className="btn-ghost" onClick={() => setDialogue(false)}><X aria-hidden />Annuler</button>
            <button type="button" className="btn-primary" disabled={depot.isPending || !a.correspond || !a.chaineComplete} onClick={() => depot.mutate()}>
              {depot.isPending ? <LoaderCircle aria-hidden className="animate-spin [animation-duration:2s]" /> : <ShieldCheck aria-hidden />}Installer
            </button>
          </>}>
          <p className="text-ink-2">Vérifiez que c'est bien lui. Le serveur revérifie tout avant d'installer, et remet l'ancien en service si Caddy ne repart pas.</p>
          <dl>
            <Ligne k="Nom principal (CN)"><span className="font-mono">{cnDe(r.sujet) ?? "(vide)"}</span></Ligne>
            <Ligne k="Noms couverts (SAN)"><span className="font-mono">{r.san.join(", ")}</span></Ligne>
            <Ligne k="Émetteur">{r.emetteur}</Ligne>
            <Ligne k="Valable">du {date(r.debut)} au {date(r.fin)}</Ligne>
            <Ligne k="Type de clé">{a.algoCle ?? "inconnu"}</Ligne>
            <Ligne k="Empreinte SHA-256"><code className="break-all font-mono text-xs">{r.empreinte}</code></Ligne>
            <Ligne k="Demande en attente">{a.correspond ? <span className="inline-flex items-center gap-1 text-ok"><CircleCheck aria-hidden className="size-4" strokeWidth={1.5} />correspond</span> : <span className="inline-flex items-center gap-1 text-danger"><CircleX aria-hidden className="size-4" strokeWidth={1.5} />ne correspond pas</span>}</Ligne>
            <Ligne k="Chaîne">{a.chaineComplete ? <span className="inline-flex items-center gap-1 text-ok"><CircleCheck aria-hidden className="size-4" strokeWidth={1.5} />complète et vérifiée</span> : <span className="inline-flex items-center gap-1 text-danger"><CircleX aria-hidden className="size-4" strokeWidth={1.5} />incomplète</span>}</Ligne>
            {racine && a.chaine.length > 1 && <Ligne k="Autorité de l'entreprise">{racine.sujet}<br /><code className="break-all font-mono text-xs">{racine.empreinte}</code></Ligne>}
          </dl>
          <ErrorText error={depot.error} />
        </Dialogue>
      )}
    </div>
  );
}
