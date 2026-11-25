import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LIVE_KEYS, backoff, keysFor, useLiveEvents } from "../src/lib/live";

// EventSource simulé : on garde chaque instance pour piloter ses événements.
class FakeES {
  static all: FakeES[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((m: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  listeners: Record<string, () => void> = {};
  constructor(public url: string) {
    FakeES.all.push(this);
  }
  addEventListener(t: string, f: () => void) {
    this.listeners[t] = f;
  }
  close() {
    this.closed = true;
  }
}

function Harness() {
  useLiveEvents();
  return null;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  FakeES.all = [];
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

  it("un seul flux ; invalide les requêtes signalées ; reconnecte après une erreur avec délai ; ferme au démontage", () => {
    vi.useFakeTimers();
    vi.stubGlobal("EventSource", FakeES);
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, "invalidateQueries");
    const view = render(<QueryClientProvider client={qc}><Harness /></QueryClientProvider>);
    expect(FakeES.all).toHaveLength(1);
    const es = FakeES.all[0]!;
    expect(es.url).toBe("/api/events");
    act(() => es.onopen!());
    act(() => es.onmessage!({ data: '{"type":"notifications"}' }));
    expect(spy).toHaveBeenCalledWith({ queryKey: ["notifications"] });
    act(() => es.onerror!());
    expect(es.closed).toBe(true);
    expect(FakeES.all).toHaveLength(1); // pas de reconnexion immédiate
    act(() => vi.advanceTimersByTime(1300));
    expect(FakeES.all).toHaveLength(2);
    // Reconnexion réussie : tout est relu (signaux possiblement perdus pendant la coupure).
    spy.mockClear();
    act(() => FakeES.all[1]!.onopen!());
    expect(spy).toHaveBeenCalledWith({ queryKey: ["tasks"] });
    // Silence prolongé (plus de battement) : connexion abandonnée puis rouverte.
    act(() => vi.advanceTimersByTime(71_000));
    expect(FakeES.all[1]!.closed).toBe(true);
    act(() => vi.advanceTimersByTime(1300));
    expect(FakeES.all).toHaveLength(3);
    view.unmount();
    expect(FakeES.all[2]!.closed).toBe(true);
    act(() => vi.advanceTimersByTime(120_000));
    expect(FakeES.all).toHaveLength(3);
  });
});
