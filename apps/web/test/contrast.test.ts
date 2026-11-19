// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// CDC §7 : WCAG AA minimum (texte ≥ 4.5:1, éléments d'interface ≥ 3:1). Les jetons sont lus dans styles.css : impossible de les changer sans repasser ici.
const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
const tok = Object.fromEntries([...css.matchAll(/--color-([\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1]!, m[2]!]));

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const ratio = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
};

const TEXT = ["ink", "ink-2", "ink-3", "accent", "danger", "ok"];
const BACKGROUNDS = ["paper", "surface", "field", "surface-2"];

describe("thème Sable : contrastes WCAG AA", () => {
  it("tous les jetons attendus existent", () => {
    for (const k of [...TEXT, ...BACKGROUNDS, "control", "accent-hover", "accent-soft"]) expect(tok[k], k).toMatch(/^#/);
  });

  it.each(TEXT.flatMap((t) => BACKGROUNDS.map((b) => [t, b] as const)))("texte %s sur %s ≥ 4.5", (t, b) => {
    expect(ratio(tok[t]!, tok[b]!)).toBeGreaterThanOrEqual(4.5);
  });

  it("texte blanc sur les boutons principaux ≥ 4.5", () => {
    expect(ratio("#ffffff", tok.accent!)).toBeGreaterThanOrEqual(4.5);
    expect(ratio("#ffffff", tok["accent-hover"]!)).toBeGreaterThanOrEqual(4.5);
  });

  it("bord des champs et focus ≥ 3:1 (WCAG 1.4.11)", () => {
    for (const b of ["paper", "surface", "field"]) {
      expect(ratio(tok.control!, tok[b]!), `control/${b}`).toBeGreaterThanOrEqual(3);
      expect(ratio(tok.accent!, tok[b]!), `accent/${b}`).toBeGreaterThanOrEqual(3);
    }
  });

  it("texte sur surlignage accent-soft ≥ 4.5", () => {
    expect(ratio(tok.ink!, tok["accent-soft"]!)).toBeGreaterThanOrEqual(4.5);
  });
});
