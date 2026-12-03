import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, KeyRound, LogOut, Monitor, RefreshCw, ShieldCheck, ShieldOff, Smartphone, X } from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";
import { api, type SessionInfo } from "../api";
import { qrPath } from "../lib/qr";
import { CopyButton } from "./CopyButton";
import { ErrorText, Field } from "./Form";

/** Codes de secours : affichés une seule fois (le serveur n'en garde que l'empreinte). */
function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  return (
    <div role="status" className="space-y-3 rounded-lg border-l-4 border-l-accent bg-field p-3">
      <p className="font-medium">Vos 10 codes de secours</p>
      <p className="text-sm text-ink-2">Chacun sert une seule fois, si vous n'avez plus votre téléphone. Notez-les dans un gestionnaire de mots de passe ou imprimez-les : ils ne seront plus affichés.</p>
      <ul className="grid gap-1 font-mono text-sm tabular-nums sm:grid-cols-2">
        {codes.map((c) => <li key={c}>{c}</li>)}
      </ul>
      <div className="flex flex-wrap gap-2">
        <CopyButton text={codes.join("\n")} label="Copier les codes" />
        <button type="button" className="btn-primary" onClick={onDone}><Check aria-hidden />J'ai noté mes codes</button>
      </div>
    </div>
  );
}

/** QR code de l'adresse otpauth://, calculé dans le navigateur (aucun service tiers). */
function QrCode({ uri }: { uri: string }) {
  const qr = useMemo(() => qrPath(uri), [uri]);
  return (
    <svg viewBox={`0 0 ${qr.side} ${qr.side}`} className="size-48 shrink-0 rounded-md border hairline" role="img" aria-label="QR code à scanner avec l'application d'authentification" shapeRendering="crispEdges">
      <rect width={qr.side} height={qr.side} fill="#ffffff" />
      <path d={qr.d} fill="#000000" />
    </svg>
  );
}

