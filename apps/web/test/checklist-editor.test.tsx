import type { ChecklistItemInput } from "@vaeom/shared";
import { MAX_CHECKLIST, MAX_CHECKLIST_TEXT } from "@vaeom/shared";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChecklistEditor } from "../src/components/ChecklistEditor";
import { InfoTip } from "../src/components/InfoTip";

afterEach(cleanup);

function Harness({ initial = [], spy }: { initial?: ChecklistItemInput[]; spy?: (v: ChecklistItemInput[]) => void }) {
  const [v, setV] = useState(initial);
  return <ChecklistEditor value={v} onChange={(n) => { setV(n); spy?.(n); }} />;
}

describe("liste de contrôle", () => {
  it("Entrée ajoute un élément sans envoyer de formulaire, le champ se vide", () => {
    const submit = vi.fn((e: Event) => e.preventDefault());
    const spy = vi.fn();
    render(<form onSubmit={(e) => submit(e.nativeEvent)}><Harness spy={spy} /></form>);
    const add = screen.getByLabelText("Nouvel élément") as HTMLInputElement;
    fireEvent.change(add, { target: { value: "  Pain  " } });
    fireEvent.keyDown(add, { key: "Enter" });
    expect(spy).toHaveBeenLastCalledWith([{ text: "Pain", done: false }]);
    expect(add.value).toBe("");
    expect(submit).not.toHaveBeenCalled();
    // Rien d'ajouté pour une saisie vide.
    fireEvent.keyDown(add, { key: "Enter" });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("cocher, renommer, réordonner, supprimer : la liste complète remonte, dans l'ordre", () => {
    const spy = vi.fn();
    render(<Harness spy={spy} initial={[{ id: 1, text: "A", done: false }, { id: 2, text: "B", done: false }]} />);
    fireEvent.click(screen.getByLabelText("Fait : B"));
    expect(spy).toHaveBeenLastCalledWith([{ id: 1, text: "A", done: false }, { id: 2, text: "B", done: true }]);
    fireEvent.click(screen.getByRole("button", { name: "Monter : B" }));
    expect(spy).toHaveBeenLastCalledWith([{ id: 2, text: "B", done: true }, { id: 1, text: "A", done: false }]);
    // Le premier ne monte pas, le dernier ne descend pas.
    expect((screen.getByRole("button", { name: "Monter : B" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Descendre : A" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Élément 2"), { target: { value: "A bis" } });
    expect(spy).toHaveBeenLastCalledWith([{ id: 2, text: "B", done: true }, { id: 1, text: "A bis", done: false }]);
    fireEvent.keyDown(screen.getByLabelText("Élément 1"), { key: "ArrowDown", altKey: true });
    expect(spy).toHaveBeenLastCalledWith([{ id: 1, text: "A bis", done: false }, { id: 2, text: "B", done: true }]);
    fireEvent.click(screen.getByRole("button", { name: "Supprimer : B" }));
    expect(spy).toHaveBeenLastCalledWith([{ id: 1, text: "A bis", done: false }]);
  });

  it("limites : longueur d'un élément et nombre d'éléments", () => {
    const full = Array.from({ length: MAX_CHECKLIST }, (_, i) => ({ text: `n° ${i}`, done: false }));
    render(<Harness initial={full} />);
    expect(screen.queryByLabelText("Nouvel élément")).toBeNull();
    expect(screen.getByText(`${MAX_CHECKLIST} éléments au plus.`)).toBeTruthy();
    expect((screen.getByLabelText("Élément 1") as HTMLInputElement).maxLength).toBe(MAX_CHECKLIST_TEXT);
  });

  it("lecture seule avec droit de cocher : seules les cases restent actives", () => {
    const onToggle = vi.fn();
    render(<ChecklistEditor value={[{ id: 7, text: "Lait", done: false }]} readOnly onToggle={onToggle} />);
    expect(screen.queryByLabelText("Nouvel élément")).toBeNull();
    expect(screen.queryByRole("button", { name: /Supprimer/ })).toBeNull();
    fireEvent.click(screen.getByLabelText("Fait : Lait"));
    expect(onToggle).toHaveBeenCalledWith(0, true);
  });

  it("lecture seule sans droit de cocher : cases désactivées", () => {
    render(<ChecklistEditor value={[{ id: 7, text: "Lait", done: true }]} readOnly />);
    expect((screen.getByLabelText("Fait : Lait") as HTMLInputElement).disabled).toBe(true);
  });
});

describe("infobulle d'aide", () => {
  it("liée par aria-describedby, ouverte au focus, fermée par Échap sans que l'événement aille plus loin", () => {
    const outer = vi.fn();
    render(<div onKeyDown={outer}><InfoTip label="Aide : Rappels"><p>Texte d'aide</p></InfoTip></div>);
    const btn = screen.getByRole("button", { name: "Aide : Rappels" });
    const tip = document.getElementById(btn.getAttribute("aria-describedby")!)!;
    expect(tip.textContent).toBe("Texte d'aide");
    expect(tip.hidden).toBe(true);
    fireEvent.focus(btn);
    expect(tip.hidden).toBe(false);
    fireEvent.keyDown(btn, { key: "Escape" });
    expect(tip.hidden).toBe(true);
    expect(outer).not.toHaveBeenCalled();
  });

  it("ouverte au survol", () => {
    render(<InfoTip label="Aide"><p>Texte</p></InfoTip>);
    const btn = screen.getByRole("button", { name: "Aide" });
    fireEvent.mouseEnter(btn.parentElement!);
    expect(screen.getByRole("tooltip").hidden).toBe(false);
  });
});
