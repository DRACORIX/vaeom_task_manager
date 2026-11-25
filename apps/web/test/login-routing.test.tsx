import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { RouterProvider, createMemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { DOC_REPO, DocLink } from "../src/components/DocLink";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function start(path: string, firstAccess = false) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) =>
    url === "/api/auth/me" ? json({ error: "Authentification requise" }, 401)
      : url === "/api/auth/registration" ? json({ open: true, firstAccess })
        : json({ error: "Authentification requise" }, 401)));
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [path] });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("une seule page de connexion, à « / »", () => {
  it("une adresse protégée sans session redirige vers / (pas de connexion servie sous /admin/…)", async () => {
    const router = start("/admin/utilisateurs");
    expect(await screen.findByRole("heading", { name: "Connexion" })).toBeTruthy();
    expect(router.state.location.pathname).toBe("/");
    expect(await screen.findByRole("link", { name: "Créer un compte" })).toBeTruthy();
  });

  it("l'inscription reste à /inscription", async () => {
    const router = start("/inscription");
    expect(await screen.findByRole("heading", { name: "Créer un compte" })).toBeTruthy();
    expect(router.state.location.pathname).toBe("/inscription");
  });

  it("phrase « premier accès » seulement si le serveur l'indique", async () => {
    start("/", false);
    await screen.findByRole("link", { name: "Créer un compte" });
    expect(screen.queryByText(/premier accès/)).toBeNull();
    cleanup();
    start("/", true);
    expect(await screen.findByText(/premier accès/)).toBeTruthy();
  });
});

describe("aide : copier le lien de la documentation", () => {
  it("copie par navigator.clipboard", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    render(<DocLink />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Copier le lien/ })));
    expect(writeText).toHaveBeenCalledWith(DOC_REPO);
    expect(screen.getByRole("button", { name: /Lien copié/ })).toBeTruthy();
  });

  it("copie refusée : le lien est sélectionné pour Ctrl+C", async () => {
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: vi.fn(async () => { throw new Error("refusé"); }) } });
    render(<DocLink />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Copier le lien/ })));
    const input = screen.getByLabelText("Lien de la documentation") as HTMLInputElement;
    expect(document.activeElement).toBe(input);
    expect(input.value.slice(input.selectionStart!, input.selectionEnd!)).toBe(DOC_REPO);
    expect(screen.getByRole("status").textContent).toContain("Ctrl+C");
  });
});
