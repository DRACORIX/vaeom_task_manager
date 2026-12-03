import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { RouterProvider, createMemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { describeAgent } from "../src/components/AccountSecurity";
import { CopyButton } from "../src/components/CopyButton";
import { qrMatrix } from "../src/lib/qr";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// ── QR code : relecture indépendante (format, Reed-Solomon, contenu) ─────────────────────────────────────────────────
// Lecteur écrit à part du générateur : motifs fixes, bits de format BCH, démasquage, lecture en zigzag, désentrelacement,
// contrôle du reste Reed-Solomon de chaque bloc, puis décodage du mode octets.
const ECC = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26];
const BLOCKS = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16];
const ALIGN: Record<number, number[]> = {
  1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50],
  11: [6, 30, 54], 12: [6, 32, 58], 13: [6, 34, 62], 14: [6, 26, 46, 66], 15: [6, 26, 48, 70],
};
function mul(a: number, b: number) {
  let r = 0;
  for (; b; b >>= 1, a = (a << 1) ^ (a & 0x80 ? 0x11d : 0)) if (b & 1) r ^= a;
  return r & 0xff;
}
function syndromesZero(block: number[], ecc: number) {
  // Un mot de code RS valide s'annule aux racines alpha^0 … alpha^(ecc-1).
  let alpha = 1;
  for (let i = 0; i < ecc; i++) {
    let s = 0;
    for (const c of block) s = mul(s, alpha) ^ c;
    if (s !== 0) return false;
    alpha = mul(alpha, 2);
  }
  return true;
}
function readQr(m: boolean[][]): string {
  const size = m.length;
  const ver = (size - 17) / 4;
  // Format : 15 bits autour du repère haut gauche, masque 0x5412, niveau M (00).
  const fmtBits = [0, 1, 2, 3, 4, 5, 7, 8].map((y) => m[y]![8]!).concat([7, 5, 4, 3, 2, 1, 0].map((x) => m[8]![x]!));
  let fmt = 0;
  fmtBits.forEach((b, i) => (fmt |= (b ? 1 : 0) << i));
  fmt ^= 0x5412;
  let rem = fmt >>> 10;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  expect(fmt & 0x3ff).toBe(rem & 0x3ff); // BCH valide
  expect(fmt >>> 13).toBe(0); // niveau M
  const mask = (fmt >>> 10) & 7;
  // Zones réservées.
  const res = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const mark = (x0: number, y0: number, w: number, h: number) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (x >= 0 && y >= 0 && x < size && y < size) res[y]![x] = true;
  };
  mark(0, 0, 9, 9);
  mark(size - 8, 0, 8, 9);
  mark(0, size - 8, 9, 8);
  mark(6, 0, 1, size);
  mark(0, 6, size, 1);
  const al = ALIGN[ver]!;
  for (const a of al) for (const b of al) if (!((a === 6 && b === 6) || (a === 6 && b === al.at(-1)) || (a === al.at(-1) && b === 6))) mark(a - 2, b - 2, 5, 5);
  if (ver >= 7) {
    mark(size - 11, 0, 3, 6);
    mark(0, size - 11, 6, 3);
    // Informations de version (table de la norme), lues dans les deux blocs.
    const VERSION_INFO: Record<number, number> = { 7: 0x07c94, 8: 0x085bc, 9: 0x09a99, 10: 0x0a4d3, 11: 0x0bbf6, 12: 0x0c762, 13: 0x0d847, 14: 0x0e60d, 15: 0x0f928 };
    let tr = 0;
    let bl = 0;
    for (let i = 0; i < 18; i++) {
      if (m[Math.floor(i / 3)]![size - 11 + (i % 3)]) tr |= 1 << i;
      if (m[size - 11 + (i % 3)]![Math.floor(i / 3)]) bl |= 1 << i;
    }
    expect([tr, bl]).toEqual([VERSION_INFO[ver], VERSION_INFO[ver]]);
  }
  const cond = [
    (x: number, y: number) => (x + y) % 2 === 0, (_x: number, y: number) => y % 2 === 0, (x: number) => x % 3 === 0,
    (x: number, y: number) => (x + y) % 3 === 0, (x: number, y: number) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
    (x: number, y: number) => ((x * y) % 2) + ((x * y) % 3) === 0, (x: number, y: number) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
    (x: number, y: number) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
  ][mask]!;
  const bits: number[] = [];
  let upward = true;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right = 5;
    for (let v = 0; v < size; v++) {
      const y = upward ? size - 1 - v : v;
      for (const x of [right, right - 1]) if (!res[y]![x]) bits.push(m[y]![x]! !== cond(x, y) ? 1 : 0);
    }
    upward = !upward;
  }
  const total = Math.floor(bits.length / 8);
  const cw = Array.from({ length: total }, (_, i) => bits.slice(i * 8, i * 8 + 8).reduce((a, b) => (a << 1) | b, 0));
  // Désentrelacement : blocs courts puis longs (un octet de données de plus).
  const nb = BLOCKS[ver]!;
  const ecc = ECC[ver]!;
  const short = Math.floor(total / nb);
  const numShort = nb - (total % nb);
  const blocks: number[][] = Array.from({ length: nb }, () => []);
  let k = 0;
  for (let i = 0; i < short - ecc + 1; i++) for (let j = 0; j < nb; j++) if (i < short - ecc || j >= numShort) blocks[j]!.push(cw[k++]!);
  for (let i = 0; i < ecc; i++) for (let j = 0; j < nb; j++) blocks[j]!.push(cw[k++]!);
  for (const b of blocks) expect(syndromesZero(b, ecc)).toBe(true);
  const data = blocks.flatMap((b) => b.slice(0, b.length - ecc));
  const dbits = data.flatMap((b) => [7, 6, 5, 4, 3, 2, 1, 0].map((i) => (b >>> i) & 1));
  const take = (n: number) => dbits.splice(0, n).reduce((a, b) => (a << 1) | b, 0);
  expect(take(4)).toBe(4); // mode octets
  const len = take(ver <= 9 ? 8 : 16);
  return new TextDecoder().decode(new Uint8Array(Array.from({ length: len }, () => take(8))));
}

