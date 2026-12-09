import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { DEFAULT_PREFS, type Label, type Task, type TaskFilter } from "@vaeom/shared";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TaskFilters } from "../src/components/TaskFilters";
import { LABEL_SUGGESTIONS } from "../src/components/TaskListControls";
import { ToastProvider } from "../src/components/Toast";
import { Tasks } from "../src/pages/Tasks";

// Recette de la liste : fenêtre de filtre (fermeture au clic à côté et Échap, brouillon), choix d'étiquette avec 400
// étiquettes, environnement (Mes tâches ou équipe), pastilles retirables, plus de menu « Catégorie ».

const base = {
  id: 1, title: "Seule", description: "", descriptionComplete: true, status: "a_faire", important: false, date: null, startTime: null, endTime: null,
  deadlineDate: null, deadlineTime: null, estimateMinutes: null, teamId: null, ownerId: 1, ownerName: "x", labels: [], reminders: [],
  canEdit: true, canReschedule: true, canDelete: true, canLabel: true, cancelled: false, doneAt: null, archivedAt: null, checklist: [], canCheck: false,
  canArchive: false, canCancel: true, canRestore: false, assignees: [], assignment: null, people: [], mine: true, seriesId: null, recurrenceSummary: null,
  createdAt: "", updatedAt: "", seriesGroup: null,
} as unknown as Task;
const look = { icon: "tag", emoji: null, fill: "#E3D7F0", outline: null, pattern: "aucun", patternColor: "#6B4C8F", text: "auto" };
const crit = { hideLabels: [], onlyLabels: [], noLabel: false, period: null, states: [], teamId: null, importantOnly: false, sort: null, everyOccurrence: false };
const filter = (o: Partial<TaskFilter> & { id: number; name: string }): TaskFilter =>
  ({ teamId: null, criteria: crit, isDefault: false, createdAt: "", updatedAt: "", ignored: { labels: 0, team: false }, ...o }) as TaskFilter;

let filters: TaskFilter[];
let persoLabels: Label[];
let calls: { method: string; url: string; body: unknown }[];
const json = (v: unknown) => new Response(v === undefined ? null : JSON.stringify(v), { status: v === undefined ? 204 : 200 });

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute("open"); };
  filters = [];
  persoLabels = [{ id: 5, name: "Réunion", ...look } as unknown as Label];
  calls = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url, body });
    if (url.startsWith("/api/auth/preferences")) return json(method === "PATCH" ? { ...DEFAULT_PREFS, ...body } : DEFAULT_PREFS);
    if (url.startsWith("/api/teams/mine")) return json([{ id: 9, name: "Compta", role: "membre", perms: 255 }]);
    if (url === "/api/labels?equipe=9") return json([{ id: 70, name: "Caisse", ...look }]);
    if (url.startsWith("/api/labels")) return json(persoLabels);
    if (url === "/api/task-filters" && method === "GET") return json(filters);
    if (url === "/api/task-filters" && method === "POST") return json(filter({ id: 60, name: body.name, teamId: body.teamId, criteria: { ...crit, ...body.criteria } }));
    if (url.startsWith("/api/tasks?")) return json([base]);
    return json([]);
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const show = (teamId?: number) => render(
  <MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider>
    <Tasks me={{ id: 1, username: "x", displayName: "x", role: "user", csrfToken: "t", mustChangePassword: false } as never} teamId={teamId} />
  </ToastProvider></QueryClientProvider></MemoryRouter>,
);
const listUrls = () => calls.filter((c) => c.method === "GET" && c.url.startsWith("/api/tasks?") && !c.url.includes("serie=")).map((c) => new URLSearchParams(c.url.split("?")[1]));
const dialog = () => document.querySelector("dialog");
const openDialog = async () => {
  await screen.findByText("Seule");
  fireEvent.click(screen.getByRole("button", { name: "Ajouter un filtre" }));
  return screen.getByLabelText("Nom du filtre") as HTMLInputElement;
};
// Clic sur le fond : appui et relâchement sur la fenêtre elle-même (le contenu la remplit entièrement).
const clickBackdrop = (d: Element) => { fireEvent.mouseDown(d); fireEvent.mouseUp(d); };

