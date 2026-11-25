import { DEFAULT_PREFS } from "@vaeom/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PreferencesForm } from "../src/components/PreferencesForm";

// Faux serveur : préférences par défaut (nouveau compte), PATCH fusionné comme le fait le serveur.
function fakeServer() {
  let stored: Record<string, unknown> = { ...DEFAULT_PREFS };
  const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") {
      await new Promise((r) => setTimeout(r, 30)); // latence réseau : le navigateur a le temps de redessiner
      stored = { ...stored, ...JSON.parse(init.body as string) };
    }
    return new Response(JSON.stringify(stored), { status: 200, headers: { "content-type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

const renderForm = (onSaved: () => void) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PreferencesForm submitLabel="Enregistrer et commencer" onSaved={onSaved} />
    </QueryClientProvider>,
  );

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("questionnaire après inscription (bug « Enregistrer et commencer » refusé au 1er clic)", () => {
  it("un seul clic enregistre ET passe à la suite", async () => {
    const fetch = fakeServer();
    const onSaved = vi.fn();
    renderForm(onSaved);
    fireEvent.click(await screen.findByRole("button", { name: /Enregistrer et commencer/ }));
    // Avant correctif : la mise à jour optimiste (onboarded: true) changeait la clé du formulaire, qui était
    // recréé ; l'observateur de mutation démonté perdait le rappel onSuccess : enregistré, mais rien ne se passait.
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    const patches = fetch.mock.calls.filter((c) => (c[1] as RequestInit | undefined)?.method === "PATCH");
    expect(patches).toHaveLength(1);
    expect(JSON.parse((patches[0]![1] as RequestInit).body as string)).toMatchObject({ onboarded: true });
    expect(await screen.findByRole("status")).toBeTruthy(); // « Enregistré » reste affiché (Compte)
  });

  it("une erreur du serveur reste affichée et onSaved n'est pas appelé", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === "PATCH"
        ? new Promise<Response>((r) => setTimeout(() => r(new Response(JSON.stringify({ error: "Jeton CSRF invalide" }), { status: 403 })), 30))
        : new Response(JSON.stringify(DEFAULT_PREFS), { status: 200 })));
    const onSaved = vi.fn();
    renderForm(onSaved);
    fireEvent.click(await screen.findByRole("button", { name: /Enregistrer et commencer/ }));
    expect(await screen.findByText("Jeton CSRF invalide")).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
  });
});

describe("Compte → Affichage (version complète, préférences v2) : même correctif", () => {
  it("jours non travaillés, premier jour et délai d'archivage envoyés ; un seul clic suffit, « Enregistré » reste affiché", async () => {
    const fetch = fakeServer();
    const onSaved = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <PreferencesForm full onSaved={onSaved} />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole("checkbox", { name: "Vendredi" }));
    fireEvent.change(screen.getByDisplayValue("lundi"), { target: { value: "6" } });
    fireEvent.click(screen.getByRole("button", { name: /^Enregistrer$/ }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    const patches = fetch.mock.calls.filter((c) => (c[1] as RequestInit | undefined)?.method === "PATCH");
    expect(patches).toHaveLength(1);
    const body = JSON.parse((patches[0]![1] as RequestInit).body as string);
    expect(body).toMatchObject({ nonWorkingDays: [5, 6, 7], firstDayOfWeek: 6, archiveAfter: "1sem", workdaysOnly: false, onboarded: true });
    expect(body).not.toHaveProperty("weekends");
    expect(await screen.findByRole("status")).toBeTruthy();
  });
});
