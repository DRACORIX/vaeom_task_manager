import { DEFAULT_PREFS, type Me } from "@vaeom/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hourRange, weekColumns } from "../src/components/MiniAgenda";
import { Welcome } from "../src/pages/Register";

const me = { id: 2, username: "alice", displayName: "Alice Martin", role: "user", csrfToken: "x", mustChangePassword: false } as unknown as Me;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

function fakeServer() {
  let stored: Record<string, unknown> = { ...DEFAULT_PREFS };
  const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") {
      await pause(30);
      stored = { ...stored, ...JSON.parse(init.body as string) };
    }
    return new Response(JSON.stringify(stored), { status: 200, headers: { "content-type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
const patches = (fetch: ReturnType<typeof fakeServer>) => fetch.mock.calls.filter((c) => (c[1] as RequestInit | undefined)?.method === "PATCH");
const renderWizard = (onDone: () => void) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Welcome me={me} email="" onDone={onDone} />
    </QueryClientProvider>,
  );

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("aperçu de l'agenda", () => {
  it("ordre des jours depuis le premier jour ; jours non travaillés retirés en « jours ouvrables seulement »", () => {
    expect(weekColumns({ firstDayOfWeek: 1, nonWorkingDays: [6, 7], workdaysOnly: false })).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(weekColumns({ firstDayOfWeek: 7, nonWorkingDays: [5, 6], workdaysOnly: true })).toEqual([7, 1, 2, 3, 4]);
  });
  it("plage horaire : journée habituelle seule, ou 6 h – 22 h au moins", () => {
    expect(hourRange({ workHoursOnly: true, dayStart: "08:30", dayEnd: "17:15" })).toEqual({ from: 8, to: 18 });
    expect(hourRange({ workHoursOnly: false, dayStart: "08:00", dayEnd: "18:00" })).toEqual({ from: 6, to: 22 });
  });
});

describe("assistant après inscription", () => {
  it("trois étapes, aperçu en direct, un seul enregistrement au premier clic sur « Terminer »", async () => {
    const fetch = fakeServer();
    const onDone = vi.fn();
    renderWizard(onDone);
    expect(await screen.findByRole("heading", { name: "Votre journée type" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Début"), { target: { value: "08:30" } });
    fireEvent.click(screen.getByRole("button", { name: /Suivant/ }));
    expect(await screen.findByRole("heading", { name: "Affichage de l'agenda" })).toBeTruthy();
    // Aperçu : 7 jours affichés, de lundi à dimanche ; puis vendredi non travaillé, semaine au dimanche, ouvrables seulement.
    expect(screen.getByRole("figure").getAttribute("aria-label")).toContain("7 jours affichés, de lundi à dimanche");
    fireEvent.click(screen.getByRole("checkbox", { name: "Vendredi" }));
    fireEvent.change(screen.getByDisplayValue("lundi"), { target: { value: "7" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Jours ouvrables seulement/ }));
    expect(screen.getByRole("figure").getAttribute("aria-label")).toContain("4 jours affichés, de lundi à jeudi");
    expect(patches(fetch)).toHaveLength(0); // rien n'est envoyé avant « Terminer »
    await pause(450);
    fireEvent.click(screen.getByRole("button", { name: /Suivant/ }));
    expect(await screen.findByRole("heading", { name: "C'est prêt" })).toBeTruthy();
    expect(screen.getByText(/modifiable à tout moment dans Compte/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Terminer/ })); // trop tôt après le changement d'étape (double clic) : ignoré
    expect(patches(fetch)).toHaveLength(0);
    await pause(450);
    fireEvent.click(screen.getByRole("button", { name: /Terminer/ }));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(patches(fetch)).toHaveLength(1);
    expect(JSON.parse((patches(fetch)[0]![1] as RequestInit).body as string)).toEqual({
      dayStart: "08:30", dayEnd: "18:00", nonWorkingDays: [5, 6, 7], firstDayOfWeek: 7, workdaysOnly: true, workHoursOnly: false, onboarded: true,
    });
  });

  it("« Passer » garde les valeurs par défaut : rien n'est envoyé", async () => {
    const fetch = fakeServer();
    const onDone = vi.fn();
    renderWizard(onDone);
    fireEvent.click(await screen.findByRole("button", { name: /Passer/ }));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(patches(fetch)).toHaveLength(0);
  });
});
