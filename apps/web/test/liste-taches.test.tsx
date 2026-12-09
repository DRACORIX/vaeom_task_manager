import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { DEFAULT_PREFS, type Task, type TaskFilter } from "@vaeom/shared";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "../src/components/Toast";
import { Tasks } from "../src/pages/Tasks";

// Liste des tâches : ligne de série dépliable, tri demandé au serveur (et mémorisé), filtres enregistrés.

const base: Task = {
  id: 1, title: "Seule", description: "", descriptionComplete: true, status: "a_faire", important: false, date: null, startTime: null, endTime: null,
  deadlineDate: null, deadlineTime: null, estimateMinutes: null, teamId: null, ownerId: 1, ownerName: "x", labels: [], reminders: [],
  canEdit: true, canReschedule: true, canDelete: true, canLabel: true, cancelled: false, doneAt: null, archivedAt: null, checklist: [], canCheck: false,
  canArchive: false, canCancel: true, canRestore: false, assignees: [], assignment: null, people: [], mine: true, seriesId: null, recurrenceSummary: null,
  createdAt: "", updatedAt: "", seriesGroup: null,
} as unknown as Task;
const serie: Task = { ...base, id: 2, title: "Relevé", date: "2026-12-09", seriesId: 7, recurrenceSummary: "Tous les jours", seriesGroup: { total: 91, upcoming: 90 } };
const occ = (n: number): Task => ({ ...base, id: 100 + n, title: "Relevé", date: `2026-12-${String(9 + n).padStart(2, "0")}`, seriesId: 7, recurrenceSummary: "Tous les jours" });

let filters: TaskFilter[];
let calls: { method: string; url: string; body: unknown }[];
const json = (v: unknown, headers: Record<string, string> = {}) => new Response(v === undefined ? null : JSON.stringify(v), { status: v === undefined ? 204 : 200, headers });

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute("open"); };
  filters = [];
  calls = [];
  let next = 50;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url, body });
    if (url.startsWith("/api/auth/preferences")) return json(method === "PATCH" ? { ...DEFAULT_PREFS, ...body } : DEFAULT_PREFS);
    if (url.startsWith("/api/teams/mine")) return json([]);
    if (url.startsWith("/api/labels")) return json([{ id: 5, name: "Réunion", icon: "users", emoji: null, fill: "#E3D7F0", outline: null, pattern: "aucun", patternColor: "#6B4C8F", text: "auto" }]);
    if (url === "/api/task-filters" && method === "GET") return json(filters);
    if (url === "/api/task-filters" && method === "POST") {
      const f = { id: next++, name: body.name, teamId: body.teamId ?? null, criteria: body.criteria, isDefault: body.isDefault, createdAt: "", updatedAt: "", ignored: { labels: 0, team: false } } as TaskFilter;
      filters = [...filters, f];
      return json(f);
    }
    if (url.startsWith("/api/task-filters/") && method === "DELETE") {
      filters = filters.filter((f) => !url.endsWith(`/${f.id}`));
      return json(undefined);
    }
    if (url.startsWith("/api/tasks?") && url.includes("serie=7")) {
      const page = Number(new URLSearchParams(url.split("?")[1]).get("page") ?? 0);
      return page === 0 ? json([occ(0), occ(1)], { "x-vaeom-suite": "1" }) : json([occ(2)]);
    }
    if (url.startsWith("/api/tasks?")) return json([base, serie]);
    return json([]);
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const show = () => render(
  <MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider>
    <Tasks me={{ id: 1, username: "x", displayName: "x", role: "user", csrfToken: "t", mustChangePassword: false } as never} />
  </ToastProvider></QueryClientProvider></MemoryRouter>,
);
const listUrls = () => calls.filter((c) => c.method === "GET" && c.url.startsWith("/api/tasks?") && !c.url.includes("serie=")).map((c) => new URLSearchParams(c.url.split("?")[1]));

