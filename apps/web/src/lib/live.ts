import { type Query, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { LIVE_TYPES, type LiveType } from "@vaeom/shared";
import { setPageVersion, signalUnauthorized } from "../api";

// Temps réel : le serveur signale seulement QUOI relire (GET /api/events, Server-Sent Events) ; aucune donnée dans le flux.
// Chaque signal invalide les requêtes react-query concernées, qui se relisent par l'API (droits appliqués par le serveur).
export const LIVE_KEYS: Record<LiveType, string[][]> = {
  notifications: [["notifications"]],
  invitations: [["my-invitations"], ["my-teams"]],
  // Listes de tâches, agenda (["tasks", du, au, calendrier]), tableau de bord, archives, rappels liés aux tâches, séries.
  tasks: [["tasks"], ["a-decider"], ["semaine"], ["archives"], ["reminders-due"], ["reminders-today"], ["reminders-upcoming"], ["serie"]],
  teams: [["my-teams"], ["team"], ["teams"], ["labels"], ["team-invitations"], ["task-filters"]], // membres, droits, étiquettes, invitations en attente (filtres : critères ignorés)
  absences: [["absences"]],
  shares: [["shares"]],
  calendrier: [["holidays"], ["calendar-context"], ["holiday-config"]], // jours fériés et fuseau de l'instance
  support: [["tickets"], ["ticket"]],
  compte: [["me"], ["personne"], ["profile"], ["prefs"], ["task-filters"]], // rôle, profil, photo, préférences et filtres enregistrés (ses autres appareils)
  certificat: [["certificat"]], // administrateurs : demande déposée depuis un autre onglet ou par un autre administrateur
};

/**
 * Version de la page chargée : la première connue (requête ["version"] au montage de la mise en page, ou premier
 * « hello » du flux). Un « hello » portant une autre version = mise à jour installée depuis : bandeau « Recharger ».
 */
let loadedVersion: string | null = null;
export function rememberLoadedVersion(v: string) {
  loadedVersion ??= v;
  setPageVersion(loadedVersion);
}
/** Pour les tests : oublie la version de la page. */
export function resetLoadedVersion() {
  loadedVersion = null;
  setPageVersion(null);
}
/** Échecs consécutifs (réseau, erreur serveur) au-delà desquels le temps réel est signalé indisponible. */
export const DEGRADED_AFTER = 3;
/** Deux « fin » rapprochées : la seconde reconnexion n'est plus immédiate (délai croissant). */
const FIN_GAP_MS = 10_000;

/**
 * Anti-rebond : les signaux d'une rafale (lot de 50 modifications…) sont regroupés ; les requêtes concernées ne sont
 * relues qu'une fois, LIVE_DEBOUNCE_MS après le dernier signal, et au plus tard LIVE_MAX_WAIT_MS après le premier.
 */
export const LIVE_DEBOUNCE_MS = 300;
export const LIVE_MAX_WAIT_MS = 2_000;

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
/** Fin normale du flux (rechargement de Caddy, redémarrage) : première reconnexion étalée sur 0 à 10 s (pas d'afflux). */
export const END_SPREAD_MS = 10_000;
/** 403 (mot de passe temporaire à changer…) : nouvel essai, mais espacé. */
export const FORBIDDEN_RETRY_MS = 60_000;
/** Battement de l'onglet qui lit le flux, relayé aux autres : sans battement pendant SILENCE_MS, un autre onglet reprend le verrou. */
const LEADER_BEAT_MS = 25_000;
// Un seul flux par navigateur : l'onglet qui tient le verrou (Web Locks) le lit et relaie les signaux aux autres onglets.
const LOCK = "vaeom-temps-reel";
const CHANNEL = "vaeom-temps-reel";

/**
 * Relais entre onglets : signal reçu, relecture complète, battement de l'onglet lecteur ([début de son tour, onglet]),
 * version annoncée par le serveur, état du temps réel (ko : indisponible).
 */
type Relay = { data: string } | { all: true } | { beat: [number, string] } | { hello: string } | { ko: boolean };

/** Version annoncée par « event: hello » ({"version":"…"}) ; null si le message est inattendu. */
export function versionOf(data: string): string | null {
  try {
    const v = (JSON.parse(data) as { version?: unknown }).version;
    return typeof v === "string" && v.length > 0 && v.length <= 64 ? v : null;
  } catch {
    return null;
  }
}

/** État du temps réel montré par la mise en page : nouvelle version installée, temps réel indisponible. */
export type LiveStatus = { newVersion: string | null; degraded: boolean };

/** Découpe un flux SSE en événements (lignes « event: » et « data: », commentaires « : » ignorés) ; appelle `on` pour chacun. */
export function sseParser(on: (event: string, data: string) => void) {
  let buf = "";
  let cr = false; // « \r » en fin de morceau : peut-être la moitié d'un « \r\n » coupé entre deux morceaux
  return (chunk: string) => {
    let text = (cr ? "\r" : "") + chunk;
    cr = text.endsWith("\r");
    if (cr) text = text.slice(0, -1);
    buf += text.replace(/\r\n?/g, "\n");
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

/** Battement a plus récent que b : début de tour plus tardif, puis identifiant d'onglet (départage). */
const newer = (a: [number, string], b: [number, string]) => a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]);

/**
 * Abonnement temps réel, monté dans la mise en page authentifiée. Lecture par fetch (et non EventSource) pour connaître
 * le statut : 401 = session expirée → même traitement que l'API (retour à /), sans nouvel essai ; 403 → nouvel essai
 * espacé (60 s) ; 429/503/réseau → nouvel essai à délai croissant. Les reconnexions ne prolongent pas la session.
 * Un seul flux par navigateur (verrou Web Locks + BroadcastChannel) : l'onglet lecteur relaie signaux et battement ; il
 * rend le verrou quand il est gelé ou caché en cache (freeze, pagehide) et le redemande au retour (resume, pageshow) ;
 * un onglet lecteur qui ne bat plus depuis 70 s se fait reprendre le verrou (steal) par un autre.
 * Onglet caché : les requêtes signalées sont marquées périmées sans être relues, puis relues à son retour au premier plan.
 * « event: fin » (fermeture voulue par le serveur) : nouvel essai immédiat. « event: hello » : version du serveur, comparée
 * à celle de la page (newVersion). 429, 503 ou trois échecs de suite : degraded (indicateur), jusqu'au prochain flux ouvert.
 */
export function useLiveEvents(): LiveStatus {
  const qc = useQueryClient();
  const [newVersion, setNewVersion] = useState<string | null>(null);
  const [degraded, setDegraded] = useState(false);
  useEffect(() => {
    if (typeof fetch === "undefined" || typeof TextDecoderStream === "undefined") return;
    let stopped = false; // démonté, ou session expirée
    let hidden = false; // onglet gelé ou mis en cache : il ne lit pas le flux
    let leading = false; // cet onglet lit le flux
    let tour: [number, string] = [0, ""];
    const tabId = Math.random().toString(36).slice(2);
    let current: AbortController | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    let stable: ReturnType<typeof setTimeout> | undefined;
    let pendingAll: ReturnType<typeof setTimeout> | undefined;
    let followWatch: ReturnType<typeof setTimeout> | undefined;
    let beatTimer: ReturnType<typeof setInterval> | undefined;
    let attempt = 0;
    let everOpened = false;
    let lastFin = 0;
    let lastAll = Date.now(); // les données viennent d'être lues au montage
    let release: (() => void) | undefined;
    let lockWait = new AbortController();
    const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(CHANNEL) : null;
    const locks = channel && typeof navigator !== "undefined" ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
    const post = (m: Relay) => channel?.postMessage(m);

    const visible = () => typeof document === "undefined" || document.visibilityState === "visible";
    /**
     * Invalide ces requêtes. Onglet caché : marquées périmées seulement (refetchType "none"), relues à son retour au
     * premier plan. `since` (clé → heure de son dernier signal) : une requête relue depuis ce signal (l'auteur d'une
     * modification relit déjà après sa propre écriture) n'est pas relue une seconde fois.
     */
    const invalidate = (keys: string[][], since?: Map<string, number>) => {
      const hiddenTab = !visible();
      for (const queryKey of keys) {
        const at = since?.get(JSON.stringify(queryKey));
        void qc.invalidateQueries({
          queryKey,
          ...(at !== undefined ? { predicate: (q: Query) => q.state.dataUpdatedAt < at } : {}),
          ...(hiddenTab ? { refetchType: "none" as const } : {}),
        });
      }
    };
    // Retour au premier plan : seules les requêtes affichées et invalidées pendant l'absence sont relues.
    const onVisible = () => {
      if (!stopped && visible()) void qc.refetchQueries({ type: "active", predicate: (q) => q.state.isInvalidated });
    };
    // Signaux reçus (flux ou relais d'un autre onglet) : regroupés par clé, relus une fois la rafale passée.
    const queued = new Map<string, { key: string[]; at: number }>();
    let flushTimer: ReturnType<typeof setTimeout> | undefined;
    let firstQueued = 0;
    const flushQueued = () => {
      clearTimeout(flushTimer);
      flushTimer = undefined;
      const entries = [...queued.entries()];
      queued.clear();
      if (!stopped) invalidate(entries.map(([, e]) => e.key), new Map(entries.map(([k, e]) => [k, e.at])));
    };
    const signal = (keys: string[][]) => {
      if (!keys.length) return;
      const t = Date.now();
      if (!queued.size) firstQueued = t;
      for (const k of keys) queued.set(JSON.stringify(k), { key: k, at: t });
      clearTimeout(flushTimer);
      flushTimer = setTimeout(flushQueued, Math.max(0, Math.min(LIVE_DEBOUNCE_MS, firstQueued + LIVE_MAX_WAIT_MS - Date.now())));
    };
    // Version annoncée par le serveur : différente de celle de la page chargée → bandeau « Nouvelle version installée ».
    const hello = (v: string) => {
      if (loadedVersion === null) rememberLoadedVersion(v);
      else if (v !== loadedVersion) setNewVersion(v);
    };
    // Temps réel indisponible (429, 503, échecs répétés) : indicateur discret, relayé aux autres onglets.
    let ko = false;
    let failures = 0;
    const setKo = (v: boolean) => {
      if (v === ko) return;
      ko = v;
      setDegraded(v);
      post({ ko: v });
    };
    // Après une coupure, des signaux ont pu être perdus : tout ce qui peut changer est relu, au plus une fois par REFRESH_GAP_MS.
    const refreshAll = () => {
      const wait = lastAll + REFRESH_GAP_MS - Date.now();
      const run = () => {
        pendingAll = undefined;
        lastAll = Date.now();
        invalidate([...Object.values(LIVE_KEYS).flat(), ["version"]]); // version : une mise à jour a pu avoir lieu pendant la coupure
      };
      if (wait <= 0) run();
      else pendingAll ??= setTimeout(run, wait);
    };

    // ── Lecture du flux (onglet lecteur, ou chaque onglet sans Web Locks) ──
    const halt = () => {
      current?.abort();
      current = null;
      for (const t of [retry, watchdog, stable]) clearTimeout(t);
    };
    const reconnect = (delay = backoff(attempt++)) => {
      halt();
      if (stopped || !leading) return;
      retry = setTimeout(() => void connect(), delay);
    };
    const alive = () => {
      clearTimeout(watchdog);
      watchdog = setTimeout(reconnect, SILENCE_MS);
    };
    async function connect() {
      if (stopped || !leading) return;
      const ac = new AbortController();
      current = ac;
      let res: Response;
      try {
        res = await fetch("/api/events", { credentials: "same-origin", cache: "no-store", headers: { accept: "text/event-stream" }, signal: ac.signal });
      } catch {
        if (current === ac) {
          if (++failures >= DEGRADED_AFTER) setKo(true);
          reconnect();
        }
        return;
      }
      if (current !== ac) return; // arrêté entre-temps
      if (res.status === 401) {
        // Session expirée : pas de nouvel essai ; même traitement que l'API (retour à la page de connexion).
        ac.abort();
        stop();
        signalUnauthorized();
        return;
      }
      if (res.status === 403) return reconnect(FORBIDDEN_RETRY_MS);
      if (!res.ok || !res.body) {
        // 429 (limite du compte), 503 (instance pleine) : indisponible aussitôt ; autre erreur : après plusieurs échecs.
        if (res.status === 429 || res.status === 503 || ++failures >= DEGRADED_AFTER) setKo(true);
        return reconnect(); // délai croissant
      }
      failures = 0;
      setKo(false);
      if (everOpened) {
        refreshAll();
        post({ all: true });
      }
      everOpened = true;
      alive();
      stable = setTimeout(() => (attempt = 0), STABLE_MS);
      let fin = false; // le serveur a fermé exprès (déconnexion, compte désactivé, session invalide)
      const parse = sseParser((event, data) => {
        if (event === "hello") {
          const v = versionOf(data);
          if (v) {
            hello(v);
            post({ hello: v });
          }
          return;
        }
        if (event === "fin") {
          fin = true;
          return;
        }
        if (event !== "message") return; // « ping » : battement seulement
        signal(keysFor(data));
        post({ data });
      });
      let ended = false;
      try {
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          alive();
          parse(value);
        }
        ended = true;
      } catch {
        // coupure réseau, ou abandon (silence prolongé, démontage)
      }
      if (current !== ac) return;
      // Fin voulue par le serveur (« event: fin ») : nouvel essai immédiat, qui mène à la page de connexion (401) ou
      // reprend avec la nouvelle session du navigateur ; deux fins rapprochées : délai croissant (pas de boucle).
      if (fin) {
        const t = Date.now();
        const quick = t - lastFin > FIN_GAP_MS;
        lastFin = t;
        reconnect(quick ? 0 : undefined);
        return;
      }
      // Fin normale (Caddy rechargé, serveur redémarré) d'une connexion stable : tous les navigateurs se reconnectent en même
      // temps ; la première reconnexion est étalée sur 0 à 10 s.
      if (ended && attempt === 0) {
        attempt = 1;
        reconnect(Math.random() * END_SPREAD_MS);
      } else reconnect();
    }

    // ── Un seul lecteur par navigateur ──
    const watchLeader = () => {
      clearTimeout(followWatch);
      if (!stopped && !hidden && !leading && locks) followWatch = setTimeout(steal, SILENCE_MS);
    };
    const lead = (afterWait: boolean) =>
      new Promise<void>((resolve) => {
        if (stopped || hidden || leading) return resolve();
        clearTimeout(followWatch);
        release = () => {
          release = undefined;
          resolve();
        };
        leading = true;
        tour = [Date.now(), tabId];
        everOpened = afterWait; // relais pris après une attente : des signaux ont pu se perdre entre deux onglets
        const beat = () => post({ beat: tour });
        beat();
        beatTimer = setInterval(beat, LEADER_BEAT_MS);
        void connect();
      });
    const resign = () => {
      leading = false;
      clearInterval(beatTimer);
      halt();
      release?.();
    };
    const follow = () => {
      if (stopped || hidden || !locks) return;
      lockWait = new AbortController();
      watchLeader();
      locks.request(LOCK, { signal: lockWait.signal }, () => lead(true)).catch(() => {});
    };
    // Onglet lecteur muet depuis SILENCE_MS (gelé sans avoir rendu le verrou) : le verrou lui est repris.
    const steal = () => {
      if (stopped || hidden || leading || !locks) return;
      lockWait.abort();
      locks.request(LOCK, { steal: true }, () => lead(true)).catch(() => {});
    };
    const start = () => {
      if (!locks) {
        leading = true; // sans Web Locks ni BroadcastChannel : un flux par onglet
        void connect();
        return;
      }
      locks.request(LOCK, { ifAvailable: true }, (lock) => (lock ? lead(false) : (follow(), undefined))).catch(() => {});
    };

    if (channel) {
      channel.onmessage = (m: MessageEvent<Relay>) => {
        const d = m.data;
        if (stopped || hidden || !d || typeof d !== "object") return;
        if ("beat" in d) {
          // Deux lecteurs (l'ancien, dégelé après s'être fait reprendre le verrou) : le plus ancien tour cède sa place.
          if (leading && Array.isArray(d.beat) && newer(d.beat, tour)) {
            resign();
            follow();
          } else if (!leading) watchLeader();
          return;
        }
        if (!leading) watchLeader();
        if ("all" in d) refreshAll();
        else if ("hello" in d) {
          if (typeof d.hello === "string") hello(d.hello);
        } else if ("ko" in d) {
          if (!leading && typeof d.ko === "boolean") {
            ko = d.ko;
            setDegraded(d.ko);
          }
        } else if (typeof d.data === "string") signal(keysFor(d.data));
      };
    }

    function stop() {
      stopped = true;
      resign();
      lockWait.abort();
      for (const t of [pendingAll, followWatch, flushTimer]) clearTimeout(t);
      queued.clear();
    }
    // Onglet gelé (freeze) ou mis en cache (pagehide) : il rend le verrou ; au retour, il le redemande et relit tout.
    const hide = () => {
      if (hidden || stopped || !locks) return;
      hidden = true;
      clearTimeout(followWatch);
      lockWait.abort();
      resign();
    };
    const show = () => {
      if (!hidden || stopped) return;
      hidden = false;
      refreshAll();
      start();
    };
    document.addEventListener("freeze", hide);
    document.addEventListener("resume", show);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    document.addEventListener("visibilitychange", onVisible);

    start();
    return () => {
      document.removeEventListener("freeze", hide);
      document.removeEventListener("resume", show);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
      document.removeEventListener("visibilitychange", onVisible);
      stop();
      channel?.close();
    };
  }, [qc]);
  return { newVersion, degraded };
}
