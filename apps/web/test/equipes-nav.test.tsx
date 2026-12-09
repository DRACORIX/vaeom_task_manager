import { ALL_PERMS, DEFAULT_PREFS, type Me, PERM, type TeamDetail } from "@vaeom/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { RouterProvider, createMemoryRouter, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Layout } from "../src/components/Layout";
import { sectionOf } from "../src/components/NavSection";
import { TeamSpace } from "../src/pages/TeamSpace";
import { Teams } from "../src/pages/Teams";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const user = { id: 2, username: "alice", displayName: "Alice Martin", role: "user", csrfToken: "x", mustChangePassword: false } as unknown as Me;
const admin = { ...user, id: 1, username: "admin", displayName: "Admin", role: "admin" } as unknown as Me;

const team: TeamDetail = {
  id: 7, name: "Compta", description: "", members: 3, managers: ["Chloé Chef"],
  list: [
    { userId: 9, username: "chloe", displayName: "Chloé Chef", role: "responsable", perms: ALL_PERMS },
    { userId: 2, username: "alice", displayName: "Alice Martin", role: "membre", perms: PERM.voir | PERM.ajouter },
    { userId: 3, username: "bob", displayName: "Bob Bleu", role: "membre", perms: PERM.voir },
  ],
} as unknown as TeamDetail;
const invitation = { id: 51, teamId: 7, teamName: "Compta", userId: 4, displayName: "Denise Dupont", role: "membre", perms: PERM.voir, invitedBy: "Admin", createdAt: "2026-12-01T10:00:00Z" };

