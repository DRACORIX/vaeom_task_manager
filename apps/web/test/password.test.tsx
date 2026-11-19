import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { PasswordFields, passwordReady } from "../src/components/PasswordFields";

function Harness() {
  const [p, setP] = useState("");
  const [c, setC] = useState("");
  return <PasswordFields value={p} confirm={c} onChange={setP} onConfirm={setC} />;
}

describe("indicateur de mot de passe en direct", () => {
  it("passe de « pas encore sécurisé » à « sécurisé », puis vérifie la confirmation", () => {
    render(<Harness />);
    const [pwd, confirm] = [screen.getByLabelText("Mot de passe"), screen.getByLabelText("Confirmation")];
    fireEvent.change(pwd, { target: { value: "abc" } });
    expect(screen.getByText("Pas encore sécurisé")).toBeTruthy();
    expect(screen.getByText("une minuscule").textContent).toContain("respecté");
    expect(screen.getByText("une majuscule").textContent).toContain("manquant");
    fireEvent.change(pwd, { target: { value: "Solide-Motdepasse-1" } });
    expect(screen.getByText("Mot de passe sécurisé")).toBeTruthy();
    fireEvent.change(confirm, { target: { value: "Solide-Motdepasse" } });
    expect(screen.getByText("Différente du mot de passe")).toBeTruthy();
    fireEvent.change(confirm, { target: { value: "Solide-Motdepasse-1" } });
    expect(screen.getByText("Identique")).toBeTruthy();
  });

  it("le bouton d'envoi n'est prêt que si les deux conditions sont remplies", () => {
    expect(passwordReady("Solide-Motdepasse-1", "Solide-Motdepasse-1")).toBe(true);
    expect(passwordReady("Solide-Motdepasse-1", "autre")).toBe(false);
    expect(passwordReady("faible", "faible")).toBe(false);
  });
});
