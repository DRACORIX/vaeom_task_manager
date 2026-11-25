import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { LIVE_TYPES, type LiveType } from "@vaeom/shared";
import { signalUnauthorized } from "../api";

// Temps réel : le serveur signale seulement QUOI relire (GET /api/events, Server-Sent Events) ; aucune donnée dans le flux.
// Chaque signal invalide les requêtes react-query concernées, qui se relisent par l'API (droits appliqués par le serveur).
export const LIVE_KEYS: Record<LiveType, string[][]> = {
  notifications: [["notifications"]],
  invitations: [["my-invitations"], ["my-teams"]],
  tasks: [["tasks"], ["a-decider"], ["semaine"], ["archives"]], // archives : archivage par balayage, restauration
};

/** Signal reçu → clés à invalider ; tout message inattendu est ignoré. */
export function keysFor(data: string): string[][] {
  try {
    const t = (JSON.parse(data) as { type?: unknown }).type;
    return (LIVE_TYPES as readonly unknown[]).includes(t) ? LIVE_KEYS[t as LiveType] : [];
  } catch {
    return [];
  }
}

/** Délai avant la n-ième reconnexion : 1 s, 2 s, 4 s… plafonné à 60 s, avec un peu d'aléa (pas de reconnexions synchronisées). */
export const backoff = (attempt: number) => Math.min(60_000, 1000 * 2 ** Math.min(attempt, 6)) * (0.8 + Math.random() * 0.4);

// Battement serveur toutes les 25 s : sans nouvelles pendant 70 s, la connexion est considérée comme morte.
const SILENCE_MS = 70_000;
/** Une connexion n'est « stable » (compteur de tentatives remis à zéro) qu'après 30 s de vie : sinon le délai continue de croître. */
export const STABLE_MS = 30_000;
/** Relecture complète après une reconnexion : au plus une toutes les 30 s (les suivantes sont regroupées en fin d'intervalle). */
export const REFRESH_GAP_MS = 30_000;
// Un seul flux par navigateur : l'onglet qui tient le verrou (Web Locks) le lit et relaie les signaux aux autres onglets.
const LOCK = "vaeom-temps-reel";
const CHANNEL = "vaeom-temps-reel";

type Relay = { data: string } | { all: true };

/** Découpe un flux SSE en événements (lignes « event: » et « data: », commentaires « : » ignorés) ; appelle `on` pour chacun. */
export function sseParser(on: (event: string, data: string) => void) {
  let buf = "";
  return (chunk: string) => {
    buf += chunk.replace(/\r\n?/g, "\n");
    for (let i = buf.indexOf("\n\n"); i >= 0; i = buf.indexOf("\n\n")) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      let event = "message";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (!line || line.startsWith(":")) continue;
        const c = line.indexOf(":");
        const field = c < 0 ? line : line.slice(0, c);
        const value = c < 0 ? "" : line.slice(c + 1).replace(/^ /, "");
        if (field === "event") event = value;
        else if (field === "data") data.push(value);
      }
      if (data.length) on(event, data.join("\n"));
    }
  };
}

/**
 * Abonnement temps réel, monté dans la mise en page authentifiée. Lecture par fetch (et non EventSource) pour connaître
 * le statut : 401 = session expirée → même traitement que l'API (retour à /), sans nouvel essai ; 403 → arrêt ;
 * 429/503/réseau → nouvel essai à délai croissant. Les reconnexions ne prolongent pas la session (serveur).
 */