/** Double authentification facultative : activer (mot de passe, QR code, premier code), renouveler les codes, désactiver. */
export function SecurityCard() {
  const qc = useQueryClient();
  const sec = useQuery({ queryKey: ["securite"], queryFn: api.accountSecurity });
  const [step, setStep] = useState<"" | "mdp" | "scan" | "codes" | "desactiver" | "renouveler">("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const reset = () => {
    setStep("");
    setPassword("");
    setCode("");
    setSetup(null);
  };
  const refresh = () => qc.invalidateQueries({ queryKey: ["securite"] });
  const prepare = useMutation({ mutationFn: api.totpPrepare, onSuccess: (r) => { setSetup(r); setPassword(""); setStep("scan"); } });
  const enable = useMutation({ mutationFn: api.totpEnable, onSuccess: (r) => { setCodes(r.recoveryCodes); setSetup(null); setCode(""); setStep("codes"); refresh(); } });
  const disable = useMutation({ mutationFn: api.totpDisable, onSuccess: () => { reset(); refresh(); } });
  const renew = useMutation({ mutationFn: api.totpNewCodes, onSuccess: (r) => { setCodes(r.recoveryCodes); setPassword(""); setCode(""); setStep("codes"); refresh(); } });
  const err = prepare.error ?? enable.error ?? disable.error ?? renew.error;
  const clearErrors = () => [prepare, enable, disable, renew].forEach((m) => m.reset());
  const go = (s: typeof step) => { clearErrors(); setStep(s); };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (step === "mdp" && password) prepare.mutate(password);
    else if (step === "scan" && code.trim()) enable.mutate(code.trim());
    else if (step === "desactiver" && password && code.trim()) disable.mutate({ password, code: code.trim() });
    else if (step === "renouveler" && password && code.trim()) renew.mutate({ password, code: code.trim() });
  };
  const on = !!sec.data?.totp;
  const cancel = <button type="button" className="btn-ghost" onClick={() => { clearErrors(); reset(); }}><X aria-hidden />Annuler</button>;

  return (
    <section className="card space-y-4" aria-labelledby="h-2fa">
      <h2 id="h-2fa" className="flex items-center gap-2"><Smartphone aria-hidden className="size-5 text-ink-2" strokeWidth={1.5} />Double authentification</h2>
      <ErrorText error={sec.error} />
      {step === "codes" ? (
        <RecoveryCodes codes={codes} onDone={() => { setCodes([]); reset(); }} />
      ) : (
        <>
          <p className="text-sm text-ink-2">
            {on
              ? `Active : à chaque connexion, un code de votre application d'authentification vous est demandé. Codes de secours restants : ${sec.data?.recoveryLeft ?? 0}.`
              : "Facultative et recommandée : à la connexion, en plus du mot de passe, un code à 6 chiffres affiché par une application d'authentification (Aegis, FreeOTP, Google Authenticator, Microsoft Authenticator…)."}
          </p>
          {step === "" && (
            <div className="flex flex-wrap gap-2">
              {on ? (
                <>
                  <button type="button" className="btn-secondary" onClick={() => go("renouveler")}><RefreshCw aria-hidden />Nouveaux codes de secours</button>
                  <button type="button" className="btn-ghost hover:text-danger" onClick={() => go("desactiver")}><ShieldOff aria-hidden />Désactiver</button>
                </>
              ) : (
                <button type="button" className="btn-primary" disabled={!sec.data} onClick={() => go("mdp")}><ShieldCheck aria-hidden />Activer</button>
              )}
            </div>
          )}
          {step !== "" && (
            <form className="space-y-4" onSubmit={submit} noValidate>
              {step === "mdp" && (
                <Field label="Mot de passe actuel" type="password" autoComplete="current-password" required maxLength={128} autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
              )}
              {step === "scan" && setup && (
                <div className="space-y-3">
                  <p className="text-sm text-ink-2">1. Dans l'application d'authentification, ajoutez un compte en scannant ce QR code.</p>
                  <div className="flex flex-wrap items-start gap-4">
                    <QrCode uri={setup.uri} />
                    <div className="min-w-0 space-y-2 text-sm">
                      <p className="text-ink-2">Impossible de scanner ? Saisissez cette clé dans l'application (type « basé sur le temps ») :</p>
                      <p className="font-mono break-all text-ink">{setup.secret.match(/.{1,4}/g)!.join(" ")}</p>
                      <CopyButton text={setup.secret} label="Copier la clé" className="btn-ghost h-8 px-2 text-sm" />
                      <p><a className="text-accent underline-offset-4 hover:underline" href={setup.uri}>Ouvrir dans l'application (sur ce téléphone)</a></p>
                    </div>
                  </div>
                  <p className="text-sm text-ink-2">2. Saisissez le code à 6 chiffres qu'elle affiche.</p>
                  <Field label="Code de vérification" autoComplete="one-time-code" inputMode="numeric" required maxLength={10} value={code} onChange={(e) => setCode(e.target.value)} />
                </div>
              )}
              {(step === "desactiver" || step === "renouveler") && (
                <>
                  <p className="text-sm text-ink-2">{step === "desactiver" ? "Pour désactiver la double authentification" : "Pour remplacer vos codes de secours (les anciens ne marcheront plus)"}, confirmez avec votre mot de passe et un code (de l'application ou de secours).</p>
                  <Field label="Mot de passe actuel" type="password" autoComplete="current-password" required maxLength={128} autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
                  <Field label="Code" autoComplete="one-time-code" required maxLength={40} value={code} onChange={(e) => setCode(e.target.value)} />
                </>
              )}
              <ErrorText error={err} />
              <div className="flex flex-wrap gap-2">
                {step === "mdp" && <button className="btn-primary" disabled={!password || prepare.isPending}><KeyRound aria-hidden />Continuer</button>}
                {step === "scan" && <button className="btn-primary" disabled={!code.trim() || enable.isPending}><ShieldCheck aria-hidden />Activer</button>}
                {step === "desactiver" && <button className="btn-danger" disabled={!password || !code.trim() || disable.isPending}><ShieldOff aria-hidden />Désactiver</button>}
                {step === "renouveler" && <button className="btn-primary" disabled={!password || !code.trim() || renew.isPending}><RefreshCw aria-hidden />Remplacer les codes</button>}
                {cancel}
              </div>
            </form>
          )}
        </>
      )}
    </section>
  );
}