describe("liste des tâches", () => {
  it("demande une liste compactée, triée automatiquement (selon la colonne, la plus récente en haut) par défaut", async () => {
    show();
    await screen.findByText("Seule");
    const p = listUrls().at(-1)!;
    expect(Object.fromEntries(p)).toMatchObject({ owner: "1", vue: "liste", tri: "auto", sens: "desc" });
    expect((screen.getByLabelText("Trier par") as HTMLSelectElement).selectedOptions[0]!.textContent).toBe("Automatique (selon la colonne)");
    expect(p.has("occurrences")).toBe(false);
    fireEvent.click(screen.getByLabelText("Afficher chaque occurrence"));
    await waitFor(() => expect(listUrls().at(-1)!.get("occurrences")).toBe("1"));
  });

  it("ligne de série : résumé, nombre à venir, occurrences dépliées page par page", async () => {
    show();
    expect(await screen.findByText("Série : tous les jours")).toBeTruthy();
    expect(screen.getByText("90 à venir sur 91")).toBeTruthy();
    const open = screen.getByRole("button", { name: "Voir les occurrences" });
    expect(open.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(open);
    const list = await screen.findByRole("list", { name: "Occurrences de la série" });
    await waitFor(() => expect(within(list).getAllByRole("button")).toHaveLength(2));
    expect(calls.some((c) => c.url.includes("serie=7") && c.url.includes("owner=1"))).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Afficher plus" }));
    await waitFor(() => expect(within(list).getAllByRole("button")).toHaveLength(3));
    expect(screen.getByRole("button", { name: "Masquer les occurrences" }).getAttribute("aria-expanded")).toBe("true");
  });

  it("tri : demandé au serveur et mémorisé sur le compte ; sens inversible", async () => {
    show();
    await screen.findByText("Seule");
    fireEvent.change(screen.getByLabelText("Trier par"), { target: { value: "titre" } });
    await waitFor(() => expect(Object.fromEntries(listUrls().at(-1)!)).toMatchObject({ tri: "titre", sens: "asc" }));
    expect(calls.find((c) => c.method === "PATCH" && c.url === "/api/auth/preferences")!.body).toEqual({ taskSort: { by: "titre", dir: "asc" } });
    fireEvent.click(screen.getByRole("button", { name: /Inverser le sens du tri/ }));
    await waitFor(() => expect(listUrls().at(-1)!.get("sens")).toBe("desc"));
  });

  it("ajouter un filtre (étiquette masquée, période), l'appliquer, puis le supprimer avec retour arrière", async () => {
    show();
    await screen.findByText("Seule");
    fireEvent.click(screen.getByRole("button", { name: "Ajouter un filtre" }));
    fireEvent.change(screen.getByLabelText("Nom du filtre"), { target: { value: "Sans réunion" } });
    fireEvent.click(screen.getByLabelText("Cette semaine"));
    const pick = await screen.findByRole("combobox", { name: "Choisir une étiquette" });
    await waitFor(() => expect((pick as HTMLInputElement).disabled).toBe(false));
    fireEvent.focus(pick);
    fireEvent.click(await screen.findByRole("option", { name: "Réunion" }));
    expect(within(screen.getByRole("radiogroup", { name: "Étiquette « Réunion »" })).getByLabelText("Exclure")).toHaveProperty("checked", true);
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url === "/api/task-filters")).toBe(true));
    expect(calls.find((c) => c.method === "POST")!.body).toMatchObject({ name: "Sans réunion", teamId: null, isDefault: false, criteria: { hideLabels: [5], onlyLabels: [], period: "semaine" } });
    const chip = await screen.findByRole("button", { name: "Sans réunion" });
    await waitFor(() => expect(chip.getAttribute("aria-pressed")).toBe("true"));
    await waitFor(() => expect(listUrls().at(-1)!.get("filtre")).toBe("50"));
    fireEvent.click(screen.getByRole("button", { name: "Supprimer le filtre « Sans réunion »" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Sans réunion" })).toBeNull());
    expect(calls.some((c) => c.method === "DELETE" && c.url === "/api/task-filters/50")).toBe(true);
    await waitFor(() => expect(listUrls().at(-1)!.has("filtre")).toBe(false));
    // Deux notifications (enregistré, supprimé) : « Annuler l'action » de la dernière.
    fireEvent.click(screen.getAllByRole("button", { name: "Annuler l'action" }).at(-1)!);
    expect(await screen.findByRole("button", { name: "Sans réunion" })).toBeTruthy();
  });

  it("filtre par défaut appliqué à l'ouverture ; un filtre d'une équipe n'est pas proposé dans « Mes tâches »", async () => {
    const crit = { hideLabels: [], onlyLabels: [], noLabel: false, period: null, states: [], teamId: null, importantOnly: false, sort: null, everyOccurrence: false };
    filters = [
      { id: 3, name: "Aujourd'hui", teamId: null, criteria: { ...crit, period: "aujourdhui" }, isDefault: true, createdAt: "", updatedAt: "", ignored: { labels: 1, team: false } },
      { id: 4, name: "Compta", teamId: 9, criteria: crit, isDefault: false, createdAt: "", updatedAt: "", ignored: { labels: 0, team: false } },
    ];
    show();
    const chip = await screen.findByRole("button", { name: /^Filtre par défaut.*Aujourd'hui$/ });
    expect(chip.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByLabelText("Une partie du filtre est ignorée")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Compta" })).toBeNull();
    await waitFor(() => expect(listUrls().at(-1)!.get("filtre")).toBe("3"));
  });
});
