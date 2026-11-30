import { describe, expect, it, vi } from "vitest";
import { api, setPageVersion } from "../src/api";

// Le serveur valide strictement les corps (A08, mass assignment) : le client ne doit envoyer que les champs attendus.
describe("client API", () => {
  it("setMember n'envoie que { role, perms }", async () => {
    const fetch = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    await api.setMember(1, 7, { role: "membre", perms: 9, userId: 7 } as never);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/teams/1/members/7");
    expect(JSON.parse(init.body as string)).toEqual({ role: "membre", perms: 9 });
  });

  it("tasks() construit la requête de période sans paramètre vide", async () => {
    const fetch = vi.fn(async () => new Response("[]", { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    await api.tasks({ from: "2027-01-01", to: "2027-01-31" });
    await api.tasks();
    expect(fetch.mock.calls.map((c) => (c as unknown as [string])[0])).toEqual(["/api/tasks?from=2027-01-01&to=2027-01-31", "/api/tasks?"]);
  });

  it("écritures : version du serveur chargée par la page envoyée (x-vaeom-version), jamais sur une lecture", async () => {
    const fetch = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    setPageVersion("1.2.3");
    try {
      await api.setMember(1, 7, { role: "membre", perms: 255 });
      await api.tasks();
    } finally {
      setPageVersion(null);
    }
    const headers = fetch.mock.calls.map((c) => (c as unknown as [string, RequestInit])[1].headers as Record<string, string>);
    expect(headers[0]!["x-vaeom-version"]).toBe("1.2.3");
    expect(headers[1]!["x-vaeom-version"]).toBeUndefined();
  });
});
