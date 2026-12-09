import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { onUnauthorized } from "../src/api";
import { END_SPREAD_MS, FORBIDDEN_RETRY_MS, LIVE_DEBOUNCE_MS, LIVE_KEYS, LIVE_MAX_WAIT_MS, REFRESH_GAP_MS, STABLE_MS, backoff, keysFor, rememberLoadedVersion, resetLoadedVersion, sseParser, useLiveEvents, versionOf } from "../src/lib/live";

/** Réponse de GET /api/events pilotée par le test : statut, puis morceaux du flux SSE. */
class FakeStream {
  controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  res: Response;
  aborted = false;
  constructor(status = 200) {
    const body = status === 200 ? new ReadableStream<Uint8Array>({ start: (c) => void (this.controller = c) }) : null;
    this.res = new Response(body, { status });
  }
  send(s: string) {
    this.controller!.enqueue(new TextEncoder().encode(s));
  }
  /** Fin normale du flux (serveur arrêté proprement, Caddy rechargé). */
  end() {
    this.controller!.close();
  }
  /** Coupure réseau. */
  fail() {
    this.controller!.error(new Error("coupure"));
  }
}

let streams: FakeStream[] = [];
let planned: number[] = [];
function stubFetch() {
  const f = vi.fn((url: string, init: RequestInit) => {
    const s = new FakeStream(planned.shift() ?? 200);
    streams.push(s);
    init.signal?.addEventListener("abort", () => {
      s.aborted = true;
      try {
        s.controller?.error(new Error("abandon"));
      } catch {
        // flux déjà fermé
      }
    });
    expect(url).toBe("/api/events");
    return Promise.resolve(s.res);
  });
  vi.stubGlobal("fetch", f);
  return f;
}

/** BroadcastChannel et Web Locks simulés (plusieurs « onglets » dans le même test), avec reprise forcée (steal). */
function stubBrowser() {
  type Ch = { name: string; onmessage: ((m: { data: unknown }) => void) | null };
  const channels = new Set<Ch>();
  class FakeBC implements Ch {
    onmessage: ((m: { data: unknown }) => void) | null = null;
    constructor(public name: string) {
      channels.add(this);
    }
    postMessage(data: unknown) {
      for (const c of channels) if (c !== this && c.name === this.name) c.onmessage?.({ data: structuredClone(data) });
    }
    close() {
      channels.delete(this);
    }
  }
  let holder: object | null = null;
  const waiting: (() => void)[] = [];
  const locks = {
    request: (_n: string, opts: { ifAvailable?: boolean; steal?: boolean; signal?: AbortSignal }, cb: (l: unknown) => Promise<void> | undefined) => {
      const run = () => {
        const me = {};
        holder = me;
        return Promise.resolve(cb({})).finally(() => {
          if (holder !== me) return; // verrou repris entre-temps
          holder = null;
          waiting.shift()?.();
        });
      };
      if (!holder || opts.steal) return run();
      if (opts.ifAvailable) return Promise.resolve(cb(null));
      return new Promise<void>((resolve, reject) => {
        const go = () => void run().then(resolve);
        waiting.push(go);
        opts.signal?.addEventListener("abort", () => {
          const i = waiting.indexOf(go);
          if (i >= 0) waiting.splice(i, 1);
          reject(new DOMException("abandon", "AbortError"));
        });
      });
    },
  };
  vi.stubGlobal("BroadcastChannel", FakeBC);
  vi.stubGlobal("navigator", { ...navigator, locks });
  return { locks, FakeBC };
}

function Harness() {
  useLiveEvents();
  return null;
}
const mounted: { unmount: () => void }[] = [];
const mount = (qc = new QueryClient()) => {
  const view = render(<QueryClientProvider client={qc}><Harness /></QueryClientProvider>);
  mounted.push(view);
  return { qc, view };
};
const flush = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const ALL = Object.values(LIVE_KEYS).flat().length + 1; // + ["version"] (mise à jour pendant la coupure)
/** Laisse passer le temps, le serveur battant toutes les 25 s sur le dernier flux ouvert. */
async function withPings(ms: number) {
  for (let t = 0; t < ms; t += 25_000) {
    await flush(25_000);
    streams.at(-1)?.send("event: ping\ndata: {}\n\n");
  }
  await flush();
}

afterEach(() => {
  // Aucun abonnement ne survit à son test (ses minuteries appelleraient le fetch simulé du test suivant).
  for (const v of mounted.splice(0)) {
    try {
      v.unmount();
    } catch {
      // déjà démonté par le test
    }
  }
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  streams = [];
  planned = [];
});