describe("QR code de la double authentification", () => {
  it("relu à l'identique, Reed-Solomon et format valides, versions 1 à 15", () => {
    const uri = "otpauth://totp/Vaeom:jean.martin?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Vaeom&algorithm=SHA1&digits=6&period=30";
    const versions = new Set<number>();
    for (const t of ["A", "HELLO WORLD 12345", uri, `${uri}&x=${"é".repeat(60)}`, "z".repeat(300), "y".repeat(400)]) {
      const m = qrMatrix(t);
      versions.add((m.length - 17) / 4);
      expect(readQr(m)).toBe(t);
    }
    expect(Math.max(...versions)).toBeGreaterThanOrEqual(10);
    expect(() => qrMatrix("x".repeat(700))).toThrow();
  });
});

describe("copie dans le presse-papiers (S-59)", () => {
  it("« Copié » seulement si la copie a réussi", async () => {
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: vi.fn(async () => { throw new Error("refus"); }) } });
    render(<CopyButton text="secret" />);
    await act(async () => fireEvent.click(screen.getByRole("button")));
    expect(screen.getByRole("button").textContent).toContain("Copie impossible");
    expect(screen.getByRole("button").textContent).not.toMatch(/^Copié/);
    cleanup();
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    render(<CopyButton text="secret" />);
    await act(async () => fireEvent.click(screen.getByRole("button")));
    expect(writeText).toHaveBeenCalledWith("secret");
    expect(screen.getByRole("button").textContent).toContain("Copié");
  });
});

describe("sessions actives", () => {
  it("navigateur et système lisibles", () => {
    expect(describeAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0")).toBe("Edge sur Windows");
    expect(describeAgent("Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0")).toBe("Firefox sur Linux");
    expect(describeAgent("")).toBe("Navigateur inconnu");
  });
});

describe("connexion en deux étapes", () => {
  it("après le mot de passe, le code est demandé ; la session n'est ouverte qu'après", async () => {
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    const calls: { url: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, body });
      if (url === "/api/auth/registration") return json({ open: false, firstAccess: false });
      if (url === "/api/auth/login") return json({ totpRequired: true, ticket: "t1" });
      if (url === "/api/auth/login/code") return body.code === "123456" ? json({ id: 1, username: "alice", displayName: "Alice", role: "user", csrfToken: "c", mustChangePassword: false }) : json({ error: "Code incorrect" }, 401);
      return json({ error: "Authentification requise" }, 401);
    }));
    const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: ["/"] });
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><RouterProvider router={router} /></QueryClientProvider>);
    fireEvent.change(await screen.findByLabelText("Identifiant ou e-mail"), { target: { value: "alice" } });
    fireEvent.change(screen.getByLabelText("Mot de passe"), { target: { value: "Motdepasse-solide-9" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Se connecter/ })));
    expect(await screen.findByRole("heading", { name: "Double authentification" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Code"), { target: { value: "000000" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Valider/ })));
    expect(await screen.findByText("Code incorrect")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Code"), { target: { value: "123456" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Valider/ })));
    expect(calls.filter((c) => c.url === "/api/auth/login/code").map((c) => c.body)).toEqual([{ ticket: "t1", code: "000000" }, { ticket: "t1", code: "123456" }]);
  });
});