export function useLiveEvents() {
  const qc = useQueryClient();
  useEffect(() => {
    if (typeof fetch === "undefined" || typeof TextDecoderStream === "undefined") return;
    let stopped = false;
    let current: AbortController | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    let stable: ReturnType<typeof setTimeout> | undefined;
    let pendingAll: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    let everOpened = false;
    let lastAll = Date.now(); // les données viennent d'être lues au montage
    let release: (() => void) | undefined;
    const lockWait = new AbortController();
    const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(CHANNEL) : null;
    const locks = typeof navigator !== "undefined" ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;

    const invalidate = (keys: string[][]) => {
      for (const queryKey of keys) void qc.invalidateQueries({ queryKey });
    };
    // Après une coupure, des signaux ont pu être perdus : tout ce qui peut changer est relu, au plus une fois par REFRESH_GAP_MS.
    const refreshAll = () => {
      const wait = lastAll + REFRESH_GAP_MS - Date.now();
      const run = () => {
        pendingAll = undefined;
        lastAll = Date.now();
        invalidate(Object.values(LIVE_KEYS).flat());
      };
      if (wait <= 0) run();
      else pendingAll ??= setTimeout(run, wait);
    };
    // Onglets sans flux : ils appliquent les signaux relayés par l'onglet qui lit le flux.
    if (channel) {
      channel.onmessage = (m: MessageEvent<Relay>) => {
        if (stopped || !m.data || typeof m.data !== "object") return;
        if ("all" in m.data) refreshAll();
        else if (typeof m.data.data === "string") invalidate(keysFor(m.data.data));
      };
    }

    const stop = () => {
      stopped = true;
      current?.abort();
      current = null;
      for (const t of [retry, watchdog, stable, pendingAll]) clearTimeout(t);
      release?.();
    };
    const reconnect = () => {
      current?.abort();
      current = null;
      clearTimeout(watchdog);
      clearTimeout(stable);
      if (stopped) return;
      clearTimeout(retry);
      retry = setTimeout(() => void connect(), backoff(attempt++));
    };
    const alive = () => {
      clearTimeout(watchdog);
      watchdog = setTimeout(reconnect, SILENCE_MS);
    };

    async function connect() {
      if (stopped) return;
      const ac = new AbortController();
      current = ac;
      let res: Response;
      try {
        res = await fetch("/api/events", { credentials: "same-origin", cache: "no-store", headers: { accept: "text/event-stream" }, signal: ac.signal });
      } catch {
        if (current === ac) reconnect();
        return;
      }
      if (current !== ac) return; // arrêté entre-temps
      if (res.status === 401 || res.status === 403) {
        // Session expirée (ou mot de passe à changer) : pas de nouvel essai ; 401 → même traitement que l'API.
        ac.abort();
        stop();
        if (res.status === 401) signalUnauthorized();
        return;
      }
      if (!res.ok || !res.body) {
        ac.abort();
        return reconnect(); // 429 (limite de flux du compte), 503 (instance pleine), erreur : délai croissant
      }
      if (everOpened) {
        refreshAll();
        channel?.postMessage({ all: true } satisfies Relay);
      }
      everOpened = true;
      alive();
      stable = setTimeout(() => (attempt = 0), STABLE_MS);
      const parse = sseParser((event, data) => {
        if (event !== "message") return; // « ping » : battement seulement
        invalidate(keysFor(data));
        channel?.postMessage({ data } satisfies Relay);
      });
      try {
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          alive();
          parse(value);
        }
      } catch {
        // coupure réseau, ou abandon (silence prolongé, démontage)
      }
      if (current === ac) reconnect();
    }

    // Verrou : le premier onglet lit le flux ; les autres attendent leur tour (et prennent le relais à sa fermeture).
    const hold = (afterWait: boolean) =>
      new Promise<void>((resolve) => {
        if (stopped) return resolve();
        release = resolve;
        everOpened = afterWait; // relais pris après un temps d'attente : des signaux ont pu se perdre entre deux onglets
        void connect();
      });
    if (locks && channel) {
      locks
        .request(LOCK, { ifAvailable: true }, (lock) => {
          if (lock) return hold(false);
          void locks.request(LOCK, { signal: lockWait.signal }, () => hold(true)).catch(() => {});
          return undefined;
        })
        .catch(() => {});
    } else void connect();

    return () => {
      stop();
      lockWait.abort();
      channel?.close();
    };
  }, [qc]);
}
