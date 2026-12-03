import { describe, expect, it } from "vitest";
import { makeApp } from "./helpers.js";

// OWASP A02:2025 Mauvaise configuration de sécurité ; A10:2025 gestion des erreurs
describe("en-têtes de sécurité", () => {
  it("pose CSP stricte, HSTS, anti-clickjacking, nosniff, sans X-Powered-By", async () => {
    const { app } = await makeApp();
    const r = await app.inject({ url: "/healthz" });
    const csp = String(r.headers["content-security-policy"]);
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain("unsafe-inline");
    expect(csp).not.toContain("unsafe-eval");
    expect(r.headers["strict-transport-security"]).toContain("max-age=31536000");
    expect(r.headers["x-content-type-options"]).toBe("nosniff");
    expect(r.headers["referrer-policy"]).toBe("no-referrer");
    expect(r.headers["cross-origin-opener-policy"]).toBe("same-origin");
    expect(r.headers["permissions-policy"]).toContain("camera=()");
    expect(r.headers["x-powered-by"]).toBeUndefined();
    // Anti-clickjacking : DENY, cohérent avec frame-ancestors 'none' (S-55).
    expect(r.headers["x-frame-options"]).toBe("DENY");
  });

  it("ne divulgue ni pile d'appel ni détail interne", async () => {
    const { app } = await makeApp({}, (a) =>
      a.get("/api/boom", { config: { public: true } }, async () => {
        throw new Error("secret interne /etc/passwd");
      }),
    );
    const r = await app.inject({ url: "/api/boom" });
    expect(r.statusCode).toBe(500);
    expect(r.body).not.toContain("secret");
    expect(r.json()).toEqual({ error: "Erreur interne" });
  });
});