describe("barre d'outils de la liste", () => {
  it("plus de menu « Catégorie » : recherche, chaque occurrence, filtres, tri et sens", async () => {
    show();
    await screen.findByText("Seule");
    expect(screen.queryByLabelText("Catégorie")).toBeNull();
    expect(screen.queryByText("Sans étiquette")).toBeNull();
    expect(screen.getByRole("searchbox")).toBeTruthy();
    expect(screen.getByLabelText("Afficher chaque occurrence")).toBeTruthy();
    expect(screen.getByLabelText("Trier par")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Inverser le sens du tri/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ajouter un filtre" })).toBeTruthy();
  });

  it("le tableau de bord garde sa « Catégorie » (TaskFilters avec onLabel)", () => {
    const onLabel = vi.fn();
    render(<TaskFilters label="toutes" onLabel={onLabel} labels={[{ id: 5, name: "Réunion" } as Label]} />);
    fireEvent.change(screen.getByLabelText("Catégorie"), { target: { value: "sans" } });
    expect(onLabel).toHaveBeenCalledWith("sans");
  });

  it("filtre actif : pastille avec croix « Retirer ce filtre » ; chaque critère retirable pour cette fois, sans modifier le filtre", async () => {
    filters = [filter({ id: 3, name: "Semaine", isDefault: true, criteria: { ...crit, period: "semaine", hideLabels: [5], importantOnly: true } })];
    show();
    const pills = await screen.findByRole("list", { name: "Critères du filtre actif" });
    expect(within(pills).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Cette semaine", "Importantes seulement", "Sans « Réunion »"]);
    await waitFor(() => expect(listUrls().at(-1)!.get("filtre")).toBe("3"));
    fireEvent.click(screen.getByRole("button", { name: "Retirer « Sans « Réunion » » pour cette fois" }));
    await waitFor(() => expect(listUrls().at(-1)!.get("ignorer")).toBe("e5"));
    fireEvent.click(screen.getByRole("button", { name: "Retirer « Cette semaine » pour cette fois" }));
    await waitFor(() => expect(listUrls().at(-1)!.get("ignorer")).toBe("e5,periode"));
    expect(within(pills).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Importantes seulement", "Rétablir le filtre complet"]);
    // Le filtre enregistré n'est jamais modifié.
    expect(calls.some((c) => c.method === "PATCH" && c.url.startsWith("/api/task-filters"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Rétablir le filtre complet" }));
    await waitFor(() => expect(listUrls().at(-1)!.has("ignorer")).toBe(false));
    // Retirer le filtre lui-même : la liste n'en a plus.
    fireEvent.click(screen.getByRole("button", { name: "Retirer le filtre « Semaine »" }));
    await waitFor(() => expect(listUrls().at(-1)!.has("filtre")).toBe(false));
    expect(screen.queryByRole("list", { name: "Critères du filtre actif" })).toBeNull();
  });
});

describe("fenêtre « Ajouter un filtre »", () => {
  it("se ferme au clic à côté et avec Échap sans rien perdre (brouillon repris) ; un clic dedans ne la ferme pas ; « Annuler » abandonne", async () => {
    show();
    let name = await openDialog();
    fireEvent.change(name, { target: { value: "Brouillon" } });
    // Clic dans le contenu : reste ouverte.
    fireEvent.mouseDown(name);
    fireEvent.mouseUp(dialog()!);
    expect(dialog()).not.toBeNull();
    clickBackdrop(dialog()!);
    await waitFor(() => expect(dialog()).toBeNull());
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    name = await openDialog();
    expect(name.value).toBe("Brouillon");
    expect(screen.getByText(/Brouillon repris/)).toBeTruthy();
    // Échap (événement « cancel » de la fenêtre) : fermée, brouillon gardé.
    fireEvent.change(name, { target: { value: "Brouillon 2" } });
    fireEvent(dialog()!, new Event("cancel", { cancelable: true }));
    await waitFor(() => expect(dialog()).toBeNull());
    name = await openDialog();
    expect(name.value).toBe("Brouillon 2");
    fireEvent.click(screen.getByRole("button", { name: "Repartir de zéro" }));
    expect((screen.getByLabelText("Nom du filtre") as HTMLInputElement).value).toBe("");
    fireEvent.change(screen.getByLabelText("Nom du filtre"), { target: { value: "Jeté" } });
    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
    await waitFor(() => expect(dialog()).toBeNull());
    name = await openDialog();
    expect(name.value).toBe("");
    expect(screen.queryByText(/Brouillon repris/)).toBeNull();
    // Sans saisie, fermer ne crée aucun brouillon.
    clickBackdrop(dialog()!);
    await waitFor(() => expect(dialog()).toBeNull());
    expect((await openDialog()).value).toBe("");
  });

  it("le focus revient au bouton qui a ouvert la fenêtre (Échap, clic à côté, Annuler)", async () => {
    show();
    await screen.findByText("Seule");
    const add = screen.getByRole("button", { name: "Ajouter un filtre" });
    for (const close of [
      () => fireEvent(dialog()!, new Event("cancel", { cancelable: true })),
      () => clickBackdrop(dialog()!),
      () => fireEvent.click(screen.getByRole("button", { name: "Annuler" })),
    ]) {
      add.focus();
      fireEvent.click(add);
      const name = await screen.findByLabelText("Nom du filtre");
      name.focus();
      expect(document.activeElement).toBe(name);
      close();
      await waitFor(() => expect(dialog()).toBeNull());
      expect(document.activeElement).toBe(add);
    }
  });

  it("boutons hors de la zone qui défile ; deux colonnes en grand écran", async () => {
    show();
    await openDialog();
    const save = screen.getByRole("button", { name: "Enregistrer" });
    const scroller = screen.getByLabelText("Nom du filtre").closest(".overflow-y-auto")!;
    expect(scroller.className).toContain("lg:grid-cols-2");
    expect(scroller.contains(save)).toBe(false);
    expect(dialog()!.className).toContain("max-h-[calc(100dvh-2rem)]");
  });

  it("400 étiquettes : suggestions bornées et filtrées, clavier (flèches, Entrée, Échap), Exclure ou Garder uniquement", async () => {
    persoLabels = Array.from({ length: 400 }, (_, i) => ({ id: 1000 + i, name: `Étiquette ${i}`, ...look }) as unknown as Label);
    show();
    await openDialog();
    fireEvent.change(screen.getByLabelText("Nom du filtre"), { target: { value: "Gros" } });
    const box = await screen.findByRole("combobox", { name: "Choisir une étiquette" });
    await waitFor(() => expect((box as HTMLInputElement).disabled).toBe(false));
    fireEvent.focus(box);
    const list = screen.getByRole("listbox", { name: "Étiquettes proposées" });
    expect(within(list).getAllByRole("option")).toHaveLength(LABEL_SUGGESTIONS);
    expect(screen.getByText("380 autre(s) : précisez la saisie")).toBeTruthy();
    // Saisie sans accent ni majuscule : « etiquette 39 » → 39 et 390 à 399.
    fireEvent.change(box, { target: { value: "etiquette 39" } });
    expect(within(list).getAllByRole("option").map((o) => o.textContent)).toEqual(["Étiquette 39", ...Array.from({ length: 10 }, (_, i) => `Étiquette 39${i}`)]);
    expect(box.getAttribute("aria-expanded")).toBe("true");
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(box.getAttribute("aria-activedescendant")).toBe(within(list).getByRole("option", { name: "Étiquette 390" }).id);
    fireEvent.keyDown(box, { key: "Enter" });
    const chosen = screen.getByRole("list", { name: "Étiquettes choisies" });
    expect(within(chosen).getByText("Étiquette 390")).toBeTruthy();
    // Choisie : les suggestions se ferment (on voit l'étiquette ajoutée), annonce pour les lecteurs d'écran.
    expect(box.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByText("Étiquette « Étiquette 390 » ajoutée au filtre")).toBeTruthy();
    // Boutons du bas à droite : Annuler puis Enregistrer (tout à droite) ; tri du filtre expliqué.
    const foot = screen.getByRole("button", { name: "Enregistrer" }).parentElement!;
    expect([...foot.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Annuler", "Enregistrer"]);
    expect(screen.getByLabelText(/^Trier les tâches de ce filtre par/)).toBeTruthy();
    // Déjà choisie : plus proposée.
    fireEvent.change(box, { target: { value: "390" } });
    expect(within(list).queryAllByRole("option")).toHaveLength(0);
    expect(screen.getByText("Aucune étiquette ne correspond")).toBeTruthy();
    // Échap ferme les suggestions, pas la fenêtre.
    fireEvent.change(box, { target: { value: "Étiquette 12" } });
    fireEvent.keyDown(box, { key: "Escape" });
    expect(box.getAttribute("aria-expanded")).toBe("false");
    expect(dialog()).not.toBeNull();
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(within(chosen).getByText("Étiquette 12")).toBeTruthy();
    // Garder uniquement : « Sans étiquette » devient indisponible (incompatible).
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Étiquette « Étiquette 12 »" })).getByLabelText("Garder uniquement"));
    expect((screen.getByLabelText(/^Sans étiquette/) as HTMLInputElement).disabled).toBe(true);
    // Retirer une étiquette du filtre.
    fireEvent.click(screen.getByRole("button", { name: "Retirer l'étiquette « Étiquette 390 » du filtre" }));
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url === "/api/task-filters")).toBe(true));
    expect(calls.find((c) => c.method === "POST")!.body).toMatchObject({ name: "Gros", teamId: null, criteria: { hideLabels: [], onlyLabels: [1012], noLabel: false } });
  });

  it("« Sans étiquette » est un critère du filtre", async () => {
    show();
    await openDialog();
    fireEvent.change(screen.getByLabelText("Nom du filtre"), { target: { value: "Nues" } });
    fireEvent.click(screen.getByLabelText(/^Sans étiquette/));
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url === "/api/task-filters")).toBe(true));
    expect(calls.find((c) => c.method === "POST")!.body).toMatchObject({ criteria: { noLabel: true } });
  });
});

describe("environnement : Mes tâches ou une équipe, jamais de mélange", () => {
  it("espace d'équipe : seulement ses filtres et ses étiquettes ; un nouveau filtre y est rangé", async () => {
    filters = [filter({ id: 3, name: "Perso" }), filter({ id: 4, name: "De l'équipe", teamId: 9 }), filter({ id: 5, name: "Autre équipe", teamId: 8 })];
    show(9);
    expect(await screen.findByRole("button", { name: "De l'équipe" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Perso" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Autre équipe" })).toBeNull();
    await openDialog();
    expect(screen.getByText(/Environnement : équipe « Compta »/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Nom du filtre"), { target: { value: "Caisse" } });
    const box = screen.getByRole("combobox", { name: "Choisir une étiquette" });
    await waitFor(() => expect((box as HTMLInputElement).disabled).toBe(false));
    fireEvent.focus(box);
    expect(within(screen.getByRole("listbox")).getAllByRole("option").map((o) => o.textContent)).toEqual(["Caisse"]); // pas « Réunion » (perso)
    fireEvent.click(screen.getByRole("option", { name: "Caisse" }));
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url === "/api/task-filters")).toBe(true));
    expect(calls.find((c) => c.method === "POST")!.body).toMatchObject({ teamId: 9, criteria: { hideLabels: [70] } });
  });

  it("Mes tâches : pas les filtres des équipes", async () => {
    filters = [filter({ id: 3, name: "Perso" }), filter({ id: 4, name: "De l'équipe", teamId: 9 })];
    show();
    expect(await screen.findByRole("button", { name: "Perso" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "De l'équipe" })).toBeNull();
  });
});
