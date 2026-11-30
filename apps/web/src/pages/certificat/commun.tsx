import type { CertGenre, CertResume } from "@vaeom/shared";
import { Ban, CircleCheck, CircleX, FileBadge, FileText, Files, KeyRound, Landmark, type LucideIcon, RefreshCw, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";

/** Éléments communs de la page Certificat (ADR-008, ADR-010) : badges de type, dates, validité, lecture de fichiers. */

export const JOUR = 86_400_000;
export const date = (s: string) => new Date(s).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" });
export const jourDate = (s: string) => new Date(s).toLocaleDateString("fr-FR", { dateStyle: "long" });
export const joursRestants = (s: string, maintenant?: number) => Math.floor((Date.parse(s) - (maintenant ?? Date.now())) / JOUR);

/** Durée lisible : en heures sous 2 jours, en jours au-delà. */
export function duree(ms: number) {
  if (ms < 2 * JOUR) {
    const h = Math.max(0, Math.round(ms / 3_600_000));
    return `${h} heure${h > 1 ? "s" : ""}`;
  }
  const j = Math.floor(ms / JOUR);
  return `${j} jours`;
}

// ── Badges de type de fichier : icône + texte, jamais la couleur seule (décision du 2026-11-30) ──
export type Kind = "csr" | "cert" | "chaine" | "autorite" | "cle" | "pfx" | "inconnu";
export const KINDS: Record<Kind, { label: string; Icon: LucideIcon; tone: string }> = {
  csr: { label: "Demande (.csr) — à envoyer", Icon: FileText, tone: "bg-accent-soft text-ink border-accent/40" },
  cert: { label: "Certificat (.cer/.crt) — à déposer ici", Icon: FileBadge, tone: "bg-ok-soft text-ink border-ok/40" },
  chaine: { label: "Chaîne (.p7b) — accepté", Icon: Files, tone: "bg-ok-soft text-ink border-ok/40" },
  autorite: { label: "Autorité de l'entreprise", Icon: Landmark, tone: "bg-surface-2 text-ink border-control" },
  cle: { label: "Clé privée — ne jamais envoyer", Icon: KeyRound, tone: "bg-danger-soft text-ink border-danger/50" },
  pfx: { label: "PFX — refusé", Icon: Ban, tone: "bg-danger-soft text-ink border-danger/50" },
  inconnu: { label: "Non reconnu", Icon: Ban, tone: "bg-surface-2 text-ink-2 border-control" },
};
export const kindDe = (g: CertGenre): Kind => (g === "demande" ? "csr" : g === "certificat" ? "cert" : g);

export function TypeBadge({ k }: { k: Kind }) {
  const x = KINDS[k];
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium ${x.tone}`}>
      <x.Icon aria-hidden className="size-3.5" strokeWidth={1.5} />{x.label}
    </span>
  );
}

export function Ligne({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 border-b hairline py-2 last:border-0 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-4">
      <dt className="text-ink-2">{k}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

/**
 * Validité d'un certificat fourni (mode « fichiers ») : jours restants, mot et icône. Rouge seulement sous 30 jours,
 * toujours avec une icône et « Expire bientôt » / « Expiré » (jamais la couleur seule).
 */
export function Validite({ fin, maintenant }: { fin: string; maintenant?: number }) {
  const j = joursRestants(fin, maintenant);
  const [ton, mot, Icon] = j < 0 ? ["text-danger", "Expiré", CircleX] as const
    : j <= 30 ? ["text-danger", `Expire bientôt : ${j} jour${j > 1 ? "s" : ""} restant${j > 1 ? "s" : ""}`, TriangleAlert] as const
      : ["text-ink-2", `${j} jours restants`, CircleCheck] as const;
  return <span className={`inline-flex items-center gap-1 ${ton}`}><Icon aria-hidden className="size-4" strokeWidth={1.5} />{mot}</span>;
}

/** Mention des modes renouvelés par Caddy (local, Let's Encrypt) : aucun compte à rebours. */
export function RenouveleAuto() {
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-surface-2 px-2 py-0.5 text-xs text-ink">
      <RefreshCw aria-hidden className="size-3.5" strokeWidth={1.5} />Renouvelé automatiquement
    </span>
  );
}

/** Résumé d'un certificat (dépôt, aperçu) ; « Sujet » masqué s'il est vide (le nom est alors dans le SAN). */
export function Resume({ r, validite = true }: { r: CertResume; validite?: boolean }) {
  return (
    <dl className="text-sm">
      {r.sujet.trim() && <Ligne k="Sujet">{r.sujet}</Ligne>}
      <Ligne k="Noms couverts (SAN)">{r.san.length ? r.san.join(", ") : "aucun"}</Ligne>
      <Ligne k="Émetteur">{r.emetteur}</Ligne>
      <Ligne k="Valable">du {date(r.debut)} au {date(r.fin)}{validite && <> · <Validite fin={r.fin} /></>}</Ligne>
      <Ligne k="Empreinte SHA-256"><code className="break-all font-mono text-xs">{r.empreinte}</code></Ligne>
    </dl>
  );
}

export function Messages({ items, ton, icone }: { items: string[]; ton: string; icone: ReactNode }) {
  if (!items.length) return null;
  return (
    <ul className={`space-y-1 text-sm ${ton}`}>
      {items.map((m) => <li key={m} className="flex items-start gap-2">{icone}<span>{m}</span></li>)}
    </ul>
  );
}

/** Nom commun (CN) lu dans un sujet « CN=…, O=… ». */
export const cnDe = (sujet: string) => /(?:^|, )CN=([^,]+)/.exec(sujet)?.[1] ?? null;

/** Contenu d'un fichier en base64 (envoyé tel quel au serveur, qui le reconnaît au contenu). */
export async function enBase64(f: File) {
  const o = new Uint8Array(await f.arrayBuffer());
  let s = "";
  for (let i = 0; i < o.length; i += 0x8000) s += String.fromCharCode(...o.subarray(i, i + 0x8000));
  return { octets: o, b64: btoa(s) };
}

/** Position d'une suite d'octets entre `de` et `a` (exclu), ou -1. */
function chercher(o: Uint8Array, motif: number[], de: number, a: number) {
  for (let i = de; i < Math.min(a, o.length - motif.length + 1); i++) if (motif.every((b, j) => o[i + j] === b)) return i;
  return -1;
}
const OID_DATA = [0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x01];

/**
 * Tri préalable DANS LE NAVIGATEUR (aide seulement, le serveur refait tout) : une clé privée ou un PFX n'est JAMAIS
 * envoyé au serveur. Le fichier entier est examiné (une clé placée après des certificats est trouvée).
 */
export function triLocal(o: Uint8Array): "cle" | "pfx" | null {
  const texte = new TextDecoder("latin1").decode(o);
  if (/PRIVATE KEY-----/.test(texte)) return "cle";
  if (o[0] === 0x30) {
    const v = chercher(o, [0x02, 0x01, 0x03], 2, 8);
    if (v >= 0 && chercher(o, OID_DATA, v + 3, v + 14) >= 0) return "pfx";
    if (cleDer(o)) return "cle";
  }
  return null;
}

/** En-tête DER à `p` : étiquette, début et fin du contenu ; null si illisible ou hors des bornes. */
function tlv(o: Uint8Array, p: number, fin: number): { tag: number; c: number; f: number } | null {
  if (p + 2 > fin) return null;
  let l = o[p + 1]!;
  let c = p + 2;
  if (l & 0x80) {
    const n = l & 0x7f;
    if (n < 1 || n > 3 || c + n > fin) return null;
    l = 0;
    for (let i = 0; i < n; i++) l = l * 256 + o[c + i]!;
    c += n;
  }
  return c + l > fin ? null : { tag: o[p]!, c, f: c + l };
}

/**
 * Clé privée en DER binaire : SEQUENCE commençant par INTEGER 0 ou 1 (PKCS#8, PKCS#1, SEC1), ou SEQUENCE de deux
 * éléments { SEQUENCE { OID … }, OCTET STRING } (PKCS#8 chiffré). Un certificat ou une demande commence par une SEQUENCE.
 */
export function cleDer(o: Uint8Array): boolean {
  const s = tlv(o, 0, o.length);
  if (!s || s.tag !== 0x30 || s.f !== o.length) return false;
  const a = tlv(o, s.c, s.f);
  if (!a) return false;
  if (a.tag === 0x02 && a.f - a.c === 1 && (o[a.c] === 0 || o[a.c] === 1)) return true;
  const b = tlv(o, a.f, s.f);
  return a.tag === 0x30 && o[a.c] === 0x06 && !!b && b.tag === 0x04 && b.f === s.f;
}
