import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { LIVE_TYPES, type LiveType } from "@vaeom/shared";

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

/** Un seul abonnement par onglet, monté dans la mise en page authentifiée. */
export function useLiveEvents() {
  const qc = useQueryClient();
  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    let stopped = false;
    let everOpened = false;

    const invalidate = (keys: string[][]) => {
      for (const queryKey of keys) void qc.invalidateQueries({ queryKey });
    };
    const alive = () => {
      clearTimeout(watchdog);
      watchdog = setTimeout(reconnect, SILENCE_MS);
    };
    function reconnect() {
      es?.close();
      es = null;
      clearTimeout(watchdog);
      if (stopped) return;
      clearTimeout(retry);
      retry = setTimeout(connect, backoff(attempt++));
    }
    function connect() {
      if (stopped) return;
      es = new EventSource("/api/events");
      es.onopen = () => {
        // Après une coupure, des signaux ont pu être perdus : tout ce qui peut changer est relu.
        if (everOpened) invalidate(Object.values(LIVE_KEYS).flat());
        everOpened = true;
        attempt = 0;
        alive();
      };
      es.onmessage = (m: MessageEvent<string>) => {
        alive();
        invalidate(keysFor(m.data));
      };
      es.addEventListener("ping", alive);
      // Erreur (réseau, session expirée, limite atteinte) : on ferme et on réessaie nous-mêmes, avec un délai croissant.
      es.onerror = reconnect;
    }

    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      clearTimeout(watchdog);
      es?.close();
    };
  }, [qc]);
}
