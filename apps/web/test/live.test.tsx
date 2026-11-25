import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { onUnauthorized } from "../src/api";
import { LIVE_KEYS, REFRESH_GAP_MS, STABLE_MS, backoff, keysFor, sseParser, useLiveEvents } from "../src/lib/live";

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
  end() {
    this.controller!.close();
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

function Harness() {
  useLiveEvents();
  return null;
}
const mount = (qc = new QueryClient()) => ({ qc, view: render(<QueryClientProvider client={qc}><Harness /></QueryClientProvider>) });
const flush = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const ALL = Object.values(LIVE_KEYS).flat().length;

afterEach(() => {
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
    for (const junk of ["", "x", "{}", '{"type":"__proto__"}', '{"type":"constructor"}', "null", '"tasks"']) expect(keysFor(junk)).toEqual([]);
  });

  it("délai de reconnexion croissant, plafonné à une minute", () => {
    expect(backoff(0)).toBeLessThanOrEqual(1200);
    expect(backoff(3)).toBeGreaterThanOrEqual(6400);
    expect(backoff(50)).toBeLessThanOrEqual(72_000);
    expect(backoff(50)).toBeGreaterThanOrEqual(48_000);
  });

  it("lecture du flux SSE : événements coupés en morceaux, commentaires, battement", () => {
    const got: [string, string][] = [];
    const feed = sseParser((e, d) => got.push([e, d]));
    feed(": connecte\n\nda");
    feed('ta: {"type":"tasks"}\n');
    feed("\nevent: ping\r\ndata: {}\r\n\r\n");
    feed("data: a\ndata: b\n\n: rien\n\n");
    expect(got).toEqual([["message", '{"type":"tasks"}'], ["ping", "{}"], ["message", "a\nb"]]);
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
    await flush();
    expect(spy).toHaveBeenCalledWith({ queryKey: ["notifications"] });
    streams[0]!.end(); // coupure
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
      streams.at(-1)!.end();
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
    streams.at(-1)!.end();
    await flush(1010);
    expect(f).toHaveBeenCalledTimes(5);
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

  it("un seul flux par navigateur : l'onglet qui tient le verrou relaie les signaux ; à sa fermeture, un autre prend le relais", async () => {
    vi.useFakeTimers();
    // BroadcastChannel et Web Locks simulés (plusieurs « onglets » dans le même test).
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
    let held = false;
    const waiting: (() => void)[] = [];
    const locks = {
      request: (_n: string, opts: { ifAvailable?: boolean; signal?: AbortSignal }, cb: (l: unknown) => Promise<void> | undefined) => {
        const run = () => {
          held = true;
          return Promise.resolve(cb({})).finally(() => {
            held = false;
            waiting.shift()?.();
          });
        };
        if (!held) return run();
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
    const f = stubFetch();
    const a = mount();
    const b = mount();
    const spyA = vi.spyOn(a.qc, "invalidateQueries");
    const spyB = vi.spyOn(b.qc, "invalidateQueries");
    await flush();
    expect(f).toHaveBeenCalledTimes(1);
    streams[0]!.send('data: {"type":"tasks"}\n\n');
    await flush();
    expect(spyA).toHaveBeenCalledWith({ queryKey: ["tasks"] });
    expect(spyB).toHaveBeenCalledWith({ queryKey: ["tasks"] });
    // L'onglet A se ferme : B ouvre le flux, et relit tout (signaux possiblement perdus entre les deux).
    a.view.unmount();
    await flush();
    expect(f).toHaveBeenCalledTimes(2);
    spyB.mockClear();
    await flush(REFRESH_GAP_MS);
    expect(spyB).toHaveBeenCalledTimes(ALL);
    b.view.unmount();
    await flush(600_000);
    expect(f).toHaveBeenCalledTimes(2);
  });
});
