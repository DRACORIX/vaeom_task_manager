import { DEFAULT_PREFS, type Me, type Task } from "@vaeom/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { moveSlot, sameSlot } from "../src/lib/planning";
import { Agenda } from "../src/pages/Agenda";

const me = { id: 2, username: "alice", displayName: "Alice Martin", role: "user", csrfToken: "x", mustChangePassword: false } as unknown as Me;

const task = (x: Partial<Task>): Task => ({
  id: 1, title: "T", description: "", status: "a_faire", important: false, date: null, startTime: null, endTime: null, deadlineDate: null, deadlineTime: null,
  estimateMinutes: null, teamId: null, ownerId: 2, ownerName: "Alice Martin", labels: [], reminders: [], canEdit: true, canReschedule: true, canDelete: true,
  canLabel: true, cancelled: false, doneAt: null, archivedAt: null, checklist: [], canCheck: true, canArchive: false, canCancel: true, canRestore: false,
  assignees: [], assignment: null, people: [], mine: true, seriesId: null, recurrenceSummary: null, createdAt: "2026-11-01T08:00:00Z", updatedAt: "2026-11-01T08:00:00Z",
  ...x,
}) as Task;

const reunion = task({ id: 10, title: "Réunion", date: "2026-12-01", startTime: "09:00", endTime: "10:00" });
const figee = task({ id: 11, title: "Figée", date: "2026-12-03", startTime: "11:00", endTime: "12:00", canReschedule: false });
const rapport = task({ id: 12, title: "Rédiger le rapport" });
const faite = task({ id: 13, title: "Déjà faite", status: "fait" });
const verrou = task({ id: 14, title: "Verrouillée", canReschedule: false });
const serie = task({ id: 15, title: "Point hebdo", date: "2026-12-04", seriesId: 3 });

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];
let patchError: string | null = null;

function fakeServer() {
  calls = [];
  patchError = null;
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(init.body as string) : undefined;
    calls.push({ url, method, body });
    if (url.startsWith("/api/calendar/context")) return json({ timezone: "Europe/Paris", today: "2026-12-01", now: "2026-12-01T07:00:00Z" });
    if (url.startsWith("/api/auth/preferences")) return json({ ...DEFAULT_PREFS, workHoursOnly: true, dayStart: "08:00", dayEnd: "18:00", onboarded: true, introPerso: true });
    if (url.startsWith("/api/teams/mine")) return json([]);
    if (url.startsWith("/api/shares")) return json({ given: [], received: [] });
    if (url.startsWith("/api/calendar/holidays") || url.startsWith("/api/absences")) return json([]);
    if (method === "PATCH" && url.startsWith("/api/tasks/")) {
      if (patchError) return json({ error: patchError }, 403);
      const id = Number(url.split("/").at(-1));
      const t = [reunion, figee, rapport, serie].find((x) => x.id === id)!;
      return json({ ...t, ...body });
    }
    if (url.startsWith("/api/tasks?")) {
      const q = new URLSearchParams(url.split("?")[1]);
      // Sans période : toutes les tâches du calendrier (choix d'une tâche à caler).
      return json(q.has("from") ? [reunion, figee, serie] : [reunion, figee, rapport, faite, verrou, serie]);
    }
    return json({});
  });
  vi.stubGlobal("fetch", fetch);
}
const patches = () => calls.filter((c) => c.method === "PATCH");

function show(view: "mois" | "semaine") {
  localStorage.setItem("agenda.vue", JSON.stringify(view));
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><Agenda me={me} /></MemoryRouter>
    </QueryClientProvider>,
  );
}

/** Données glissées, comme le navigateur les transmet entre dragstart et drop. */
function dataTransfer() {
  const store = new Map<string, string>();
  return {
    setData: (k: string, v: string) => void store.set(k, v), getData: (k: string) => store.get(k) ?? "",
    get types() { return [...store.keys()]; }, dropEffect: "none", effectAllowed: "all",
  };
}
/** Case d'un jour en vue mois : celle qui contient le bouton « Voir le … ». */
const dayCell = async (label: RegExp) => (await screen.findByRole("button", { name: label })).closest("div[title]") as HTMLElement;

