import { DEFAULT_PREFS, type Me, type Task } from "@vaeom/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { RouterProvider, createMemoryRouter } from "react-router";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TaskDialog } from "../src/components/TaskDialog";
import { ToastProvider } from "../src/components/Toast";
import { ghostOf } from "../src/components/DayPlanner";
import { moveSlot, plannedMinutes, sameSlot, slotOf, timesText, warningsFor } from "../src/lib/planning";
import { Agenda } from "../src/pages/Agenda";

// Plusieurs créneaux le même jour (ADR-011) : planning, agenda, formulaire.

const me = { id: 2, username: "alice", displayName: "Alice Martin", role: "user", csrfToken: "x", mustChangePassword: false } as unknown as Me;
const S = (a: string, b: string) => ({ startTime: a, endTime: b });
const TROIS = [S("11:00", "12:00"), S("15:00", "16:00"), S("18:00", "19:00")];

const task = (x: Partial<Task>): Task => ({
  id: 1, title: "T", description: "", descriptionComplete: true, status: "a_faire", important: false, date: null, startTime: null, endTime: null, deadlineDate: null, deadlineTime: null,
  estimateMinutes: null, teamId: null, ownerId: 2, ownerName: "Alice Martin", labels: [], reminders: [], canEdit: true, canReschedule: true, canDelete: true,
  canLabel: true, cancelled: false, doneAt: null, archivedAt: null, checklist: [], canCheck: true, canArchive: false, canCancel: true, canRestore: false,
  assignees: [], assignment: null, people: [], mine: true, seriesId: null, recurrenceSummary: null, createdAt: "2026-11-01T08:00:00Z", updatedAt: "2026-11-01T08:00:00Z",
  ...x,
}) as Task;

const garde = task({ id: 20, title: "Garde", date: "2026-12-01", startTime: "11:00", endTime: "19:00", slots: TROIS });
const reunion = task({ id: 21, title: "Réunion", date: "2026-12-01", startTime: "13:00", endTime: "14:00", slots: [S("13:00", "14:00")] });
const point = task({ id: 22, title: "Point", date: "2026-12-01", startTime: "15:30", endTime: "15:45" });

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];
let shown: Task[] = [];
function fakeServer() {
  calls = [];
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(init.body as string) : undefined;
    calls.push({ url, method, body });
    if (url.startsWith("/api/calendar/context")) return json({ timezone: "Europe/Paris", today: "2026-12-01", now: "2026-12-01T07:00:00Z" });
    if (url.startsWith("/api/auth/preferences")) return json({ ...DEFAULT_PREFS, workHoursOnly: true, dayStart: "08:00", dayEnd: "20:00", onboarded: true, introPerso: true });
    if (url.startsWith("/api/teams/mine")) return json([]);
    if (url.startsWith("/api/shares")) return json({ given: [], received: [] });
    if (url.startsWith("/api/calendar/holidays") || url.startsWith("/api/absences") || url.startsWith("/api/labels")) return json([]);
    if (method === "PATCH" && url.startsWith("/api/tasks/")) return json({ ...garde, ...body, startTime: body.slots?.[0]?.startTime ?? garde.startTime, endTime: body.slots?.at(-1)?.endTime ?? garde.endTime });
    if (method === "POST" && url === "/api/tasks") return json(task({ id: 99, ...body }), 201);
    if (url.startsWith("/api/tasks")) return json(shown);
    return json({});
  }));
}
const patches = () => calls.filter((c) => c.method === "PATCH");

