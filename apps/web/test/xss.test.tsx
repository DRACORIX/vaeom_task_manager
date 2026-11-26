import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";
import { Tasks } from "../src/pages/Tasks";

// OWASP A05:2025 Injection (XSS) : le contenu utilisateur est rendu comme texte, jamais interprété.
describe("XSS", () => {
  it("affiche une charge <img onerror> comme texte", async () => {
    const payload = `<img src=x onerror="window.__xss=1">`;
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify([{ id: 1, title: payload, description: payload, status: "a_faire", important: false, date: null, startTime: null, endTime: null, deadlineDate: null, deadlineTime: null, estimateMinutes: null, teamId: null, ownerId: 1, ownerName: "x", labels: [], reminders: [], canEdit: true, canReschedule: true, canDelete: true, canLabel: true, cancelled: false, doneAt: null, archivedAt: null, checklist: [], canCheck: false, canArchive: false, assignees: [], assignment: null, people: [], mine: true, createdAt: "", updatedAt: "" }]), { status: 200 }));
    render(
      <MemoryRouter><QueryClientProvider client={new QueryClient()}>
        <Tasks me={{ id: 1, username: "x", displayName: "x", role: "user", csrfToken: "t", mustChangePassword: false }} />
      </QueryClientProvider></MemoryRouter>,
    );
    expect((await screen.findAllByText(payload)).length).toBe(2);
    expect(document.querySelector("img")).toBeNull();
    expect((window as unknown as { __xss?: number }).__xss).toBeUndefined();
  });
});