beforeAll(() => {
  // jsdom : ni fenêtre modale native, ni ResizeObserver, ni DragEvent (sans lui, clientY serait perdu).
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute("open"); };
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  if (!("DragEvent" in window)) (window as unknown as { DragEvent: typeof MouseEvent }).DragEvent = class extends MouseEvent {};
});
beforeEach(() => {
  localStorage.clear();
  fakeServer();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("déplacer une tâche : créneau d'arrivée", () => {
  it("jour seul : heures conservées ; journée : heures retirées ; créneau : durée conservée ; même place reconnue", () => {
    expect(moveSlot(reunion, "2026-12-05")).toEqual({ date: "2026-12-05", startTime: "09:00", endTime: "10:00" });
    expect(moveSlot(reunion, "2026-12-05", null)).toEqual({ date: "2026-12-05", startTime: null, endTime: null });
    expect(moveSlot(reunion, "2026-12-05", "14:15")).toEqual({ date: "2026-12-05", startTime: "14:15", endTime: "15:15" });
    expect(sameSlot(moveSlot(reunion, "2026-12-01")!, { date: "2026-12-01", startTime: "09:00", endTime: "10:00" })).toBe(true);
  });
});

describe("agenda : case vide, caler, glisser-déposer", () => {
  it("clic sur une case vide : menu à deux choix, Échap le ferme", async () => {
    show("mois");
    fireEvent.click(await dayCell(/Voir le Mardi 15 décembre 2026/i));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getAllByRole("menuitem").map((b) => b.textContent)).toEqual(["Nouvelle tâche ici", "Caler une tâche existante…"]);
    expect(document.activeElement).toBe(within(menu).getByRole("menuitem", { name: "Nouvelle tâche ici" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("caler une tâche : liste filtrée (à planifier d'abord), recherche, confirmation puis PATCH du jour", async () => {
    show("mois");
    fireEvent.click(await dayCell(/Voir le Mardi 15 décembre 2026/i));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Caler une tâche existante/ }));
    const picker = await screen.findByRole("dialog", { name: "Caler une tâche" });
    await within(picker).findByRole("button", { name: /Rédiger le rapport/ });
    // Ni les tâches faites, ni celles sans le droit « replanifier ».
    const names = within(picker).getAllByRole("button").map((b) => b.textContent ?? "").filter((t) => t !== "");
    expect(names.some((n) => n.includes("Déjà faite") || n.includes("Verrouillée") || n.includes("Figée"))).toBe(false);
    expect(within(within(picker).getByRole("region", { name: "À planifier" })).getAllByRole("button").map((b) => b.textContent)).toEqual(["Rédiger le rapportà planifier"]);
    fireEvent.change(within(picker).getByRole("searchbox"), { target: { value: "redig" } });
    expect(within(picker).queryByRole("button", { name: /Réunion/ })).toBeNull();
    fireEvent.click(within(picker).getByRole("button", { name: /Rédiger le rapport/ }));
    const confirm = await screen.findByRole("dialog", { name: /Caler « Rédiger le rapport » au mardi 15 décembre 2026 \?/ });
    fireEvent.click(within(confirm).getByRole("button", { name: "Déplacer" }));
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(patches()[0]).toMatchObject({ url: "/api/tasks/12", body: { date: "2026-12-15", startTime: null, endTime: null } });
  });

  it("glisser une tâche sur un créneau (semaine) : heure arrondie à 15 min, durée conservée, confirmation puis PATCH", async () => {
    const { container } = show("semaine");
    const block = await screen.findByRole("button", { name: /09:00–10:00 Réunion/ });
    expect(block.getAttribute("draggable")).toBe("true");
    const dt = dataTransfer();
    fireEvent.dragStart(block, { dataTransfer: dt, clientY: 0 });
    const col = container.querySelector<HTMLElement>("[data-jour='2026-12-02']")!;
    // Grille de 8 h à 18 h, 48 px par heure : 300 px = 6 h 15 après 8 h → 14:15.
    fireEvent.dragOver(col, { dataTransfer: dt, clientY: 300 });
    fireEvent.drop(col, { dataTransfer: dt, clientY: 300 });
    const confirm = await screen.findByRole("dialog", { name: /Déplacer « Réunion » du mardi 1 décembre 2026, 09:00–10:00 au mercredi 2 décembre 2026, 14:15–15:15 \?/ });
    fireEvent.click(within(confirm).getByRole("button", { name: "Déplacer" }));
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(patches()[0]).toMatchObject({ url: "/api/tasks/10", body: { date: "2026-12-02", startTime: "14:15", endTime: "15:15" } });
  });

  it("glisser sur un autre jour (vue mois) : heures conservées ; tâche récurrente signalée", async () => {
    show("mois");
    const chip = await screen.findByRole("button", { name: "Point hebdo, tâche récurrente" });
    const dt = dataTransfer();
    fireEvent.dragStart(chip, { dataTransfer: dt });
    const target = await dayCell(/Voir le Jeudi 10 décembre 2026/i);
    fireEvent.dragOver(target, { dataTransfer: dt });
    fireEvent.drop(target, { dataTransfer: dt });
    const confirm = await screen.findByRole("dialog", { name: /Déplacer « Point hebdo » du vendredi 4 décembre 2026 au jeudi 10 décembre 2026 \?/ });
    expect(confirm.textContent).toContain("seule cette occurrence change de place");
    fireEvent.click(within(confirm).getByRole("button", { name: "Déplacer" }));
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(patches()[0]!.body).toEqual({ date: "2026-12-10", startTime: null, endTime: null });
  });

  it("sans le droit « replanifier » : pas déplaçable, un dépôt ne fait rien", async () => {
    const { container } = show("semaine");
    const block = await screen.findByRole("button", { name: /11:00–12:00 Figée/ });
    expect(block.getAttribute("draggable")).toBe("false");
    const dt = dataTransfer();
    dt.setData("text/x-vaeom-task", "11");
    fireEvent.dragStart(block, { dataTransfer: dt });
    const col = container.querySelector<HTMLElement>("[data-jour='2026-12-02']")!;
    fireEvent.dragOver(col, { dataTransfer: dt, clientY: 100 });
    fireEvent.drop(col, { dataTransfer: dt, clientY: 100 });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(patches()).toHaveLength(0);
  });

  it("annuler la confirmation (bouton ou Échap) : aucun appel ; déposer au même endroit : rien", async () => {
    const { container } = show("semaine");
    const block = await screen.findByRole("button", { name: /09:00–10:00 Réunion/ });
    const col = container.querySelector<HTMLElement>("[data-jour='2026-12-03']")!;
    let dt = dataTransfer();
    fireEvent.dragStart(block, { dataTransfer: dt, clientY: 0 });
    fireEvent.drop(col, { dataTransfer: dt, clientY: 96 });
    fireEvent.click(within(await screen.findByRole("dialog", { name: /Déplacer « Réunion »/ })).getByRole("button", { name: "Annuler" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    dt = dataTransfer();
    fireEvent.dragStart(block, { dataTransfer: dt, clientY: 0 });
    fireEvent.drop(col, { dataTransfer: dt, clientY: 96 });
    fireEvent(await screen.findByRole("dialog", { name: /Déplacer « Réunion »/ }), new Event("cancel", { cancelable: true }));
    expect(screen.queryByRole("dialog")).toBeNull();
    // Même jour, même heure (9 h = 48 px après 8 h) : aucune confirmation.
    dt = dataTransfer();
    fireEvent.dragStart(block, { dataTransfer: dt, clientY: 0 });
    fireEvent.drop(container.querySelector<HTMLElement>("[data-jour='2026-12-01']")!, { dataTransfer: dt, clientY: 48 });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(patches()).toHaveLength(0);
  });

  it("erreur du serveur : affichée, la confirmation reste ouverte", async () => {
    show("mois");
    const chip = await screen.findByRole("button", { name: "Point hebdo, tâche récurrente" });
    patchError = "Droit insuffisant sur ce calendrier";
    const dt = dataTransfer();
    fireEvent.dragStart(chip, { dataTransfer: dt });
    fireEvent.drop(await dayCell(/Voir le Jeudi 10 décembre 2026/i), { dataTransfer: dt });
    const confirm = await screen.findByRole("dialog", { name: /Déplacer « Point hebdo »/ });
    fireEvent.click(within(confirm).getByRole("button", { name: "Déplacer" }));
    expect((await within(confirm).findByRole("alert")).textContent).toContain("Droit insuffisant");
    expect(screen.getByRole("dialog", { name: /Déplacer « Point hebdo »/ })).toBeTruthy();
  });
});