function dataTransfer() {
  const store = new Map<string, string>();
  return {
    setData: (k: string, v: string) => void store.set(k, v), getData: (k: string) => store.get(k) ?? "",
    get types() { return [...store.keys()]; }, dropEffect: "none", effectAllowed: "all",
  };
}

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute("open"); };
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  if (!("DragEvent" in window)) (window as unknown as { DragEvent: typeof MouseEvent }).DragEvent = class extends MouseEvent {};
});
beforeEach(() => {
  localStorage.clear();
  shown = [garde, reunion];
  fakeServer();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("créneaux : planning (charge, conflits, déplacement)", () => {
  it("charge = somme des créneaux, pas l'enveloppe ; texte des heures", () => {
    expect(plannedMinutes(garde)).toBe(180); // et non 8 h (11:00-19:00)
    expect(plannedMinutes(reunion)).toBe(60);
    expect(plannedMinutes(task({ estimateMinutes: 45 }))).toBe(45);
    expect(timesText(garde)).toBe("11:00–12:00, 15:00–16:00, 18:00–19:00");
    expect(timesText(reunion)).toBe("13:00–14:00");
  });

  it("conflits par créneau : un trou entre deux créneaux n'est pas un chevauchement", () => {
    // 13:00-14:00 est dans l'enveloppe de « Garde » mais entre deux créneaux : rien.
    expect(warningsFor({ date: "2026-12-01", startTime: "13:00", endTime: "14:00" }, { tasks: [garde] })).toEqual([]);
    expect(warningsFor({ date: "2026-12-01", startTime: "15:30", endTime: "15:45" }, { tasks: [garde] }).map((w) => w.text)).toEqual(["Chevauche « Garde » (15:00–16:00)"]);
    // Tâche à plusieurs créneaux déplacée : chacun de ses créneaux est vérifié.
    const to = moveSlot(garde, "2026-12-01", "12:30")!;
    expect(warningsFor(to, { tasks: [reunion, point], exceptId: garde.id }).map((w) => w.text)).toEqual(["Chevauche « Réunion » (13:00–14:00)"]);
  });

  it("déplacer un bloc décale tous les créneaux ; débordement refusé ; même place reconnue", () => {
    // Bloc 2 (15:00) posé à 16:00 : +1 h pour tous.
    expect(moveSlot(garde, "2026-12-02", "16:00", 1)).toEqual({ date: "2026-12-02", startTime: "12:00", endTime: "20:00", slots: [S("12:00", "13:00"), S("16:00", "17:00"), S("19:00", "20:00")] });
    expect(moveSlot(garde, "2026-12-02")).toMatchObject({ date: "2026-12-02", slots: TROIS });
    expect(moveSlot(garde, "2026-12-02", null)).toEqual({ date: "2026-12-02", startTime: null, endTime: null, slots: [] });
    expect(moveSlot(garde, "2026-12-02", "22:00", 2)).toMatchObject({ slots: [S("15:00", "16:00"), S("19:00", "20:00"), S("22:00", "23:00")] });
    expect(moveSlot(garde, "2026-12-02", "23:30", 2)).toBeNull(); // 23:30-00:30 déborderait
    expect(sameSlot(moveSlot(garde, "2026-12-01")!, slotOf(garde))).toBe(true);
    expect(sameSlot(moveSlot(garde, "2026-12-01", "15:15", 1)!, slotOf(garde))).toBe(false);
  });

  it("planning du formulaire : un bloc fantôme par créneau complet, triés", () => {
    expect(ghostOf({ date: "2026-12-01", startTime: "15:00", endTime: "16:00", estimate: null, extra: [S("11:00", "12:00"), S("18:00", "")] }))
      .toEqual({ date: "2026-12-01", startTime: "11:00", endTime: "16:00", slots: [S("11:00", "12:00"), S("15:00", "16:00")] });
  });
});

describe("créneaux : agenda", () => {
  function show() {
    localStorage.setItem("agenda.vue", JSON.stringify("semaine"));
    // Routeur de données : le formulaire ouvert depuis l'agenda demande avant de quitter (useBlocker).
    const router = createMemoryRouter([{ path: "/", element: <Agenda me={me} /> }]);
    return render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ToastProvider><RouterProvider router={router} /></ToastProvider>
      </QueryClientProvider>,
    );
  }

  it("un bloc par créneau, avec « créneau 2/3 », chacun ouvre la même tâche", async () => {
    const { container } = show();
    const blocks = await screen.findAllByRole("button", { name: /Garde, créneau \d sur 3/ });
    expect(blocks.map((b) => b.getAttribute("aria-label"))).toEqual([
      "11:00–12:00 Garde, créneau 1 sur 3", "15:00–16:00 Garde, créneau 2 sur 3", "18:00–19:00 Garde, créneau 3 sur 3",
    ]);
    expect(container.querySelectorAll("[data-creneau]").length).toBe(3);
    expect(blocks[1]!.textContent).toContain("créneau 2/3");
    fireEvent.click(blocks[2]!);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText<HTMLInputElement>("Début").value).toBe("11:00");
    expect(within(dialog).getByLabelText<HTMLInputElement>("Début du créneau 3").value).toBe("18:00");
  });

  it("glisser le 2e créneau : tous suivent, confirmation puis PATCH des créneaux ; débordement refusé", async () => {
    const { container } = show();
    const block = await screen.findByRole("button", { name: "15:00–16:00 Garde, créneau 2 sur 3" });
    let dt = dataTransfer();
    fireEvent.dragStart(block, { dataTransfer: dt, clientY: 0 });
    const col = container.querySelector<HTMLElement>("[data-jour='2026-12-02']")!;
    // Grille de 8 h à 20 h, 48 px par heure : 384 px = 8 h après 8 h → 16:00.
    fireEvent.dragOver(col, { dataTransfer: dt, clientY: 384 });
    fireEvent.drop(col, { dataTransfer: dt, clientY: 384 });
    const confirm = await screen.findByRole("dialog", { name: /Déplacer « Garde » du mardi 1 décembre 2026, 11:00–12:00, 15:00–16:00, 18:00–19:00 au mercredi 2 décembre 2026, 12:00–13:00, 16:00–17:00, 19:00–20:00 \?/ });
    fireEvent.click(within(confirm).getByRole("button", { name: "Déplacer" }));
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(patches()[0]).toMatchObject({ url: "/api/tasks/20", body: { date: "2026-12-02", slots: [S("12:00", "13:00"), S("16:00", "17:00"), S("19:00", "20:00")] } });
    dt = dataTransfer();
    const first = await screen.findByRole("button", { name: "11:00–12:00 Garde, créneau 1 sur 3" });
    fireEvent.dragStart(first, { dataTransfer: dt, clientY: 0 });
    // 1er créneau posé à 19:00 : le 3e irait de 02:00 à 03:00 le lendemain → refusé, sans confirmation.
    fireEvent.dragOver(col, { dataTransfer: dt, clientY: 528 });
    fireEvent.drop(col, { dataTransfer: dt, clientY: 528 });
    expect(await screen.findByText(/n'a pas été déplacée : un de ses créneaux déborderait sur un autre jour/)).toBeTruthy();
    expect(patches()).toHaveLength(1);
  });
});

describe("créneaux : formulaire", () => {
  function openForm(t?: Task) {
    const router = createMemoryRouter([{ path: "/", element: <TaskDialog task={t} draft={t ? undefined : { date: "2026-12-01", startTime: "11:00", endTime: "12:00" }} teams={[]} meId={2} onClose={() => {}} /> }]);
    return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><RouterProvider router={router} /></QueryClientProvider>);
  }

  it("ajouter un créneau, erreur claire de chevauchement, retirer un créneau ; envoi trié", async () => {
    openForm();
    fireEvent.change(await screen.findByLabelText(/^Titre/), { target: { value: "Garde" } });
    fireEvent.click(screen.getByRole("button", { name: "Ajouter un créneau" }));
    // Nouvelle ligne : une heure après la fin du dernier créneau.
    expect(screen.getByLabelText<HTMLInputElement>("Début du créneau 2").value).toBe("13:00");
    // Le focus clavier va sur la ligne ajoutée.
    expect(document.activeElement).toBe(screen.getByLabelText("Début du créneau 2"));
    fireEvent.change(screen.getByLabelText("Début du créneau 2"), { target: { value: "11:30" } });
    expect(await screen.findByText("Les créneaux 1 et 2 se chevauchent")).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Ajouter" }).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Retirer le créneau 2" }));
    expect(screen.queryByLabelText("Début du créneau 2")).toBeNull();
    expect(screen.queryByText("Les créneaux 1 et 2 se chevauchent")).toBeNull();
    // Deux créneaux saisis dans le désordre : envoyés triés, startTime / endTime = enveloppe.
    fireEvent.click(screen.getByRole("button", { name: "Ajouter un créneau" }));
    fireEvent.change(screen.getByLabelText("Début du créneau 2"), { target: { value: "08:00" } });
    fireEvent.change(screen.getByLabelText("Fin du créneau 2"), { target: { value: "09:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(calls.find((c) => c.method === "POST")!.body).toMatchObject({ date: "2026-12-01", startTime: "08:00", endTime: "12:00", slots: [S("08:00", "09:00"), S("11:00", "12:00")] });
  });

  it("fin manquante avec plusieurs créneaux : message ; tâche à un seul créneau : envoi inchangé (sans slots)", async () => {
    openForm();
    fireEvent.change(await screen.findByLabelText(/^Titre/), { target: { value: "Garde" } });
    fireEvent.click(screen.getByRole("button", { name: "Ajouter un créneau" }));
    fireEvent.change(screen.getByLabelText("Fin du créneau 2"), { target: { value: "" } });
    expect(await screen.findByText("Créneau 2 : indiquez l'heure de fin")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retirer le créneau 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    const body = calls.find((c) => c.method === "POST")!.body as Record<string, unknown>;
    expect(body).toMatchObject({ startTime: "11:00", endTime: "12:00" });
    expect("slots" in body).toBe(false);
  });

  it("tâche à plusieurs créneaux revenue à un seul : slots envoyé (le serveur ne décale rien)", async () => {
    openForm(garde);
    fireEvent.click(await screen.findByRole("button", { name: "Retirer le créneau 3" }));
    fireEvent.click(screen.getByRole("button", { name: "Retirer le créneau 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(patches()[0]!.body).toMatchObject({ startTime: "11:00", endTime: "12:00", slots: [S("11:00", "12:00")] });
  });
});
