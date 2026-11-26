import type { Task } from "@vaeom/shared";
import { DEFAULT_PREFS } from "@vaeom/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DayPlanner, type PlannerValue } from "../src/components/DayPlanner";
import type { Slot } from "../src/lib/planning";

const task = (x: Partial<Task>) => ({
  id: 1, title: "T", date: "2026-12-01", startTime: null, endTime: null, status: "a_faire", cancelled: false, labels: [], assignees: [], people: [], ...x,
}) as unknown as Task;

let tasks: Task[] = [];
const urls: string[] = [];
beforeEach(() => {
  tasks = [];
  urls.length = 0;
  try { localStorage.clear(); } catch { /* sans stockage */ }
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    urls.push(url);
    const body = url.startsWith("/api/calendar/context") ? { timezone: "Europe/Paris", today: "2026-11-30", now: "2026-11-30T08:00" }
      : url.startsWith("/api/auth/preferences") ? DEFAULT_PREFS
      : url.startsWith("/api/tasks") ? tasks
      : [];
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Formulaire minimal : le planning lit ses valeurs et les remplit au clic, comme TaskDialog. */
function Harness({ initial, taskId, readOnly = false, spy }: { initial: PlannerValue; taskId?: number; readOnly?: boolean; spy?: (s: Slot) => void }) {
  const [v, setV] = useState(initial);
  const [qc] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  return (
    <QueryClientProvider client={qc}>
      <output data-testid="form">{`${v.date}|${v.startTime}|${v.endTime}`}</output>
      <DayPlanner value={v} taskId={taskId} teamId={null} meId={7} readOnly={readOnly}
        onPlace={(s) => { spy?.(s); setV((x) => ({ ...x, date: s.date, startTime: s.startTime ?? "", endTime: s.endTime ?? "" })); }} />
    </QueryClientProvider>
  );
}

describe("planning du formulaire de tâche", () => {
  it("clic sur un créneau : jour, début et fin remplis au quart d'heure, durée conservée", async () => {
    render(<Harness initial={{ title: "Bilan", date: "2026-12-01", startTime: "09:00", endTime: "10:30", estimate: null }} />);
    const hour = await screen.findByRole("button", { name: "Placer la tâche le Mardi 1 décembre 2026 à 14:00" });
    // Souris à mi-hauteur de la case de 14 h (40 px par heure) : 14:30.
    fireEvent.click(hour, { detail: 1, clientY: 20 });
    expect(screen.getByTestId("form").textContent).toBe("2026-12-01|14:30|16:00");
    // Clavier (detail = 0) : début de l'heure ; ligne « Journée » : sans heure.
    fireEvent.click(screen.getByRole("button", { name: "Placer la tâche le Mardi 1 décembre 2026 à 10:00" }));
    expect(screen.getByTestId("form").textContent).toBe("2026-12-01|10:00|11:30");
    fireEvent.click(screen.getByRole("button", { name: /^Placer la tâche sur la journée du Mardi 1 décembre 2026/ }));
    expect(screen.getByTestId("form").textContent).toBe("2026-12-01||");
  });

  it("sans date : départ aujourd'hui (fuseau de l'instance) ; durée = estimation ; jour suivant", async () => {
    const spy = vi.fn();
    render(<Harness initial={{ date: "", startTime: "", endTime: "", estimate: 45 }} spy={spy} />);
    expect(await screen.findByText("Lundi 30 novembre 2026")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Jour suivant" }));
    fireEvent.click(screen.getByRole("button", { name: "Placer la tâche le Mardi 1 décembre 2026 à 9:00" }));
    expect(spy).toHaveBeenCalledWith({ date: "2026-12-01", startTime: "09:00", endTime: "09:45" });
  });

  it("avertissement de chevauchement en direct ; charge du jour", async () => {
    tasks = [task({ id: 2, title: "Réunion", startTime: "10:00", endTime: "11:00" })];
    render(<Harness initial={{ date: "2026-12-01", startTime: "08:00", endTime: "09:00", estimate: null }} />);
    expect(await screen.findByText("2 h prévues sur 10 h")).toBeTruthy();
    expect(screen.queryByText(/Chevauche/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Placer la tâche le Mardi 1 décembre 2026 à 10:00" }));
    const live = document.querySelector("[aria-live='polite']")!;
    expect(live.textContent).toContain("Chevauche « Réunion » (10:00–11:00)");
    expect(live.textContent).toContain("l'enregistrement reste possible");
  });

  it("la version enregistrée de la tâche modifiée n'est pas dessinée en double ni comptée", async () => {
    tasks = [task({ id: 5, title: "Moi", startTime: "09:00", endTime: "10:00" }), task({ id: 6, title: "Autre", startTime: "15:00", endTime: "16:00" })];
    render(<Harness taskId={5} initial={{ title: "Moi", date: "2026-12-01", startTime: "11:00", endTime: "12:00", estimate: null }} />);
    await screen.findByText("2 h prévues sur 10 h");
    expect(document.querySelector("[data-task='5']")).toBeNull();
    expect(document.querySelector("[data-task='6']")).not.toBeNull();
    expect(document.querySelectorAll("[data-ghost]")).toHaveLength(1);
    expect(document.querySelector("[aria-live='polite']")!.textContent).not.toContain("Chevauche");
    expect(urls.some((u) => u.startsWith("/api/tasks?") && u.includes("owner=7"))).toBe(true);
  });

  it("lecture seule sans droit de replanifier : aucun créneau cliquable, mention affichée", async () => {
    const spy = vi.fn();
    render(<Harness readOnly spy={spy} initial={{ date: "2026-12-01", startTime: "09:00", endTime: "10:00", estimate: null }} />);
    expect(await screen.findByText(/Lecture seule : vous n'avez pas le droit de replanifier/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Placer la tâche/ })).toBeNull();
    expect(spy).not.toHaveBeenCalled();
    // La navigation reste possible.
    fireEvent.click(screen.getByRole("button", { name: "Jour suivant" }));
    expect(screen.getByText("Mercredi 2 décembre 2026")).toBeTruthy();
  });

  it("1 j / 2 j / 3 j mémorisé ; la vue suit la date saisie", async () => {
    render(<Harness initial={{ date: "2026-12-01", startTime: "", endTime: "", estimate: null }} />);
    fireEvent.click(await screen.findByRole("button", { name: "3 jours" }));
    expect(localStorage.getItem("vaeom.planif.jours")).toBe("3");
    expect(screen.getByRole("button", { name: "3 jours" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getAllByRole("button", { name: /^Placer la tâche sur la journée/ })).toHaveLength(3);
    // Clic sur le 3e jour : la vue ne saute pas (le 1er jour reste le 1er décembre).
    fireEvent.click(screen.getByRole("button", { name: /^Placer la tâche sur la journée du Jeudi 3 décembre 2026/ }));
    expect(screen.getByTestId("form").textContent).toBe("2026-12-03||");
    expect(screen.getByRole("button", { name: /^Placer la tâche sur la journée du Mardi 1 décembre 2026/ })).toBeTruthy();
  });
});
