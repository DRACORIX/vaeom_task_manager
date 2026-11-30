import {
  ArrowLeft, ArrowRight, Ban, BellRing, CalendarClock, CircleCheck, CircleX, ClipboardCopy, Download, FileBadge, FileText, Files,
  Globe, Hourglass, Info, KeyRound, Landmark, LayoutDashboard, LoaderCircle, Lock, Mail, RefreshCw, ShieldCheck, Terminal, TriangleAlert, Undo2, Upload, X,
} from "lucide-react";
import { type ComponentType, type DragEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { MockFrame } from "./kit";
import { Segmented } from "./ui";

/** Maquettes de la page « Certificats : demande à l'AD CS » (développement uniquement, données fictives). */

// Toutes les dates sont fictives et fixes : la maquette ne dépend pas de l'horloge.
const NOW = Date.parse("2026-11-30T10:00:00Z");
const DOMAINE = "taches.exemple.local";
const SAN = [DOMAINE, "taches", "192.0.2.20"];
const CSR_NOM = `demande-${DOMAINE}.csr`;
const CSR_EXTRAIT = [
  "-----BEGIN CERTIFICATE REQUEST-----",
  "MIIEnjCCAwYCAQAwHzEdMBsGA1UEAwwUdGFjaGVzLmV4ZW1wbGUubG9jYWwwggGi",
  "MA0GCSqGSIb3DQEBAQUAA4IBjwAwggGKAoIBgQDFakeDemandeFictiveExemple",
  "… (22 lignes de texte de ce genre) …",
  "-----END CERTIFICATE REQUEST-----",
].join("\n");
const CERTREQ = `certreq -submit -attrib "CertificateTemplate:WebServer" ${CSR_NOM} certificat.cer`;
const AC = "AC racine Exemple";
// Empreinte fictive (32 octets), affichée en entier pour une comparaison hors bande.
const EMPREINTE_AC = "9F:3A:71:C2:05:DE:48:B1:6A:0E:93:27:F4:5C:88:1D:B0:62:E9:3F:14:A7:5B:C6:D8:2E:90:43:7A:FC:11:41";

const jours = (iso: string) => Math.floor((Date.parse(iso) - NOW) / 86_400_000);
const dateFr = (iso: string) => new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

// ── Badges de type de fichier : icône + texte, jamais la couleur seule ──
export type Kind = "csr" | "cert" | "chaine" | "autorite" | "cle" | "inconnu";
export const KINDS: Record<Kind, { label: string; Icon: ComponentType<{ className?: string; strokeWidth?: number; "aria-hidden"?: boolean }>; tone: string }> = {
  csr: { label: "Demande (CSR)", Icon: FileText, tone: "bg-accent-soft text-ink border-accent/40" },
  cert: { label: "Certificat", Icon: FileBadge, tone: "bg-ok-soft text-ink border-ok/40" },
  chaine: { label: "Chaîne (.p7b)", Icon: Files, tone: "bg-ok-soft text-ink border-ok/40" },
  autorite: { label: "Autorité de l'entreprise", Icon: Landmark, tone: "bg-surface-2 text-ink border-control" },
  cle: { label: "Clé privée · ne jamais envoyer", Icon: KeyRound, tone: "bg-danger-soft text-ink border-danger/50" },
  inconnu: { label: "Non reconnu", Icon: Ban, tone: "bg-surface-2 text-ink-2 border-control" },
};

export function TypeBadge({ k }: { k: Kind }) {
  const x = KINDS[k];
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium ${x.tone}`}>
      <x.Icon aria-hidden className="size-3.5" strokeWidth={1.5} />{x.label}
    </span>
  );
}

/** Barre de validité : part restante, couleur doublée d'un mot et d'une icône. */
function Validite({ debut, fin, auto = false }: { debut: string; fin: string; auto?: boolean }) {
  const total = Date.parse(fin) - Date.parse(debut);
  const reste = Date.parse(fin) - NOW;
  const pct = Math.max(0, Math.min(100, (reste / total) * 100));
  const j = jours(fin);
  const [ton, mot, Icon] = auto ? ["bg-ink-3", "renouvelé automatiquement", RefreshCw]
    : j < 0 ? ["bg-danger", "expiré", CircleX] : j <= 7 ? ["bg-danger", `expire dans ${j} jours`, TriangleAlert]
    : j <= 30 ? ["bg-accent", `expire dans ${j} jours`, TriangleAlert] : ["bg-ok", `${j} jours restants`, CircleCheck];
  return (
    <span className="block min-w-40">
      <span className="flex items-center gap-1 text-xs text-ink-2"><Icon aria-hidden className="size-3.5" strokeWidth={1.5} />{mot}</span>
      <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-surface-2" role="img" aria-label={`Validité restante : ${Math.round(pct)} %`}>
        <span className={`block h-full ${ton}`} style={{ width: `${pct}%` }} />
      </span>
      <span className="meta mt-0.5 block">du {dateFr(debut)} au {dateFr(fin)}</span>
    </span>
  );
}

function Ligne({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 border-b hairline py-2 last:border-0 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-4">
      <dt className="text-ink-2">{k}</dt>
      <dd className="min-w-0 break-words text-ink">{children}</dd>
    </div>
  );
}

const ETAPES = ["Créer la demande", "Transmettre à l'AD CS", "Déposer le certificat reçu", "Vérifier et installer"];

function Etapes({ active }: { active: number }) {
  return (
    <ol className="mb-4 grid gap-2 sm:grid-cols-4" aria-label="Étapes de l'assistant">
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

function Statut({ children }: { children: ReactNode }) {
  return <p role="status" className="text-sm text-ink-2">{children}</p>;
}

// ── A · Mode interne : plus de fausse alerte ──
export function MockInterne() {
  return (
    <MockFrame caption="Administration → Certificat, mode « certificat interne (autorité de Caddy) »">
      <div className="grid gap-4 lg:grid-cols-2">
        <section aria-labelledby="int-avant" className="rounded-xl border hairline bg-surface p-4">
          <h3 id="int-avant" className="mb-2 flex items-center gap-2 font-medium text-ink"><CircleX aria-hidden className="size-4 text-danger" strokeWidth={1.5} />Avant (aujourd'hui)</h3>
          <p className="text-sm">Mode : <strong>certificat interne (autorité de Caddy)</strong> · adresse <strong>{DOMAINE}</strong></p>
          <dl className="mt-2 text-sm">
            <Ligne k="Sujet">{""}</Ligne>
            <Ligne k="Noms couverts (SAN)">{DOMAINE}</Ligne>
            <Ligne k="Émetteur">CN=Caddy Local Authority - ECC Intermediate</Ligne>
            <Ligne k="Valable">du 30 novembre 2026 à 08:14 au 30 novembre 2026 à 20:14 <span className="text-danger">(0 jours restants)</span></Ligne>
          </dl>
          <p className="mt-2 text-sm text-ink-3">Lecture d'un débutant : « mon certificat expire aujourd'hui, et il n'a pas de nom ».</p>
        </section>
        <section aria-labelledby="int-apres" className="rounded-xl border border-ok/40 bg-surface p-4">
          <h3 id="int-apres" className="mb-2 flex items-center gap-2 font-medium text-ink"><CircleCheck aria-hidden className="size-4 text-ok" strokeWidth={1.5} />Après (proposé)</h3>
          <p className="flex flex-wrap items-center gap-2 text-sm">
            Mode : <strong>certificat interne (autorité de Caddy)</strong>
            <span className="inline-flex items-center gap-1 rounded-md bg-surface-2 px-2 py-0.5 text-xs text-ink"><RefreshCw aria-hidden className="size-3.5" strokeWidth={1.5} />Renouvelé automatiquement</span>
          </p>
          <p className="mt-2 flex items-start gap-2 rounded-lg bg-ok-soft/60 p-3 text-sm text-ink">
            <Info aria-hidden className="mt-0.5 size-4 shrink-0" strokeWidth={1.5} />
            <span>Aucune action nécessaire. Caddy fabrique un certificat de quelques heures et le remplace seul, bien avant sa fin.</span>
          </p>
          <dl className="mt-2 text-sm">
            <Ligne k="Noms couverts">{DOMAINE}</Ligne>
            <Ligne k="Émetteur">Autorité locale de Caddy (intermédiaire)</Ligne>
            <Ligne k="Certificat du moment">renouvelé il y a 2 h · durée de vie 12 h (normal dans ce mode)</Ligne>
            <Ligne k="Autorité racine de Caddy">valable jusqu'au 28 octobre 2036 · à installer sur les postes pour éviter l'avertissement du navigateur</Ligne>
          </dl>
          <p className="mt-2 text-sm text-ink-3">Ligne « Sujet » masquée quand elle est vide ; durée en heures sous 2 jours ; rouge réservé au mode « certificat fourni ».</p>
        </section>
      </div>
    </MockFrame>
  );
}

// ── B · Étapes 1 et 2 : créer la demande, la transmettre ──
type Algo = "rsa3072" | "rsa2048" | "p256";
const ALGOS: { id: Algo; label: string; aide: string; avance?: boolean }[] = [
  { id: "rsa3072", label: "RSA 3072 bits", aide: "Recommandé. Accepté par le modèle « Serveur Web »." },
  { id: "rsa2048", label: "RSA 2048 bits", aide: "Seulement si l'autorité refuse 3072." },
  { id: "p256", label: "ECDSA P-256", aide: "Avancé : l'autorité doit avoir un modèle compatible (à demander à l'administrateur de l'AD).", avance: true },
];

function CopyButton({ text, label }: { text: string; label: string }) {
  const [etat, setEtat] = useState<"" | "ok" | "non">("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setEtat("ok");
    } catch {
      setEtat("non");
    }
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button type="button" className="btn-secondary" onClick={copy}><ClipboardCopy aria-hidden />{label}</button>
      <span role="status" className="text-sm text-ink-2">{etat === "ok" ? "Copié" : etat === "non" ? "Copie refusée : sélectionnez le texte" : ""}</span>
    </span>
  );
}

type Voie = "web" | "certreq" | "admin";
const MESSAGE_ADMIN = `Bonjour,

Pouvez-vous signer la demande de certificat jointe (${CSR_NOM}) pour le serveur ${DOMAINE} ?
- Modèle de certificat : Serveur Web (WebServer)
- Noms couverts : ${SAN.join(", ")}
- Fichier à me renvoyer : la chaîne de certificats (.p7b), codée en Base 64

La clé privée reste sur le serveur : je ne vous l'envoie pas, et vous n'en avez pas besoin.
Merci.`;

export function MockDemande() {
  const [etape, setEtape] = useState<0 | 1>(0);
  const [algo, setAlgo] = useState<Algo>("rsa3072");
  const [creation, setCreation] = useState(false);
  const [voie, setVoie] = useState<Voie>("web");
  const [annuler, setAnnuler] = useState(false);
  const [telecharge, setTelecharge] = useState(false);
  const id = useId();
  useEffect(() => {
    if (!creation) return;
    const t = setTimeout(() => { setCreation(false); setEtape(1); }, 1200);
    return () => clearTimeout(t);
  }, [creation]);

  return (
    <MockFrame caption="Administration → Certificat → « Demander un certificat à l'AD »">
      <Etapes active={etape} />
      {etape === 0 ? (
        <section aria-labelledby={`${id}-1`} className="space-y-4 rounded-xl border hairline bg-surface p-4">
          <h3 id={`${id}-1`} className="font-display text-xl text-ink">1. Créer la demande</h3>
          <p className="text-sm text-ink-2">Le serveur prépare une <strong>demande de certificat</strong> (fichier CSR) à faire signer par l'autorité de l'AD. Vous n'avez rien à saisir : tout vient des réglages de l'installation.</p>
          <dl className="rounded-lg border hairline bg-paper/60 px-3 text-sm">
            <Ligne k="Nom principal (CN)"><span className="font-mono">{DOMAINE}</span></Ligne>
            <Ligne k="Noms couverts (SAN)"><span className="font-mono">{SAN.join(", ")}</span></Ligne>
            <Ligne k="Origine de ces noms">Adresse officielle et autres adresses de l'installation (fixées par <code>install.sh</code>, non modifiables ici)</Ligne>
            <Ligne k="Usage demandé">Authentification du serveur (HTTPS)</Ligne>
            <Ligne k="Signature">SHA-256</Ligne>
          </dl>
          <fieldset className="space-y-2">
            <legend className="label">Type de clé</legend>
            {ALGOS.map((a) => (
              <label key={a.id} className="flex items-start gap-2 text-sm">
                <input type="radio" name={`${id}-algo`} className="mt-1 size-4 accent-accent" checked={algo === a.id} onChange={() => setAlgo(a.id)} />
                <span><span className="font-medium text-ink">{a.label}</span>{a.avance && <span className="ml-2 rounded-md bg-surface-2 px-1.5 py-0.5 text-xs text-ink-2">avancé</span>}<span className="block text-ink-2">{a.aide}</span></span>
              </label>
            ))}
          </fieldset>
          <p className="flex items-start gap-2 rounded-lg bg-surface-2 p-3 text-sm text-ink">
            <Lock aria-hidden className="mt-0.5 size-4 shrink-0" strokeWidth={1.5} />
            <span>La <strong>clé privée</strong> est créée et gardée par le serveur, dans une zone que personne ne peut lire, pas même cette page. Vous n'aurez jamais à la manipuler.</span>
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn-primary" disabled={creation} onClick={() => setCreation(true)}>
              {creation ? <LoaderCircle aria-hidden className="animate-spin [animation-duration:2s]" /> : <FileText aria-hidden />}Créer la demande
            </button>
            {creation && <Statut>Le serveur crée la clé et la demande…</Statut>}
          </div>
        </section>
      ) : (
        <section aria-labelledby={`${id}-2`} className="space-y-4 rounded-xl border hairline bg-surface p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h3 id={`${id}-2`} className="font-display text-xl text-ink">2. Transmettre la demande à l'AD CS</h3>
            <p className="meta flex items-center gap-1"><Hourglass aria-hidden className="size-3.5" strokeWidth={1.5} />Demande créée à l'instant · expire le 30 décembre 2026 si elle n'est pas utilisée</p>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            <div className="rounded-lg border border-accent/40 bg-paper/60 p-3">
              <p className="text-sm font-medium text-ink">Vous envoyez</p>
              <p className="mt-1"><TypeBadge k="csr" /></p>
              <p className="mt-1 text-sm text-ink-2">Fichier <span className="font-mono">.csr</span>, texte qui commence par <code className="text-xs">-----BEGIN CERTIFICATE REQUEST-----</code></p>
            </div>
            <div className="rounded-lg border border-ok/40 bg-paper/60 p-3">
              <p className="text-sm font-medium text-ink">Vous rapportez</p>
              <p className="mt-1 flex flex-wrap gap-1"><TypeBadge k="chaine" /><TypeBadge k="cert" /></p>
              <p className="mt-1 text-sm text-ink-2">De préférence la chaîne <span className="font-mono">.p7b</span> en Base 64 ; sinon le certificat <span className="font-mono">.cer</span></p>
            </div>
            <div className="rounded-lg border border-danger/50 bg-paper/60 p-3">
              <p className="text-sm font-medium text-ink">Vous n'envoyez jamais</p>
              <p className="mt-1"><TypeBadge k="cle" /></p>
              <p className="mt-1 text-sm text-ink-2">Elle n'existe que sur le serveur. Personne n'en a besoin pour signer.</p>
            </div>
          </div>
          <div className="space-y-2 rounded-lg border hairline bg-paper/60 p-3">
            <p className="flex flex-wrap items-center gap-2 text-sm text-ink"><TypeBadge k="csr" /><span className="font-mono">{CSR_NOM}</span><span className="text-ink-3">· environ 1,5 Kio · aperçu :</span></p>
            <pre className="overflow-x-auto rounded-md bg-field p-2 font-mono text-xs text-ink">{CSR_EXTRAIT}</pre>
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" className="btn-primary" onClick={() => setTelecharge(true)}><Download aria-hidden />Télécharger la demande (.csr)</button>
              <CopyButton text={CSR_EXTRAIT} label="Copier le texte de la demande" />
              {telecharge && <Statut>Maquette : rien n'est téléchargé. En vrai : fichier {CSR_NOM}.</Statut>}
            </div>
          </div>
          <div className="space-y-3">
            <Segmented<Voie> label="Comment transmettre la demande" value={voie} onChange={setVoie}
              options={[{ id: "web", label: "Page web de l'AD CS", Icon: Globe }, { id: "certreq", label: "Commande certreq", Icon: Terminal }, { id: "admin", label: "Par l'administrateur de l'AD", Icon: Mail }]} />
            {voie === "web" && (
              <ol className="list-decimal space-y-1.5 pl-5 text-sm text-ink-2">
                <li>Ouvrir la page de l'autorité, par exemple <span className="font-mono text-ink">https://ac.exemple.local/certsrv</span> (adresse donnée par l'administrateur de l'AD).</li>
                <li>Cliquer <strong className="text-ink">« Demander un certificat »</strong>, puis <strong className="text-ink">« demande de certificat avancée »</strong>.</li>
                <li>Coller <strong className="text-ink">tout</strong> le texte de la demande, lignes <code className="text-xs">BEGIN</code> et <code className="text-xs">END</code> comprises.</li>
                <li>Modèle de certificat : <strong className="text-ink">Serveur Web</strong>. <span className="text-danger">Pas « Utilisateur »</span> : ce certificat serait refusé à l'étape 3.</li>
                <li>Cliquer <strong className="text-ink">« Envoyer »</strong>. Si la page dit « en attente », l'administrateur de l'AD doit approuver ; revenir ensuite par « Afficher le statut d'une requête de certificat en attente ».</li>
                <li>Choisir <strong className="text-ink">« Codé en Base 64 »</strong>.</li>
                <li>Cliquer <strong className="text-ink">« Télécharger la chaîne de certificats »</strong> : fichier <span className="font-mono text-ink">certnew.p7b</span> (recommandé, il contient l'autorité). « Télécharger le certificat » (<span className="font-mono text-ink">certnew.cer</span>) marche aussi si l'autorité de l'entreprise est enregistrée.</li>
              </ol>
            )}
            {voie === "certreq" && (
              <div className="space-y-2 text-sm text-ink-2">
                <p>Sur un poste Windows du domaine, dans le dossier où se trouve la demande :</p>
                <pre className="overflow-x-auto rounded-md bg-field p-2 font-mono text-xs text-ink">{CERTREQ}</pre>
                <CopyButton text={CERTREQ} label="Copier la commande" />
                <p>Une fenêtre demande de choisir l'autorité. Le fichier <span className="font-mono text-ink">certificat.cer</span> obtenu est en Base 64 : il se dépose tel quel à l'étape 3. Le modèle est imposé par la commande (pas de risque de « Utilisateur »). Si la demande reste en attente d'approbation : <code className="text-xs">certreq -retrieve &lt;numéro&gt; certificat.cer</code>.</p>
              </div>
            )}
            {voie === "admin" && (
              <div className="space-y-2 text-sm text-ink-2">
                <p>Envoyez la demande <span className="font-mono text-ink">{CSR_NOM}</span> en pièce jointe, avec ce message prêt à copier :</p>
                <textarea readOnly className="input h-auto py-2 font-mono text-xs" rows={10} value={MESSAGE_ADMIN} aria-label="Message pour l'administrateur de l'AD" />
                <CopyButton text={MESSAGE_ADMIN} label="Copier le message" />
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3 border-t hairline pt-3">
            <button type="button" className="btn-ghost" onClick={() => setEtape(0)}><ArrowLeft aria-hidden />Revenir à l'étape 1</button>
            {!annuler ? (
              <button type="button" className="btn-ghost hover:text-danger" onClick={() => setAnnuler(true)}><X aria-hidden />Annuler cette demande</button>
            ) : (
              <span className="flex flex-wrap items-center gap-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-ink" role="alert">
                Si l'AD CS a déjà signé cette demande, son certificat ne pourra plus être installé.
                <button type="button" className="btn-secondary h-8 px-3 text-sm" onClick={() => { setAnnuler(false); setEtape(0); }}><X aria-hidden />Annuler la demande</button>
                <button type="button" className="btn-ghost h-8 px-3 text-sm" onClick={() => setAnnuler(false)}><Undo2 aria-hidden />Garder la demande</button>
              </span>
            )}
            <span className="ml-auto text-sm text-ink-2">Une fois le fichier reçu de l'AD CS : <strong className="text-ink">étape 3</strong> (proposition suivante).</span>
          </div>
        </section>
      )}
    </MockFrame>
  );
}

// ── C · Étapes 3 et 4 : déposer, vérifier, installer ──
type Verdict = { kind: Kind; ok: boolean; titre: string; detail: string; quoi?: string; nb?: number };
type Exemple = { nom: string; verdict: Verdict };
const VERDICT_CHAINE: Verdict = { kind: "chaine", ok: true, nb: 2, titre: "C'est bien le certificat attendu", detail: "Chaîne de certificats PKCS#7 (.p7b) : le certificat du serveur et l'autorité de l'entreprise. Accepté, converti automatiquement." };
const VERDICT_CERT: Verdict = { kind: "cert", ok: true, nb: 1, titre: "C'est bien le certificat attendu", detail: "Certificat seul. La chaîne est complétée avec l'autorité de l'entreprise déjà enregistrée." };
const EXEMPLES: Exemple[] = [
  { nom: "certnew.p7b (chaîne, Base 64)", verdict: VERDICT_CHAINE },
  { nom: "certnew.cer (Base 64)", verdict: VERDICT_CERT },
  { nom: "certnew.cer (DER, binaire)", verdict: { ...VERDICT_CERT, detail: "Certificat au format binaire (DER). Accepté, converti automatiquement en texte (PEM)." } },
  { nom: CSR_NOM, verdict: { kind: "csr", ok: false, titre: "Ceci est votre demande, pas le certificat", detail: "Ce fichier est celui que vous avez envoyé à l'AD CS.", quoi: "Déposez le fichier que l'AD CS vous a rendu (certnew.p7b ou certnew.cer)." } },
  { nom: "serveur.key", verdict: { kind: "cle", ok: false, titre: "Ceci est une clé privée : ne l'envoyez jamais", detail: "Le fichier n'a pas été transmis au serveur. Une clé privée ne doit circuler ni par courriel, ni par partage.", quoi: "Supprimez les copies de ce fichier et prévenez la personne qui vous l'a donné." } },
  { nom: "ancien-certificat.cer", verdict: { kind: "cert", ok: false, titre: "Ce certificat ne correspond pas à la demande en attente", detail: "Sa clé est celle du certificat actuellement en service : c'est l'ancien certificat, ou une autre demande.", quoi: "Faites signer la demande créée à l'étape 1 (demande-….csr) et déposez le résultat." } },
  { nom: "certificat-utilisateur.cer", verdict: { kind: "cert", ok: false, titre: "Certificat émis avec le mauvais modèle", detail: "Il est au nom d'une personne et ne permet pas l'authentification d'un serveur (modèle « Utilisateur »).", quoi: "Redemandez avec le modèle « Serveur Web », et faites révoquer celui-ci par l'administrateur de l'AD." } },
  { nom: "photo.png", verdict: { kind: "inconnu", ok: false, titre: "Fichier non reconnu", detail: "Ni certificat, ni chaîne, ni demande.", quoi: "Déposez le fichier .p7b ou .cer rendu par l'AD CS." } },
  { nom: "serveur.pfx", verdict: { kind: "cle", ok: false, titre: "Fichier PFX : il contient une clé privée", detail: "Le fichier n'a pas été transmis au serveur. Un PFX (.pfx, .p12) regroupe un certificat et sa clé privée : ce n'est pas ce que rend l'AD CS pour une demande.", quoi: "Ne l'envoyez pas ; déposez le fichier .p7b ou .cer rendu par l'AD CS, et supprimez les copies de ce PFX." } },
];

/** Position d'une suite d'octets entre `from` et `to` (exclu), ou -1. */
function chercher(octets: Uint8Array, motif: number[], from: number, to: number) {
  for (let i = from; i < Math.min(to, octets.length - motif.length + 1); i++) if (motif.every((b, j) => octets[i + j] === b)) return i;
  return -1;
}

// OID en DER : data 1.2.840.113549.1.7.1 et signedData 1.2.840.113549.1.7.2
const OID_DATA = [0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x01];
const OID_SIGNED = [0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x02];

/**
 * Reconnaissance au contenu (maquette : en-têtes seulement ; l'appariement avec la clé est simulé).
 * Le fichier entier (64 Kio au plus) est examiné : une clé placée après des certificats est détectée.
 */
export function reconnaitre(octets: Uint8Array): Verdict {
  const texte = new TextDecoder("utf-8", { fatal: false }).decode(octets);
  if (/PRIVATE KEY-----/.test(texte)) return EXEMPLES[4]!.verdict;
  if (/BEGIN (NEW )?CERTIFICATE REQUEST/.test(texte)) return EXEMPLES[3]!.verdict;
  if (texte.includes("-----BEGIN PKCS7-----")) return VERDICT_CHAINE;
  if (texte.includes("-----BEGIN CERTIFICATE-----")) return VERDICT_CERT;
  if (octets[0] === 0x30) {
    // PKCS#12 (PFX) : SEQUENCE { INTEGER 3, SEQUENCE { OID data … } } : refusé, il contient une clé privée.
    const version = chercher(octets, [0x02, 0x01, 0x03], 2, 8);
    if (version >= 0 && chercher(octets, OID_DATA, version + 3, version + 12) >= 0) return EXEMPLES[8]!.verdict;
    return chercher(octets, OID_SIGNED, 0, 64) >= 0 ? VERDICT_CHAINE : EXEMPLES[2]!.verdict;
  }
  return EXEMPLES[7]!.verdict;
}

type Install = "aucune" | "en_cours" | "installe" | "retour";
const PHASES = ["Fichier revérifié par le serveur", "Installé pour Caddy", "Certificat présenté contrôlé", "Ancienne configuration effacée"];

export function MockDepot() {
  const [verdict, setVerdict] = useState<{ nom: string; v: Verdict } | null>(null);
  const [etape, setEtape] = useState<2 | 3>(2);
  const [survol, setSurvol] = useState(false);
  const [bascule, setBascule] = useState(false);
  const [echec, setEchec] = useState(false);
  const [install, setInstall] = useState<Install>("aucune");
  const [phase, setPhase] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();

  useEffect(() => {
    if (install !== "en_cours") return;
    const t = setTimeout(() => {
      if (echec && phase === 2) setInstall("retour");
      else if (phase + 1 >= PHASES.length) setInstall("installe");
      else setPhase(phase + 1);
    }, 700);
    return () => clearTimeout(t);
  }, [install, phase, echec]);

  const lire = async (f: File) => {
    if (f.size > 64 * 1024) {
      setVerdict({ nom: f.name, v: { kind: "inconnu", ok: false, titre: "Fichier trop volumineux", detail: "64 Kio au plus.", quoi: "Un certificat ou une chaîne fait quelques Kio : vérifiez le fichier." } });
      return;
    }
    setVerdict({ nom: f.name, v: reconnaitre(new Uint8Array(await f.arrayBuffer())) });
  };
  const deposer = (e: DragEvent) => {
    e.preventDefault();
    setSurvol(false);
    const f = e.dataTransfer.files[0];
    if (f) void lire(f);
  };
  const recommencer = () => { setVerdict(null); setEtape(2); setInstall("aucune"); setPhase(0); setBascule(false); };
  const v = verdict?.v;

  return (
    <MockFrame caption="suite de l'assistant, après réception du fichier de l'AD CS">
      <Etapes active={etape} />
      {etape === 2 ? (
        <section aria-labelledby={`${id}-3`} className="space-y-4 rounded-xl border hairline bg-surface p-4">
          <h3 id={`${id}-3`} className="font-display text-xl text-ink">3. Déposer le certificat reçu</h3>
          <p className="text-sm text-ink-2">Attendu : le fichier rendu par l'AD CS, <TypeBadge k="chaine" /> ou <TypeBadge k="cert" />. Le type est reconnu au contenu, pas au nom du fichier.</p>
          <div role="group" aria-label="Zone de dépôt du certificat reçu"
            onDragOver={(e) => { e.preventDefault(); setSurvol(true); }} onDragLeave={() => setSurvol(false)} onDrop={deposer}
            className={`flex flex-col items-center gap-3 rounded-lg border-2 border-dashed p-6 text-center ${survol ? "border-accent bg-accent-soft/40" : "border-control/50"}`}>
            <Upload aria-hidden className="size-6 text-ink-2" strokeWidth={1.5} />
            <p className="text-sm text-ink-2">Glissez ici le fichier reçu (un seul), ou</p>
            <button type="button" className="btn-secondary" onClick={() => input.current?.click()}><Upload aria-hidden />Choisir le fichier…</button>
            <input ref={input} type="file" accept=".p7b,.p7c,.cer,.crt,.pem,.der" className="sr-only" tabIndex={-1} aria-hidden
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void lire(f); e.target.value = ""; }} />
          </div>
          <div>
            <p className="label">Essayer avec un fichier fictif</p>
            <div className="flex flex-wrap gap-2">
              {EXEMPLES.map((x) => (
                <button key={x.nom} type="button" className="btn-secondary h-8 px-3 text-sm" onClick={() => setVerdict({ nom: x.nom, v: x.verdict })}>
                  <FileText aria-hidden />{x.nom}
                </button>
              ))}
            </div>
          </div>
          {v && verdict && (
            <div role="alert" className={`space-y-2 rounded-lg border p-3 ${v.ok ? "border-ok/50 bg-ok-soft/60" : "border-danger/50 bg-danger-soft"}`}>
              <p className="flex flex-wrap items-center gap-2 text-sm"><span className="font-mono text-ink">{verdict.nom}</span><TypeBadge k={v.kind} /></p>
              <p className="flex items-center gap-2 font-medium text-ink">
                {v.ok ? <CircleCheck aria-hidden className="size-5 text-ok" strokeWidth={1.5} /> : v.kind === "cle" ? <KeyRound aria-hidden className="size-5 text-danger" strokeWidth={1.5} /> : <CircleX aria-hidden className="size-5 text-danger" strokeWidth={1.5} />}
                {v.titre}
              </p>
              <p className="text-sm text-ink-2">{v.detail}</p>
              {v.quoi && <p className="text-sm text-ink"><strong>Que faire :</strong> {v.quoi}</p>}
              <div className="flex flex-wrap gap-2 pt-1">
                {v.ok && <button type="button" className="btn-primary" onClick={() => setEtape(3)}><ArrowRight aria-hidden />Continuer : vérifier et installer</button>}
                <button type="button" className="btn-ghost" onClick={() => setVerdict(null)}><X aria-hidden />Retirer ce fichier</button>
              </div>
            </div>
          )}
        </section>
      ) : (
        <section aria-labelledby={`${id}-4`} className="space-y-4 rounded-xl border hairline bg-surface p-4">
          <h3 id={`${id}-4`} className="font-display text-xl text-ink">4. Vérifier et installer</h3>
          <ul className="space-y-1.5 text-sm">
            {[
              <>Fichier reconnu : <TypeBadge k={v?.kind ?? "chaine"} /> ({v?.nb ?? 2} certificat{(v?.nb ?? 2) > 1 ? "s" : ""})</>,
              <>Correspond à la demande en attente (même clé, empreinte <span className="font-mono">5c:1e:…:a9</span>)</>,
              <>Noms couverts : <span className="font-mono">{SAN.join(", ")}</span></>,
              <>Usage : authentification du serveur (modèle « Serveur Web »)</>,
              <>Valable du 30 novembre 2026 au 30 novembre 2027 (365 jours)</>,
              <>Émetteur : {AC} · chaîne complète</>,
              <>Clé RSA 3072 bits · signature SHA-256</>,
            ].map((x, i) => (
              <li key={i} className="flex items-start gap-2"><CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-ok" strokeWidth={1.5} /><span>{x}</span></li>
            ))}
          </ul>
          <p className="text-sm text-ink-3">Vérifié de nouveau par le serveur avant l'installation.</p>
          <label className="flex items-start gap-2 rounded-md bg-danger-soft p-3 text-sm text-ink">
            <input type="checkbox" className="mt-0.5 size-4 accent-accent" checked={bascule} disabled={install !== "aucune"} onChange={(e) => setBascule(e.target.checked)} />
            <span><strong>Changement de mode</strong> : l'installation utilise aujourd'hui le certificat interne (autorité de Caddy). Je confirme le passage au certificat de l'AD ; il ne sera plus renouvelé automatiquement et devra être remplacé avant le 30 novembre 2027 (rappels à 30, 14 et 7 jours).</span>
          </label>
          <label className="flex items-center gap-2 text-sm text-ink-2">
            <input type="checkbox" className="size-4 accent-accent" checked={echec} disabled={install !== "aucune"} onChange={(e) => setEchec(e.target.checked)} />
            Maquette : simuler un échec au contrôle (pour voir le retour arrière)
          </label>
          {install === "aucune" && (
            <div className="flex flex-wrap items-center gap-3 border-t hairline pt-3">
              <button type="button" className="btn-primary" disabled={!bascule} onClick={() => { setPhase(0); setInstall("en_cours"); }}><ShieldCheck aria-hidden />Installer ce certificat</button>
              <button type="button" className="btn-ghost" onClick={() => setEtape(2)}><ArrowLeft aria-hidden />Revenir à l'étape 3</button>
            </div>
          )}
          {install !== "aucune" && (
            <div aria-live="polite" className="space-y-2 rounded-lg bg-surface-2 p-3">
              <ol className="space-y-1 text-sm">
                {PHASES.map((p, i) => {
                  const rate = install === "retour" && i === 2;
                  const fait = install === "installe" || i < phase || (install === "retour" && i < 2);
                  const cours = install === "en_cours" && i === phase;
                  return (
                    <li key={p} className={`flex items-center gap-2 ${fait || cours || rate ? "text-ink" : "text-ink-3"}`}>
                      {rate ? <CircleX aria-hidden className="size-4 text-danger" strokeWidth={1.5} /> : fait ? <CircleCheck aria-hidden className="size-4 text-ok" strokeWidth={1.5} />
                        : cours ? <LoaderCircle aria-hidden className="size-4 animate-spin [animation-duration:2s]" strokeWidth={1.5} /> : <Hourglass aria-hidden className="size-4" strokeWidth={1.5} />}
                      {p}
                    </li>
                  );
                })}
              </ol>
              {install === "installe" && <p role="status" className="flex items-center gap-2 font-medium text-ok"><CircleCheck aria-hidden className="size-5" strokeWidth={1.5} />Certificat installé et contrôlé. La demande et sa clé en attente sont effacées.</p>}
              {install === "retour" && <p role="status" className="flex items-center gap-2 font-medium text-danger"><TriangleAlert aria-hidden className="size-5" strokeWidth={1.5} />Échec : Caddy ne présentait pas le nouveau certificat. L'ancien est remis en service ; la demande reste en attente, vous pouvez réessayer.</p>}
              {install !== "en_cours" && <button type="button" className="btn-secondary" onClick={recommencer}><RefreshCw aria-hidden />Recommencer la maquette</button>}
            </div>
          )}
        </section>
      )}
    </MockFrame>
  );
}

// ── D · Surveillance ──
type Scenario = "ok" | "j30" | "j7" | "attente";
const FIN: Record<Scenario, string> = { ok: "2027-06-30T10:00:00Z", j30: "2026-12-22T10:00:00Z", j7: "2026-12-05T10:00:00Z", attente: "2026-12-12T10:00:00Z" };

export function MockSuivi() {
  const [sc, setSc] = useState<Scenario>("j30");
  const fin = FIN[sc];
  const debut = new Date(Date.parse(fin) - 365 * 86_400_000).toISOString();
  const j = jours(fin);
  const seuils = [30, 14, 7].map((s) => ({ s, atteint: j <= s }));
  const attente = sc === "attente";
  const fichiers: { k: Kind; nom: string; role: string; debut?: string; fin?: string; action?: ReactNode }[] = [
    { k: "cert", nom: "fullchain.pem (feuille)", role: "En service, présenté par Caddy", debut, fin },
    { k: "autorite", nom: AC, role: `Complète la chaîne ; à installer sur les postes hors domaine. Empreinte SHA-256 à comparer avec celle de l'administrateur de l'AD : ${EMPREINTE_AC}`, debut: "2021-03-01T00:00:00Z", fin: "2041-03-01T00:00:00Z",
      action: <button type="button" className="btn-ghost h-8 px-2 text-sm"><Download aria-hidden />.crt</button> },
    { k: "cle", nom: "key.pem", role: "Sur le serveur seulement, lisible par Caddy", action: <span className="inline-flex items-center gap-1 text-xs text-ink-2"><Lock aria-hidden className="size-3.5" strokeWidth={1.5} />jamais téléchargeable</span> },
    ...(attente ? [
      { k: "csr" as const, nom: CSR_NOM, role: "Demande en attente de signature par l'AD CS", action: <button type="button" className="btn-ghost h-8 px-2 text-sm"><Download aria-hidden />.csr</button> },
      { k: "cle" as const, nom: "clé de la demande", role: "Créée par le serveur, gardée par root", action: <span className="inline-flex items-center gap-1 text-xs text-ink-2"><Lock aria-hidden className="size-3.5" strokeWidth={1.5} />jamais téléchargeable</span> },
    ] : []),
  ];
  return (
    <MockFrame caption="Administration → Certificat (panneau de suivi) et tableau de bord d'un administrateur">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Segmented<Scenario> label="Situation simulée" value={sc} onChange={setSc}
          options={[{ id: "ok", label: "Tout va bien" }, { id: "j30", label: "22 jours restants" }, { id: "j7", label: "5 jours restants" }, { id: "attente", label: "Demande en attente" }]} />
      </div>
      <div className="space-y-4">
        {j <= 30 && (
          <div className={`flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm text-ink ${j <= 7 ? "border-danger/50 bg-danger-soft" : "border-accent/50 bg-accent-soft/60"}`}>
            <LayoutDashboard aria-hidden className="size-4" strokeWidth={1.5} />
            <span className="text-ink-2">Tableau de bord (administrateurs seulement) :</span>
            <span className="flex items-center gap-1 font-medium"><BellRing aria-hidden className="size-4" strokeWidth={1.5} />Le certificat HTTPS expire dans {j} jours (le {dateFr(fin)}).</span>
            {attente ? <span>Demande déjà créée : il reste à la faire signer.</span> : <button type="button" className="btn-primary h-8 px-3 text-sm"><ArrowRight aria-hidden />Renouveler</button>}
          </div>
        )}
        <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <section aria-labelledby="suivi-actuel" className="rounded-xl border hairline bg-surface p-4">
            <h3 id="suivi-actuel" className="mb-2 flex items-center gap-2 font-medium text-ink"><ShieldCheck aria-hidden className="size-5" strokeWidth={1.5} />Certificat en service</h3>
            <p className="text-sm text-ink-2">Mode : <strong className="text-ink">certificat fourni (autorité de l'AD)</strong> · <span className="font-mono">{DOMAINE}</span></p>
            <div className="mt-3"><Validite debut={debut} fin={fin} /></div>
            <p className="meta mt-2">Relevé chaque jour par le serveur · dernier relevé le 30 novembre 2026 à 06:12</p>
          </section>
          <section aria-labelledby="suivi-alertes" className="rounded-xl border hairline bg-surface p-4">
            <h3 id="suivi-alertes" className="mb-2 flex items-center gap-2 font-medium text-ink"><CalendarClock aria-hidden className="size-5" strokeWidth={1.5} />Alertes d'expiration</h3>
            <ul className="space-y-1 text-sm">
              {seuils.map(({ s, atteint }) => (
                <li key={s} className={`flex items-center gap-2 ${atteint ? "text-ink" : "text-ink-3"}`}>
                  {atteint ? <BellRing aria-hidden className="size-4" strokeWidth={1.5} /> : <Hourglass aria-hidden className="size-4" strokeWidth={1.5} />}
                  {s} jours avant la fin : {atteint ? "atteint, inscrit au journal" : "pas encore"}
                </li>
              ))}
            </ul>
            {attente ? (
              <div className="mt-3 rounded-lg bg-accent-soft/60 p-3 text-sm text-ink">
                <p className="flex items-center gap-2 font-medium"><Hourglass aria-hidden className="size-4" strokeWidth={1.5} />Demande en attente depuis 3 jours</p>
                <p className="text-ink-2">Créée le 27 novembre 2026 · expire le 27 décembre 2026 (dans 27 jours) · RSA 3072</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" className="btn-secondary h-8 px-3 text-sm"><Upload aria-hidden />Déposer le certificat reçu</button>
                  <button type="button" className="btn-ghost h-8 px-3 text-sm"><X aria-hidden />Annuler la demande</button>
                </div>
              </div>
            ) : (
              <p className="mt-3 text-sm text-ink-2">Aucune demande en attente.</p>
            )}
          </section>
        </div>
        <section aria-labelledby="suivi-fichiers" className="rounded-xl border hairline bg-surface p-4">
          <h3 id="suivi-fichiers" className="mb-2 font-medium text-ink">Fichiers sur le serveur</h3>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead className="text-ink-2">
                <tr className="border-b hairline"><th scope="col" className="py-2 pr-3 font-normal">Type</th><th scope="col" className="py-2 pr-3 font-normal">Fichier</th><th scope="col" className="py-2 pr-3 font-normal">Rôle</th><th scope="col" className="py-2 pr-3 font-normal">Validité</th><th scope="col" className="py-2 font-normal"><span className="sr-only">Action</span></th></tr>
              </thead>
              <tbody>
                {fichiers.map((f) => (
                  <tr key={f.nom} className="border-b hairline last:border-0 align-top">
                    <td className="py-2 pr-3"><TypeBadge k={f.k} /></td>
                    <td className="py-2 pr-3 font-mono text-xs text-ink">{f.nom}</td>
                    <td className="py-2 pr-3 text-ink-2">{f.role}</td>
                    <td className="py-2 pr-3">{f.debut && f.fin ? <Validite debut={f.debut} fin={f.fin} /> : <span className="text-ink-3">sans objet</span>}</td>
                    <td className="py-2">{f.action}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </MockFrame>
  );
}

// ── E · Autorité de l'entreprise enregistrée une fois ──
export function MockAutorite() {
  const [enregistree, setEnregistree] = useState(true);
  const [retrait, setRetrait] = useState(false);
  // Ajout : action explicite, avec sa propre confirmation (empreinte complète à comparer hors bande).
  const [ajout, setAjout] = useState(false);
  const [compare, setCompare] = useState(false);
  return (
    <MockFrame caption="Administration → Certificat → Autorité de l'entreprise">
      <div className="space-y-3 rounded-xl border hairline bg-surface p-4">
        <p className="text-sm text-ink-2">Enregistrée une fois, elle complète la chaîne quand l'AD CS ne rend que le certificat (<span className="font-mono">.cer</span>), et se télécharge pour les appareils hors domaine. Le serveur ne lui fait <strong className="text-ink">pas</strong> confiance pour ses propres connexions.</p>
        {enregistree ? (
          <div className="flex flex-wrap items-start gap-3 rounded-lg border hairline bg-paper/60 p-3">
            <TypeBadge k="autorite" />
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-medium text-ink">{AC}</p>
              <p className="text-ink-2">Autorité racine · RSA 4096 · empreinte SHA-256 :</p>
              <p className="break-all font-mono text-xs text-ink">{EMPREINTE_AC}</p>
              <div className="mt-1"><Validite debut="2021-03-01T00:00:00Z" fin="2041-03-01T00:00:00Z" /></div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-secondary h-8 px-3 text-sm"><Download aria-hidden />Télécharger pour les postes (.crt)</button>
              {!retrait ? (
                <button type="button" className="btn-ghost h-8 px-3 text-sm hover:text-danger" onClick={() => setRetrait(true)}><X aria-hidden />Retirer</button>
              ) : (
                <span className="flex flex-wrap items-center gap-2 rounded-md bg-danger-soft px-2 py-1 text-sm" role="alert">
                  Un certificat seul ne pourra plus être complété.
                  <button type="button" className="btn-secondary h-7 px-2 text-sm" onClick={() => { setRetrait(false); setEnregistree(false); }}><X aria-hidden />Retirer</button>
                  <button type="button" className="btn-ghost h-7 px-2 text-sm" onClick={() => setRetrait(false)}><ArrowLeft aria-hidden />Annuler</button>
                </span>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-2 rounded-lg border-2 border-dashed border-control/50 p-4 text-sm">
            <p className="text-ink">Aucune autorité enregistrée.</p>
            <p className="text-ink-2">Où la trouver : page <span className="font-mono">/certsrv</span> → « Télécharger un certificat d'autorité de certification, une chaîne de certificats ou une liste de révocation » → « Base 64 » → « Télécharger le certificat d'autorité ». Ou déposez la chaîne <span className="font-mono">.p7b</span> : l'autorité y est déjà.</p>
            {!ajout ? (
              <button type="button" className="btn-secondary" onClick={() => setAjout(true)}><Upload aria-hidden />Déposer le certificat de l'autorité</button>
            ) : (
              <div role="alert" className="space-y-2 rounded-lg border border-accent/50 bg-accent-soft/40 p-3">
                <p className="flex flex-wrap items-center gap-2 text-ink"><TypeBadge k="autorite" /><strong>{AC}</strong> · autorité (CA:TRUE, signature de certificats)</p>
                <p className="text-ink-2">Empreinte SHA-256 du fichier déposé :</p>
                <p className="break-all font-mono text-xs text-ink">{EMPREINTE_AC}</p>
                <label className="flex items-start gap-2 text-ink">
                  <input type="checkbox" className="mt-0.5 size-4 accent-accent" checked={compare} onChange={(e) => setCompare(e.target.checked)} />
                  <span>J'ai comparé cette empreinte avec celle donnée par l'administrateur de l'AD (par téléphone ou en personne) : elles sont identiques.</span>
                </label>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn-primary" disabled={!compare} onClick={() => { setEnregistree(true); setAjout(false); setCompare(false); }}><Landmark aria-hidden />Enregistrer cette autorité</button>
                  <button type="button" className="btn-ghost" onClick={() => { setAjout(false); setCompare(false); }}><X aria-hidden />Annuler</button>
                </div>
                <p className="meta">L'ajout est inscrit au journal (empreinte, sujet, auteur) et revérifié par le serveur.</p>
              </div>
            )}
          </div>
        )}
      </div>
    </MockFrame>
  );
}
