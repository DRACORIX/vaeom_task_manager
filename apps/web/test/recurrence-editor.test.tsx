import type { RecurrenceInput } from "@vaeom/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RecurrenceEditor, ScopePrompt, defaultRecurrence, ruleProblem } from "../src/components/RecurrenceEditor";

const calls: { url: string; body: unknown }[] = [];
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  calls.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, body: init.body ? JSON.parse(String(init.body)) : null });
    return new Response(JSON.stringify({ summary: "x", dates: ["2026-12-01", "2026-12-03", "2026-12-08", "2026-12-10", "2026-12-15"], until: null }), { status: 200, headers: { "content-type": "application/json" } });
  }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function Harness({ initial, spy }: { initial: RecurrenceInput; spy?: (r: RecurrenceInput) => void }) {
  const [v, setV] = useState(initial);
  const [qc] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={qc}>
      <RecurrenceEditor value={v} onChange={(r) => { setV(r); spy?.(r); }} date="2026-12-01" teamId={null} />
    </QueryClientProvider>
  );
}

describe("éditeur de répétition", () => {
  it("par défaut : chaque semaine le jour de la tâche ; boutons-bascule accessibles, résumé en français", () => {
    expect(defaultRecurrence("2026-12-01")).toEqual({ freq: "semaine", interval: 1, weekdays: [2], end: { type: "jamais" } });
    const spy = vi.fn();
    render(<Harness initial={defaultRecurrence("2026-12-01")} spy={spy} />);
    const tue = screen.getByRole("button", { name: "Mardi" });
    expect(tue.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("group", { name: "Jours de la semaine" }).textContent).toBe("LMMJVSD");
    fireEvent.click(screen.getByRole("button", { name: "Jeudi" }));
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ weekdays: [2, 4] }));
    expect(screen.getByText("Toutes les semaines le mardi et le jeudi")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Du lundi au vendredi" }));
    expect(screen.getByText("Toutes les semaines du lundi au vendredi")).toBeTruthy();
    // Aucun jour : règle refusée, message clair (le serveur refuse aussi).
    for (const d of ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi"]) fireEvent.click(screen.getByRole("button", { name: d }));
    expect(screen.getByText(/Choisissez au moins un jour/)).toBeTruthy();
  });

  it("mensuel : jour du mois, n-ième jour, jours ouvrés ; intervalle et nombre bornés", () => {
    const spy = vi.fn();
    render(<Harness initial={defaultRecurrence("2026-12-01")} spy={spy} />);
    fireEvent.change(screen.getByLabelText("Fréquence"), { target: { value: "mois" } });
    expect(spy).toHaveBeenLastCalledWith({ freq: "mois", interval: 1, monthly: { mode: "jour", day: 1 }, end: { type: "jamais" } });
    expect(screen.getByText("Tous les mois le 1er")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Jour du mois"), { target: { value: "31" } });
    expect(screen.getByText("Tous les mois le 31 (ou le dernier jour du mois)")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Le dernier jour ouvré"));
    expect(screen.getByText("Tous les mois le dernier jour ouvré")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Tous les"), { target: { value: "99" } });
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ interval: 12 }));
    fireEvent.click(screen.getByLabelText(/Après/));
    fireEvent.change(screen.getByLabelText("Nombre d'occurrences"), { target: { value: "5000" } });
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ end: { type: "nombre", count: 1000 } }));
    fireEvent.change(screen.getByLabelText("Fréquence"), { target: { value: "jour" } });
    fireEvent.click(screen.getByLabelText(/Jours ouvrés seulement/));
    expect(screen.getByText("Tous les 12 jours (jours ouvrés seulement), 1000 fois")).toBeTruthy();
  });

  it("aperçu : demandé au serveur après une pause, 5 dates affichées ; la tâche est calée sur la première", async () => {
    render(<Harness initial={{ freq: "semaine", interval: 1, weekdays: [2, 4], end: { type: "jamais" } }} />);
    await act(async () => { vi.advanceTimersByTime(400); });
    expect(await screen.findByText("mar. 1 déc. 2026")).toBeTruthy();
    expect(screen.getByRole("list", { name: "Prochaines dates" }).children).toHaveLength(5);
    expect(calls[0]).toEqual({ url: "/api/series/apercu", body: { recurrence: { freq: "semaine", interval: 1, weekdays: [2, 4], end: { type: "jamais" } }, date: "2026-12-01", teamId: null } });
  });

  it("ruleProblem et choix de portée dans la page", () => {
    expect(ruleProblem(null)).toBeNull();
    expect(ruleProblem({ freq: "jour", interval: 0, end: { type: "jamais" } })).toMatch(/^Répétition/);
    const onThis = vi.fn();
    const onFollowing = vi.fn();
    render(<ScopePrompt action="enregistrer" onlyThis="La règle a changé" onThis={onThis} onFollowing={onFollowing} onCancel={() => {}} pending={false} />);
    expect(screen.getByRole("alertdialog", { name: "Modifier une tâche récurrente" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Cette occurrence seulement" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Cette occurrence et les suivantes" }));
    expect(onFollowing).toHaveBeenCalledOnce();
    expect(onThis).not.toHaveBeenCalled();
  });
});