describe("temps réel côté navigateur", () => {
  it("signal → requêtes à relire ; tout message inattendu est ignoré", () => {
    expect(keysFor('{"type":"notifications"}')).toEqual([["notifications"]]);
    expect(keysFor('{"type":"invitations"}')).toEqual(LIVE_KEYS.invitations);
    expect(keysFor('{"type":"tasks"}')).toContainEqual(["tasks"]);
    expect(keysFor('{"type":"tasks"}')).toContainEqual(["archives"]); // archivage, restauration (v0.16.0)
    expect(keysFor('{"type":"teams"}')).toEqual(expect.arrayContaining([["my-teams"], ["team"], ["labels"]])); // membres, droits, étiquettes
    expect(keysFor('{"type":"absences"}')).toEqual([["absences"]]);
    for (const junk of ["", "x", "{}", '{"type":"__proto__"}', '{"type":"constructor"}', "null", '"tasks"']) expect(keysFor(junk)).toEqual([]);
  });

  it("délai de reconnexion croissant, plafonné à une minute", () => {
    expect(backoff(0)).toBeLessThanOrEqual(1200);
    expect(backoff(3)).toBeGreaterThanOrEqual(6400);
    expect(backoff(50)).toBeLessThanOrEqual(72_000);
    expect(backoff(50)).toBeGreaterThanOrEqual(48_000);
  });

  it("lecture du flux SSE : événements coupés en morceaux, commentaires, battement, CRLF coupé entre deux morceaux", () => {
    const got: [string, string][] = [];
    const feed = sseParser((e, d) => got.push([e, d]));
    feed(": connecte\n\nda");
    feed('ta: {"type":"tasks"}\n');
    feed("\nevent: ping\r\ndata: {}\r\n\r\n");
    feed("data: a\ndata: b\n\n: rien\n\n");
    // « \r » en fin de morceau, « \n » au début du suivant : une seule fin de ligne, pas une ligne vide (fin d'événement).
    feed("data: x\r");
    feed("\ndata: y\r");
    feed("\n\r");
    feed("\n");
    expect(got).toEqual([["message", '{"type":"tasks"}'], ["ping", "{}"], ["message", "a\nb"], ["message", "x\ny"]]);
  });

  it("un flux ; signaux → requêtes relues ; coupure → reconnexion à délai croissant ; fermé au démontage", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("BroadcastChannel", undefined); // un flux par onglet (sans relais)
    const f = stubFetch();
    const { qc, view } = mount();
    const spy = vi.spyOn(qc, "invalidateQueries");
    await flush();
    expect(f).toHaveBeenCalledTimes(1);
    streams[0]!.send(': connecte\n\ndata: {"type":"notifications"}\n\n');
    await flush(LIVE_DEBOUNCE_MS);
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ["notifications"] }));
    streams[0]!.fail(); // coupure
    await flush();
    expect(f).toHaveBeenCalledTimes(1); // pas de reconnexion immédiate
    await flush(1300);
    expect(f).toHaveBeenCalledTimes(2);
    // Silence prolongé (plus de battement) : connexion abandonnée puis rouverte.
    await flush(71_000);
    expect(streams[1]!.aborted).toBe(true);
    await flush(60_000);
    expect(f).toHaveBeenCalledTimes(3);
    view.unmount();
    expect(streams[2]!.aborted).toBe(true);
    await flush(600_000);
    expect(f).toHaveBeenCalledTimes(3);
  });

  it("anti-rebond : une rafale de 50 signaux = une relecture par requête ; un flot continu est relu au plus tard après 2 s", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("BroadcastChannel", undefined);
    stubFetch();
    const { qc } = mount();
    const spy = vi.spyOn(qc, "invalidateQueries");
    await flush();
    for (let i = 0; i < 50; i++) streams[0]!.send(i % 2 ? 'data: {"type":"tasks"}\n\n' : 'data: {"type":"absences"}\n\n');
    await flush(LIVE_DEBOUNCE_MS - 50);
    expect(spy).not.toHaveBeenCalled();
    await flush(100);
    expect(spy).toHaveBeenCalledTimes(LIVE_KEYS.tasks.length + LIVE_KEYS.absences.length);
    // Un signal toutes les 200 ms sans fin : relu quand même au bout de LIVE_MAX_WAIT_MS.
    spy.mockClear();
    for (let t = 0; t < LIVE_MAX_WAIT_MS; t += 200) {
      streams[0]!.send('data: {"type":"absences"}\n\n');
      await flush(200);
    }
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ["absences"] }));
    expect(spy.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it("compteur de tentatives remis à zéro seulement après 30 s de vie ; relecture complète au plus une fois par 30 s", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("BroadcastChannel", undefined);
    vi.spyOn(Math, "random").mockReturnValue(0.5); // délais sans aléa : 1 s, 2 s, 4 s…
    const f = stubFetch();
    const { qc } = mount();
    const spy = vi.spyOn(qc, "invalidateQueries");
    await flush();
    // Connexions qui s'ouvrent puis tombent aussitôt : le délai croît quand même (pas de boucle rapide).
    for (const [n, delay] of [[2, 1000], [3, 2000], [4, 4000]] as const) {
      streams.at(-1)!.fail();
      await flush(delay - 10);
      expect(f).toHaveBeenCalledTimes(n - 1);
      await flush(20);
      expect(f).toHaveBeenCalledTimes(n);
    }
    // Reconnexions rapprochées : aucune relecture complète immédiate, une seule regroupée en fin d'intervalle.
    expect(spy).not.toHaveBeenCalled();
    await flush(REFRESH_GAP_MS);
    expect(spy).toHaveBeenCalledTimes(ALL);
    // Connexion stable (30 s) : le compteur repart de zéro → prochaine reconnexion après 1 s.
    await flush(STABLE_MS);
    streams.at(-1)!.send("event: ping\ndata: {}\n\n");
    streams.at(-1)!.fail();
    await flush(1010);
    expect(f).toHaveBeenCalledTimes(5);
  });

  it("fin normale d'un flux stable (Caddy rechargé) : première reconnexion étalée sur 0 à 10 s", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("BroadcastChannel", undefined);
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const f = stubFetch();
    mount();
    await flush(STABLE_MS + 10);
    streams[0]!.end();
    await flush(END_SPREAD_MS / 2 - 50);
    expect(f).toHaveBeenCalledTimes(1);
    await flush(100);
    expect(f).toHaveBeenCalledTimes(2);
    // Elle échoue : délai croissant ensuite (2 s), pas de nouvel étalement.
    streams[1]!.fail();
    await flush(1990);
    expect(f).toHaveBeenCalledTimes(2);
    await flush(20);
    expect(f).toHaveBeenCalledTimes(3);
  });

  it("401 (session expirée) : même traitement que l'API, une seule fois, sans nouvel essai ; 429 : nouvel essai différé", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("BroadcastChannel", undefined);
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const expired = vi.fn();
    const off = onUnauthorized(expired);
    planned = [429, 429, 401];
    const f = stubFetch();
    mount();
    await flush();
    expect(f).toHaveBeenCalledTimes(1);
    await flush(1010);
    expect(f).toHaveBeenCalledTimes(2);
    await flush(1500);
    expect(f).toHaveBeenCalledTimes(2); // délai croissant (2 s)
    await flush(510);
    expect(f).toHaveBeenCalledTimes(3);
    expect(expired).toHaveBeenCalledTimes(1);
    await flush(600_000);
    expect(f).toHaveBeenCalledTimes(3);
    expect(expired).toHaveBeenCalledTimes(1);
    off();
  });

  it("403 : pas d'arrêt définitif, nouvel essai espacé (60 s)", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("BroadcastChannel", undefined);
    planned = [403, 403];
    const f = stubFetch();
    mount();
    await flush();
    expect(f).toHaveBeenCalledTimes(1);
    await flush(FORBIDDEN_RETRY_MS - 100);
    expect(f).toHaveBeenCalledTimes(1);
    await flush(200);
    expect(f).toHaveBeenCalledTimes(2);
    await flush(FORBIDDEN_RETRY_MS);
    expect(f).toHaveBeenCalledTimes(3);
  });

  it("un seul flux par navigateur : l'onglet qui tient le verrou relaie les signaux ; à sa fermeture, un autre prend le relais", async () => {
    vi.useFakeTimers();
    stubBrowser();
    const f = stubFetch();
    const a = mount();
    const b = mount();
    const spyA = vi.spyOn(a.qc, "invalidateQueries");
    const spyB = vi.spyOn(b.qc, "invalidateQueries");
    await flush();
    expect(f).toHaveBeenCalledTimes(1);
    streams[0]!.send('data: {"type":"tasks"}\n\n');
    await flush(LIVE_DEBOUNCE_MS);
    expect(spyA).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ["tasks"] }));
    expect(spyB).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ["tasks"] }));
    // Le lecteur bat régulièrement : l'autre onglet ne lui reprend pas le verrou.
    await withPings(200_000);
    expect(f).toHaveBeenCalledTimes(1);
    // L'onglet A se ferme : B ouvre le flux, et relit tout (signaux possiblement perdus entre les deux).
    spyB.mockClear();
    a.view.unmount();
    await flush();
    expect(f).toHaveBeenCalledTimes(2);
    expect(spyB).toHaveBeenCalledTimes(ALL);
    b.view.unmount();
    await flush(600_000);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("onglet lecteur gelé (freeze) : il rend le verrou, un autre lit le flux ; au retour (resume), il attend son tour", async () => {
    vi.useFakeTimers();
    stubBrowser();
    const f = stubFetch();
    const a = mount();
    await flush();
    const b = mount();
    await flush();
    expect(f).toHaveBeenCalledTimes(1);
    act(() => void document.dispatchEvent(new Event("freeze"))); // les deux « onglets » partagent document : A, puis B, gèlent
    await flush();
    expect(streams[0]!.aborted).toBe(true);
    act(() => void document.dispatchEvent(new Event("resume")));
    await flush();
    expect(f).toHaveBeenCalledTimes(2); // un seul lecteur au retour
    await withPings(200_000);
    expect(f).toHaveBeenCalledTimes(2);
    a.view.unmount();
    b.view.unmount();
  });

  it("onglet lecteur muet (gelé sans rendre le verrou) : repris après 70 s ; deux lecteurs : le tour le plus ancien cède", async () => {
    vi.useFakeTimers();
    const { locks, FakeBC } = stubBrowser();
    let releaseFrozen: () => void = () => {};
    // Onglet « gelé » : tient le verrou, ne bat pas, ne le rend jamais.
    void locks.request("vaeom-temps-reel", {}, () => new Promise<void>((r) => (releaseFrozen = r)));
    const f = stubFetch();
    const b = mount();
    await flush(60_000);
    expect(f).toHaveBeenCalledTimes(0);
    await flush(11_000);
    expect(f).toHaveBeenCalledTimes(1); // verrou repris (steal)
    // L'ancien lecteur, dégelé, bat avec un tour plus ancien : B garde la main.
    const old = new FakeBC("vaeom-temps-reel");
    old.postMessage({ beat: [1, "ancien"] });
    await flush();
    expect(streams[0]!.aborted).toBe(false);
    // Un lecteur au tour plus récent : B cède et redevient suiveur.
    old.postMessage({ beat: [Date.now() + 1000, "recent"] });
    await flush();
    expect(streams[0]!.aborted).toBe(true);
    releaseFrozen();
    old.close();
    b.view.unmount();
  });
});

