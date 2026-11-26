import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfirmCountdown } from "../src/components/ConfirmCountdown";
import { EveryoneCheckbox, everyone } from "../src/components/EveryoneCheckbox";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const confirmBtn = () => screen.getByRole("button", { name: /^Supprimer/ }) as HTMLButtonElement;

describe("confirmation avec compte à rebours", () => {
  it("bouton désactivé 5 s (« Supprimer (5) », « (4) »…), puis actif ; Annuler toujours possible", () => {
    vi.useFakeTimers();
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(<ConfirmCountdown title="Supprimer l'équipe ?" confirmLabel="Supprimer" danger seconds={5} onConfirm={onConfirm} onCancel={onCancel} />);
    expect(confirmBtn().disabled).toBe(true);
    expect(confirmBtn().textContent).toBe("Supprimer (5)");
    act(() => { vi.advanceTimersByTime(1000); });
    expect(confirmBtn().textContent).toBe("Supprimer (4)");
    fireEvent.click(confirmBtn());
    expect(onConfirm).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(3000); });
    expect(confirmBtn().textContent).toBe("Supprimer (1)");
    expect(confirmBtn().disabled).toBe(true);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(confirmBtn().disabled).toBe(false);
    expect(confirmBtn().textContent).toBe("Supprimer");
    fireEvent.click(confirmBtn());
    expect(onConfirm).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("le chiffre est masqué aux lecteurs d'écran ; deux annonces polies seulement (début, fin)", () => {
    vi.useFakeTimers();
    render(<ConfirmCountdown title="Retirer Léa ?" confirmLabel="Supprimer" seconds={5} onConfirm={() => {}} onCancel={() => {}} />);
    expect(screen.getByRole("alertdialog", { name: "Retirer Léa ?" })).toBeTruthy();
    expect(confirmBtn().querySelector("[aria-hidden='true'].tabular-nums")?.textContent).toBe(" (5)");
    const live = document.querySelector("[aria-live='polite']")!;
    const seen = new Set([live.textContent]);
    for (let i = 0; i < 5; i++) {
      act(() => { vi.advanceTimersByTime(1000); });
      seen.add(live.textContent);
    }
    expect([...seen]).toEqual(["Confirmation possible dans 5 secondes.", "Vous pouvez confirmer."]);
  });

  it("Annuler pendant le compte ; Échap annule ; focus sur Annuler à l'ouverture", () => {
    vi.useFakeTimers();
    const onCancel = vi.fn();
    render(<ConfirmCountdown title="Supprimer ?" confirmLabel="Supprimer" seconds={5} onConfirm={() => {}} onCancel={onCancel} />);
    const cancel = screen.getByRole("button", { name: "Annuler" });
    expect(document.activeElement).toBe(cancel);
    fireEvent.click(cancel);
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it("le compte repart de 5 à chaque ouverture ; minuteur nettoyé au démontage", () => {
    vi.useFakeTimers();
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen((o) => !o)}>Basculer</button>
          {open && <ConfirmCountdown title="Supprimer ?" confirmLabel="Supprimer" seconds={5} onConfirm={() => {}} onCancel={() => setOpen(false)} />}
        </>
      );
    }
    // Minuteurs du compte suivis à part (React en pose d'autres) : chaque intervalle créé doit être arrêté.
    const started = new Set<unknown>();
    const stopped = new Set<unknown>();
    const si = globalThis.setInterval;
    const ci = globalThis.clearInterval;
    vi.spyOn(globalThis, "setInterval").mockImplementation(((fn: () => void, ms?: number) => { const id = si(fn, ms); started.add(id); return id; }) as typeof setInterval);
    vi.spyOn(globalThis, "clearInterval").mockImplementation(((id: ReturnType<typeof setInterval>) => { stopped.add(id); ci(id); }) as typeof clearInterval);
    const running = () => [...started].filter((id) => !stopped.has(id)).length;
    render(<Harness />);
    fireEvent.click(screen.getByText("Basculer"));
    expect(running()).toBe(1);
    act(() => { vi.advanceTimersByTime(3000); });
    expect(confirmBtn().textContent).toBe("Supprimer (2)");
    fireEvent.click(screen.getByText("Basculer")); // fermeture
    expect(running()).toBe(0);
    fireEvent.click(screen.getByText("Basculer")); // réouverture
    expect(confirmBtn().textContent).toBe("Supprimer (5)");
    expect(running()).toBe(1);
    act(() => { vi.advanceTimersByTime(5000); });
    expect(running()).toBe(0); // arrêté à 0
    expect(confirmBtn().disabled).toBe(false);
    cleanup();
    vi.restoreAllMocks();
  });

  it("sans compte à rebours : confirmation possible tout de suite, pas d'annonce", () => {
    const onConfirm = vi.fn();
    render(<ConfirmCountdown title="Nommer Léa responsable ?" confirmLabel="Nommer responsable" onConfirm={onConfirm} onCancel={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Nommer responsable" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[aria-live]")).toBeNull();
  });
});

