import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Markdown } from "../src/components/Markdown";
import { WIKI } from "../src/pages/Help";

describe("wiki embarqué", () => {
  it("chaque page a un titre, un public et un ordre ; l'accueil existe", () => {
    expect(WIKI.length).toBeGreaterThanOrEqual(10);
    expect(WIKI[0]!.slug).toBe("accueil");
    for (const p of WIKI) expect(p.body, p.slug).toMatch(/^<!-- titre: .+ \| public: (tous|admin) \| ordre: \d+ -->/);
  });

  it("aucun lien interne cassé", () => {
    const slugs = new Set(WIKI.map((p) => p.slug));
    for (const p of WIKI) {
      for (const [, target] of p.body.matchAll(/\]\(([a-z0-9-]+)\.md\)/g)) expect(slugs.has(target!), `${p.slug} → ${target}`).toBe(true);
    }
  });

  it("les pages publiques ne renvoient pas vers des pages admin… sauf l'accueil, qui les liste pour les admins", () => {
    const admin = new Set(WIKI.filter((p) => p.audience === "admin").map((p) => p.slug));
    for (const p of WIKI.filter((x) => x.audience === "tous" && x.slug !== "accueil")) {
      for (const [, target] of p.body.matchAll(/\]\(([a-z0-9-]+)\.md\)/g)) expect(admin.has(target!), `${p.slug} → ${target}`).toBe(false);
    }
  });
});

// OWASP A05 (XSS) : le Markdown ne produit que des éléments React.
describe("rendu Markdown", () => {
  it("le HTML est affiché comme texte, jamais interprété ; liens externes isolés", () => {
    const { container } = render(
      <Markdown source={`# Titre\n\nTexte <img src=x onerror="window.__x=1"> **gras** et [site](https://exemple.fr) et [js](javascript:alert(1))`} onNavigate={() => {}} />,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText(/<img src=x/)).toBeTruthy();
    const a = container.querySelector("a")!;
    expect([a.getAttribute("href"), a.getAttribute("rel"), a.getAttribute("target")]).toEqual(["https://exemple.fr", "noopener noreferrer", "_blank"]);
    expect(container.querySelectorAll("a")).toHaveLength(1);
    expect((window as unknown as { __x?: number }).__x).toBeUndefined();
  });

  it("tableaux, listes imbriquées, citations, blocs de code", () => {
    const { container } = render(<Markdown source={"| A | B |\n|---|---|\n| 1 | 2 |\n\n- un\n  - sous\n\n> note\n\n```\ncode\n```"} onNavigate={() => {}} />);
    expect(container.querySelectorAll("td")).toHaveLength(2);
    expect(container.querySelector("ul ul li")?.textContent).toBe("sous");
    expect(container.querySelector("blockquote")?.textContent).toBe("note");
    expect(container.querySelector("pre")?.textContent).toBe("code");
  });
});