function StatusHarness() {
  const s = useLiveEvents();
  return <p data-testid="etat">{`${s.newVersion ?? "-"}|${s.degraded ? "ko" : "ok"}`}</p>;
}
const mountStatus = (qc = new QueryClient()) => {
  const view = render(<QueryClientProvider client={qc}><StatusHarness /></QueryClientProvider>);
  mounted.push(view);
  return { qc, view, state: () => view.container.querySelector("[data-testid=etat]")!.textContent };
};

describe("temps réel complet (v0.19.1b)", () => {
  afterEach(() => resetLoadedVersion());

  it("nouveaux types : partages, réglages du calendrier, support, compte ; tâches : rappels à venir et séries ; équipes : invitations", () => {
    expect(keysFor('{"type":"shares"}')).toEqual([["shares"]]);
    expect(keysFor('{"type":"calendrier"}')).toEqual(expect.arrayContaining([["holidays"], ["calendar-context"]]));
    expect(keysFor('{"type":"support"}')).toEqual([["tickets"], ["ticket"]]);
    expect(keysFor('{"type":"compte"}')).toEqual([["me"], ["personne"], ["profile"], ["prefs"], ["task-filters"]]); // et les filtres enregistrés de la liste des tâches
    expect(keysFor('{"type":"tasks"}')).toEqual(expect.arrayContaining([["reminders-upcoming"], ["serie"]]));
    expect(keysFor('{"type":"teams"}')).toContainEqual(["team-invitations"]);
    expect(versionOf('{"version":"0.19.1"}')).toBe("0.19.1");
    for (const junk of ["", "{}", '{"version":1}', '{"version":""}', `{"version":"${"x".repeat(65)}"}`]) expect(versionOf(junk)).toBeNull();
  });

  it("« hello » : même version que la page, rien ; autre version (mise à jour installée) : bandeau proposé", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("BroadcastChannel", undefined);
    stubFetch();
    const { state } = mountStatus();
    await flush();
    streams[0]!.send('event: hello\ndata: {"version":"1.0.0"}\n\n');
    await flush();
    expect(state()).toBe("-|ok");
    streams[0]!.fail();
    await flush(1500);
    streams[1]!.send('event: hello\ndata: {"version":"1.1.0"}\n\n');
    await flush();
    expect(state()).toBe("1.1.0|ok");
  });

  it("version de la page connue par /api/version avant le flux : le premier « hello » d'une autre version la signale", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("BroadcastChannel", undefined);
    stubFetch();
    rememberLoadedVersion("1.0.0");
    rememberLoadedVersion("2.0.0"); // la première connue reste celle de la page
    const { state } = mountStatus();
    await flush();
    streams[0]!.send('event: hello\ndata: {"version":"2.0.0"}\n\n');
    await flush();
    expect(state()).toBe("2.0.0|ok");
  });

  it("« event: fin » (compte désactivé, déconnexion) : nouvel essai immédiat ; deux fins rapprochées : délai croissant", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("BroadcastChannel", undefined);
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const f = stubFetch();
    mount();
    await flush(STABLE_MS + 10);
    streams[0]!.send("event: fin\ndata: {}\n\n");
    streams[0]!.end();
    await flush(5);
    expect(f).toHaveBeenCalledTimes(2); // sans l'étalement de 0 à 10 s d'une fin normale
    streams[1]!.send("event: fin\ndata: {}\n\n");
    streams[1]!.end();
    await flush(5);
    expect(f).toHaveBeenCalledTimes(2);
    await flush(1100);
    expect(f).toHaveBeenCalledTimes(3);
  });

  it("indisponible : 429 ou 503 aussitôt, échecs réseau répétés ensuite ; rétabli dès qu'un flux s'ouvre", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("BroadcastChannel", undefined);
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    planned = [503];
    stubFetch();
    const { state } = mountStatus();
    await flush();
    expect(state()).toBe("-|ko");
    await flush(1100);
    expect(state()).toBe("-|ok");
    // Échecs réseau : signalé au troisième seulement.
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("réseau"))));
    streams[1]!.fail();
    await flush(2100);
    expect(state()).toBe("-|ok");
    await flush(4100);
    expect(state()).toBe("-|ok");
    await flush(8100);
    expect(state()).toBe("-|ko");
  });

  it("état relayé aux autres onglets : version annoncée et indisponibilité", async () => {
    vi.useFakeTimers();
    stubBrowser();
    stubFetch();
    const a = mountStatus();
    await flush();
    const b = mountStatus();
    await flush();
    streams[0]!.send('event: hello\ndata: {"version":"1.0.0"}\n\n');
    await flush();
    streams[0]!.send('event: hello\ndata: {"version":"1.2.0"}\n\n');
    await flush();
    expect(a.state()).toBe("1.2.0|ok");
    expect(b.state()).toBe("1.2.0|ok");
    planned = [503];
    streams[0]!.fail();
    await flush(1300);
    expect(a.state()).toBe("1.2.0|ko");
    expect(b.state()).toBe("1.2.0|ko");
  });

  it("onglet caché : requêtes marquées périmées sans relecture ; relues à son retour au premier plan", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("BroadcastChannel", undefined);
    stubFetch();
    const qc = new QueryClient();
    const fn = vi.fn(() => Promise.resolve(["a"]));
    const { QueryObserver } = await import("@tanstack/react-query");
    const obs = new QueryObserver(qc, { queryKey: ["absences"], queryFn: fn });
    const off = obs.subscribe(() => {});
    mount(qc);
    await flush();
    expect(fn).toHaveBeenCalledTimes(1);
    const vis = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await flush(LIVE_DEBOUNCE_MS);
    streams[0]!.send('data: {"type":"absences"}\n\n');
    await flush(LIVE_DEBOUNCE_MS);
    expect(qc.getQueryState(["absences"])!.isInvalidated).toBe(true);
    expect(fn).toHaveBeenCalledTimes(1);
    vis.mockReturnValue("visible");
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    await flush();
    expect(fn).toHaveBeenCalledTimes(2);
    off();
  });

  it("requête déjà relue depuis le signal (auteur de la modification) : pas de seconde relecture", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("BroadcastChannel", undefined);
    stubFetch();
    const qc = new QueryClient();
    qc.setQueryData(["tasks", "liste"], []);
    qc.setQueryData(["absences"], []);
    mount(qc);
    await flush(1000);
    streams[0]!.send('data: {"type":"tasks"}\n\ndata: {"type":"absences"}\n\n');
    await flush(50);
    qc.setQueryData(["tasks", "liste"], [1]); // relue par l'auteur juste après son écriture
    await flush(LIVE_DEBOUNCE_MS);
    expect(qc.getQueryState(["tasks", "liste"])!.isInvalidated).toBe(false);
    expect(qc.getQueryState(["absences"])!.isInvalidated).toBe(true);
  });
});