describe("« Tout le monde » dans « Attribuer à »", () => {
  it("état : coché, indéterminé, désactivé au-delà de la limite", () => {
    expect(everyone([1, 2, 3], [], 20)).toMatchObject({ checked: false, indeterminate: false, disabled: false, tooMany: false });
    expect(everyone([1, 2, 3], [2], 20)).toMatchObject({ checked: false, indeterminate: true });
    expect(everyone([1, 2, 3], [3, 1, 2], 20)).toMatchObject({ checked: true, indeterminate: false });
    expect(everyone([], [], 20).disabled).toBe(true);
    const big = Array.from({ length: 21 }, (_, i) => i + 1);
    expect(everyone(big, [], 20)).toMatchObject({ tooMany: true, disabled: true });
    expect(everyone(big.slice(0, 20), [], 20)).toMatchObject({ tooMany: false, disabled: false });
    // Une personne déjà choisie hors liste (ancienne attribution) : tout ajouter dépasserait la limite.
    expect(everyone(big.slice(0, 20), [99], 20).disabled).toBe(true);
  });

  it("cocher ajoute tous les membres attribuables, décocher les retire (les autres choix restent)", () => {
    expect(everyone([1, 2, 3], [2, 99], 20).toggle()).toEqual([2, 99, 1, 3]);
    expect(everyone([1, 2, 3], [1, 2, 3, 99], 20).toggle()).toEqual([99]);
  });

  it("rendu : propriété indeterminate posée ; libellé explicite au-delà de 20 membres", () => {
    const onChange = vi.fn();
    const { rerender } = render(<EveryoneCheckbox eligible={[1, 2]} selected={[1]} onChange={onChange} />);
    const box = screen.getByRole("checkbox", { name: "Tout le monde" }) as HTMLInputElement;
    expect(box.indeterminate).toBe(true);
    fireEvent.click(box);
    expect(onChange).toHaveBeenLastCalledWith([1, 2]);
    rerender(<EveryoneCheckbox eligible={[1, 2]} selected={[1, 2]} onChange={onChange} />);
    expect(box.indeterminate).toBe(false);
    expect(box.checked).toBe(true);
    rerender(<EveryoneCheckbox eligible={Array.from({ length: 25 }, (_, i) => i)} selected={[]} onChange={onChange} />);
    const big = screen.getByRole("checkbox", { name: "Tout le monde (plus de 20 membres : choisissez)" }) as HTMLInputElement;
    expect(big.disabled).toBe(true);
  });

  it("la recherche ne fausse rien : l'état porte sur la liste complète passée en `eligible`", () => {
    // Même si un seul membre est affiché par la recherche, cocher « Tout le monde » ajoute les trois.
    expect(everyone([1, 2, 3], [], 20).toggle()).toEqual([1, 2, 3]);
  });
});