/** Navigateur et système lisibles, déduits de l'en-tête User-Agent (indicatif : il est déclaré par le navigateur). */
export function describeAgent(ua: string): string {
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /OPR\//.test(ua) ? "Opera" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  const os = /Windows/.test(ua) ? "Windows" : /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  return [browser, os].filter(Boolean).join(" sur ") || "Navigateur inconnu";
}

const when = (iso: string) => new Date(iso).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" });

/** Sessions actives : voir où l'on est connecté, fermer une session ou toutes les autres. */
export function SessionsCard() {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["sessions"], queryFn: api.sessions });
  const [ask, setAsk] = useState<string | null>(null); // ref à confirmer, ou « autres »
  const done = () => { setAsk(null); qc.invalidateQueries({ queryKey: ["sessions"] }); };
  const close = useMutation({ mutationFn: api.closeSession, onSuccess: done });
  const others = useMutation({ mutationFn: api.closeOtherSessions, onSuccess: done });
  const rows = list.data ?? [];
  const confirmBox = (label: string, onYes: () => void, pending: boolean) => (
    <span role="group" aria-label={label} className="pop inline-flex flex-wrap items-center gap-1.5 rounded-lg bg-danger-soft p-1 pl-2 text-sm text-ink">
      {label} ?
      <button type="button" className="btn-danger h-7 px-2 text-xs" disabled={pending} onClick={onYes}><LogOut aria-hidden />Fermer</button>
      <button type="button" className="btn-ghost h-7 px-2 text-xs" onClick={() => setAsk(null)}><X aria-hidden />Annuler</button>
    </span>
  );
  return (
    <section className="card space-y-4" aria-labelledby="h-sessions">
      <h2 id="h-sessions" className="flex items-center gap-2"><Monitor aria-hidden className="size-5 text-ink-2" strokeWidth={1.5} />Sessions actives</h2>
      <p className="text-sm text-ink-2">Appareils connectés à votre compte. Une session que vous ne reconnaissez pas : fermez-la, puis changez votre mot de passe.</p>
      <ErrorText error={list.error ?? close.error ?? others.error} />
      <ul className="divide-y hairline">
        {rows.map((s: SessionInfo) => (
          <li key={s.ref} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
            <span className="min-w-0">
              <span className="flex items-center gap-2 font-medium">
                {describeAgent(s.userAgent)}
                {s.current && <span className="rounded bg-accent-soft px-1.5 text-sm font-normal text-ink">cette session</span>}
              </span>
              <span className="block text-sm text-ink-3">Adresse {s.ip ?? "inconnue"} · dernière activité {when(s.lastSeenAt)} · ouverte {when(s.createdAt)}</span>
            </span>
            {!s.current && (ask === s.ref
              ? confirmBox("Fermer cette session", () => close.mutate(s.ref), close.isPending)
              : <button type="button" className="btn-ghost h-8 px-2 text-sm" onClick={() => setAsk(s.ref)}><LogOut aria-hidden />Fermer</button>)}
          </li>
        ))}
        {list.isLoading && <li className="py-2.5 text-sm text-ink-3">Chargement…</li>}
      </ul>
      {rows.length > 1 && (ask === "autres"
        ? confirmBox("Fermer toutes les autres sessions", () => others.mutate(), others.isPending)
        : <button type="button" className="btn-secondary" onClick={() => setAsk("autres")}><LogOut aria-hidden />Fermer toutes les autres sessions</button>)}
    </section>
  );
}
