import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { lazy, Suspense } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PageError } from "../src/components/PageError";
import { installPreloadReload, reloadOnce } from "../src/lib/reload";
import { RerunInstall } from "../src/pages/Updates";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

describe("onglet resté sur l'interface d'avant une mise à jour", () => {
  it("rechargement unique : pas de second rechargement dans la minute (garde anti-boucle)", () => {
    const store = memory();
    const reload = vi.fn();
    expect(reloadOnce(store, reload, 1_000_000)).toBe(true);
    expect(reloadOnce(store, reload, 1_030_000)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
    // Plus d'une minute après (nouvelle mise à jour) : de nouveau possible.
    expect(reloadOnce(store, reload, 1_061_000)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("stockage indisponible : jamais de rechargement automatique (aucune garde possible)", () => {
    const reload = vi.fn();
    const broken = { getItem: () => { throw new Error("refusé"); }, setItem: () => {} };
    expect(reloadOnce(broken, reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it("événement vite:preloadError : rechargement et erreur interceptée une fois, puis laissée à la page", () => {
    sessionStorage.clear();
    const reload = vi.fn();
    const target = new EventTarget();
    const win = Object.assign(target, { location: { reload } }) as unknown as Window;
    installPreloadReload(win);
    const first = new Event("vite:preloadError", { cancelable: true });
    win.dispatchEvent(first);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(first.defaultPrevented).toBe(true);
    const second = new Event("vite:preloadError", { cancelable: true });
    win.dispatchEvent(second);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(second.defaultPrevented).toBe(false);
  });

  it("main.tsx installe l'écoute avant l'affichage", () => {
    const src = readFileSync(join(import.meta.dirname, "..", "src", "main.tsx"), "utf8");
    expect(src.indexOf("installPreloadReload()")).toBeGreaterThan(-1);
    expect(src.indexOf("installPreloadReload()")).toBeLessThan(src.indexOf("createRoot("));
  });

  it("page qui ne se charge pas : message accessible et bouton « Recharger »", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const Broken = lazy(() => Promise.reject(new Error("Failed to fetch dynamically imported module")));
    const onReload = vi.fn();
    render(
      <PageError onReload={onReload}>
        <Suspense fallback={null}><Broken /></Suspense>
      </PageError>,
    );
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("n'a pas pu s'afficher");
    const btn = screen.getByRole("button", { name: "Recharger" });
    expect(btn.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    fireEvent.click(btn);
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it("App.tsx : les deux zones de pages à la demande sont protégées, remises à zéro à la navigation", () => {
    const src = readFileSync(join(import.meta.dirname, "..", "src", "App.tsx"), "utf8");
    expect(src.match(/<PageError key=\{pathname\}>/g)).toHaveLength(2);
  });
});

describe("page Mises à jour : fichiers d'installation à relancer", () => {
  it("avertissement avec la commande à lancer", () => {
    render(<RerunInstall />);
    expect(screen.getByRole("status").textContent).toContain("relancer install.sh");
    expect(screen.getByText("sudo bash install.sh").tagName).toBe("CODE");
  });
});