type Routes = Record<string, unknown>;
/** Faux serveur : réponse JSON par « MÉTHODE chemin » (ou chemin seul pour GET) ; le reste reste en attente (temps réel…). */
function fakeServer(routes: Routes) {
  const fetch = vi.fn((url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const path = url.split("?")[0]!;
    const key = method === "GET" && path in routes ? path : `${method} ${path}`;
    if (!(key in routes)) return new Promise<Response>(() => {});
    const v = routes[key];
    const body = typeof v === "function" ? (v as (b: unknown) => unknown)(init?.body ? JSON.parse(init.body as string) : undefined) : v;
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
const calls = (f: ReturnType<typeof fakeServer>, method: string, path: string) =>
  f.mock.calls.filter((c) => ((c[1] as RequestInit | undefined)?.method ?? "GET") === method && (c[0] as string).split("?")[0] === path);

function Where() {
  const l = useLocation();
  return <output data-testid="where">{l.pathname + l.search}</output>;
}
function renderAt(url: string, routes: { path: string; element: ReactNode }[]) {
  const router = createMemoryRouter(routes.map((r) => ({ path: r.path, element: <>{r.element}<Where /></> })), { initialEntries: [url] });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><RouterProvider router={router} /></QueryClientProvider>);
  return router;
}
const where = () => screen.getByTestId("where").textContent;

describe("page « Mes équipes » : une liste qui mène aux espaces", () => {
  it("aucune équipe : message clair, aucun lien vers une équipe", async () => {
    fakeServer({ "/api/teams/mine": [], "/api/invitations/mine": [] });
    renderAt("/equipes", [{ path: "/equipes", element: <Teams me={user} /> }]);
    expect(await screen.findByText(/Vous ne faites partie d'aucune équipe pour l'instant\./)).toBeTruthy();
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });

  it("chaque équipe mène à son espace ; « Gérer » (onglet Membres) seulement avec le droit de gérer", async () => {
    fakeServer({
      "/api/teams/mine": [{ id: 7, name: "Compta", role: "membre", perms: PERM.voir | PERM.gerer }, { id: 8, name: "Accueil", role: "membre", perms: PERM.voir }],
      "/api/invitations/mine": [],
    });
    renderAt("/equipes", [{ path: "/equipes", element: <Teams me={user} /> }]);
    const compta = await screen.findByRole("link", { name: /^Compta/ });
    expect(compta.getAttribute("href")).toBe("/equipes/7");
    expect(screen.getByRole("link", { name: /^Accueil/ }).getAttribute("href")).toBe("/equipes/8");
    const manage = screen.getAllByRole("link", { name: /Gérer les membres/ });
    expect(manage.map((a) => a.getAttribute("href"))).toEqual(["/equipes/7?onglet=membres"]);
    // Plus de gestion sur cette page : ni case de droits, ni recherche d'invitation.
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("mes invitations en attente restent sur cette page (accepter ou refuser)", async () => {
    fakeServer({ "/api/teams/mine": [], "/api/invitations/mine": [invitation] });
    renderAt("/equipes", [{ path: "/equipes", element: <Teams me={user} /> }]);
    const box = await screen.findByRole("region", { name: "Invitations" });
    expect(within(box).getByRole("button", { name: /Accepter/ })).toBeTruthy();
    expect(within(box).getByRole("button", { name: /Refuser/ })).toBeTruthy();
  });

  it("administration : création d'une équipe, puis ouverture sur son onglet Membres", async () => {
    const f = fakeServer({ "/api/admin/teams": [], "/api/invitations/mine": [], "POST /api/admin/teams": { ...team, id: 12, name: "Juridique", members: 0, managers: [], list: [] } });
    renderAt("/equipes", [{ path: "/equipes", element: <Teams me={admin} /> }, { path: "/equipes/:id", element: <p>espace</p> }]);
    expect(await screen.findByText(/Aucune équipe pour l'instant : créez la première\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Nouvelle équipe/ }));
    fireEvent.change(screen.getByLabelText(/Nom de l'équipe/), { target: { value: "Juridique" } });
    fireEvent.click(screen.getByRole("button", { name: /Créer/ }));
    await waitFor(() => expect(where()).toBe("/equipes/12?onglet=membres"));
    expect(JSON.parse(calls(f, "POST", "/api/admin/teams")[0]![1]!.body as string)).toEqual({ name: "Juridique" });
  });
});

describe("espace d'équipe, onglet « Membres »", () => {
  it("simple membre : liste en lecture seule, sans case ni bouton d'action", async () => {
    const f = fakeServer({ "/api/teams/mine": [{ id: 7, name: "Compta", role: "membre", perms: PERM.voir | PERM.ajouter }], "/api/teams/7": team });
    renderAt("/equipes/7?onglet=membres", [{ path: "/equipes/:id", element: <TeamSpace me={user} /> }]);
    const list = await screen.findByRole("list", { name: "Membres de l'équipe" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    expect(within(list).getByText("Droits : voir le calendrier")).toBeTruthy(); // Bob
    expect(within(list).getByText("Tous les droits")).toBeTruthy(); // la responsable
    const panel = screen.getByRole("tabpanel");
    expect(within(panel).queryByRole("checkbox")).toBeNull();
    expect(within(panel).queryByRole("button")).toBeNull();
    expect(within(panel).queryByRole("searchbox")).toBeNull();
    expect(calls(f, "GET", "/api/teams/7/invitations")).toHaveLength(0); // le serveur la refuserait : pas même demandée
  });

  it("membre avec « Gérer les membres » : inviter, droits, retrait ; ni responsable à nommer ni suppression d'équipe", async () => {
    const f = fakeServer({
      "/api/teams/mine": [{ id: 7, name: "Compta", role: "membre", perms: PERM.voir | PERM.ajouter | PERM.gerer }],
      "/api/teams/7": { ...team, list: team.list.map((m) => (m.userId === 2 ? { ...m, perms: PERM.voir | PERM.ajouter | PERM.gerer } : m)) },
      "/api/teams/7/invitations": [invitation],
      "PUT /api/teams/7/members/3": (b: { perms: number }) => ({ ...team, list: team.list.map((m) => (m.userId === 3 ? { ...m, perms: b.perms } : m)) }),
    });
    renderAt("/equipes/7?onglet=membres", [{ path: "/equipes/:id", element: <TeamSpace me={user} /> }]);
    expect(await screen.findByRole("searchbox", { name: /Rechercher une personne à inviter/ })).toBeTruthy();
    expect(await screen.findByText("Denise Dupont")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Retirer$/ })).toBeTruthy(); // retirer l'invitation
    expect(screen.getByRole("button", { name: "Retirer Bob Bleu" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Retirer Chloé Chef" })).toBeNull(); // responsable : administration seulement
    expect(screen.queryByRole("button", { name: /Nommer .* responsable/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Supprimer l'équipe/ })).toBeNull();
    // Droits : brouillon, récapitulatif, puis envoi.
    fireEvent.click(screen.getByRole("checkbox", { name: "Ajouter des tâches pour Bob Bleu" }));
    fireEvent.click(screen.getByRole("button", { name: /Enregistrer les droits/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Confirmer/ }));
    await waitFor(() => expect(calls(f, "PUT", "/api/teams/7/members/3")).toHaveLength(1));
    expect(JSON.parse(calls(f, "PUT", "/api/teams/7/members/3")[0]![1]!.body as string)).toEqual({ role: "membre", perms: PERM.voir | PERM.ajouter });
  });

  it("droits pas encore connus : l'onglet Membres attend (ni liste en lecture seule pour qui gère, ni requête de trop)", async () => {
    let release: (v: unknown) => void = () => {};
    const mineReady = new Promise((r) => { release = r; });
    const f = fakeServer({ "/api/teams/7": team, "/api/teams/7/invitations": [] });
    const base = f.getMockImplementation()!;
    f.mockImplementation((url: string, init?: RequestInit) => (url.split("?")[0] === "/api/teams/mine"
      ? mineReady.then(() => new Response(JSON.stringify([{ id: 7, name: "Compta", role: "membre", perms: PERM.voir | PERM.gerer }]), { status: 200, headers: { "content-type": "application/json" } }))
      : base(url, init)));
    renderAt("/equipes/7?onglet=membres", [{ path: "/equipes/:id", element: <TeamSpace me={user} /> }]);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByRole("list", { name: "Membres de l'équipe" })).toBeNull();
    expect(calls(f, "GET", "/api/teams/7")).toHaveLength(0);
    await act(async () => { release(undefined); });
    expect(await screen.findByRole("searchbox", { name: /Rechercher une personne à inviter/ })).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Membres de l'équipe" })).toBeNull();
  });

  it("administration (hors équipe) : seul l'onglet Membres, avec toutes les actions de l'ancienne page", async () => {
    fakeServer({ "/api/teams/mine": [], "/api/teams/7": team, "/api/teams/7/invitations": [invitation] });
    renderAt("/equipes/7", [{ path: "/equipes/:id", element: <TeamSpace me={admin} /> }]);
    expect(await screen.findByRole("heading", { name: "Équipe Compta" })).toBeTruthy();
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Membres"]);
    expect(await screen.findByRole("searchbox", { name: /Rechercher une personne à inviter/ })).toBeTruthy();
    expect(await screen.findByText("Denise Dupont")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Nommer Bob Bleu responsable" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Repasser Chloé Chef membre" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retirer Chloé Chef" })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Gérer les membres pour Bob Bleu" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Supprimer l'équipe/ })).toBeTruthy();
  });
});

describe("barre latérale : sections repliables", () => {
  it("section de chaque page", () => {
    expect(sectionOf("/taches")).toBe("personnel");
    expect(sectionOf("/equipes/7")).toBe("equipe");
    expect(sectionOf("/admin/audit")).toBe("administration");
    expect(sectionOf("/support")).toBe("aide");
    expect(sectionOf("/")).toBeNull();
    expect(sectionOf("/tachesx")).toBeNull();
  });

  const layoutAt = (url: string, me: Me, prefs: Record<string, unknown>, teams: unknown[] = []) => {
    let stored = { ...DEFAULT_PREFS, ...prefs };
    const f = fakeServer({
      "/api/version": { version: "0.0.0" },
      "/api/teams/mine": teams,
      "/api/auth/preferences": () => stored,
      "PATCH /api/auth/preferences": (b: Record<string, unknown>) => (stored = { ...stored, ...b }),
    });
    renderAt(url, [{ path: "*", element: <Layout me={me}><p>page</p></Layout> }]);
    return f;
  };
  const toggleOf = (name: string) => screen.getByRole("button", { name });

  it("chevron accessible : aria-expanded, aria-controls ; replier enregistre la préférence du compte", async () => {
    const f = layoutAt("/", user, {});
    await waitFor(() => expect(calls(f, "GET", "/api/auth/preferences").length).toBeGreaterThan(0));
    const perso = toggleOf("Personnel");
    expect(perso.getAttribute("aria-expanded")).toBe("true");
    const panel = document.getElementById(perso.getAttribute("aria-controls")!)!;
    expect(within(panel).getByRole("link", { name: /Mes tâches/ })).toBeTruthy();
    await act(async () => { fireEvent.click(perso); });
    expect(perso.getAttribute("aria-expanded")).toBe("false");
    expect(panel.hasAttribute("inert")).toBe(true); // ni focus clavier, ni lecteur d'écran
    await waitFor(() => expect(calls(f, "PATCH", "/api/auth/preferences")).toHaveLength(1));
    expect(JSON.parse(calls(f, "PATCH", "/api/auth/preferences")[0]![1]!.body as string)).toEqual({ navCollapsed: ["personnel"] });
    await act(async () => { fireEvent.click(perso); });
    await waitFor(() => expect(perso.getAttribute("aria-expanded")).toBe("true"));
    await waitFor(() => expect(calls(f, "PATCH", "/api/auth/preferences")).toHaveLength(2));
    expect(JSON.parse(calls(f, "PATCH", "/api/auth/preferences")[1]![1]!.body as string)).toEqual({ navCollapsed: [] });
  });

  it("état mémorisé relu au chargement ; la section de la page affichée reste dépliée", async () => {
    layoutAt("/taches", admin, { navCollapsed: ["personnel", "aide", "administration"] });
    await waitFor(() => expect(toggleOf("Aide").getAttribute("aria-expanded")).toBe("false"));
    expect(toggleOf("Administration").getAttribute("aria-expanded")).toBe("false");
    expect(toggleOf("Personnel").getAttribute("aria-expanded")).toBe("true"); // page active : Mes tâches
    expect(toggleOf("Équipe").getAttribute("aria-expanded")).toBe("true");
  });

  it("préférences indisponibles : tout est déplié", () => {
    fakeServer({ "/api/version": { version: "0.0.0" }, "/api/teams/mine": [] }); // préférences jamais reçues
    renderAt("/", [{ path: "*", element: <Layout me={user}><p>page</p></Layout> }]);
    for (const s of ["Personnel", "Équipe", "Aide"]) expect(toggleOf(s).getAttribute("aria-expanded")).toBe("true");
  });

  it("aucune équipe : la section Équipe le dit", async () => {
    layoutAt("/", user, {}, []);
    expect(await screen.findByText("Vous ne faites partie d'aucune équipe pour l'instant.")).toBeTruthy();
  });
});
