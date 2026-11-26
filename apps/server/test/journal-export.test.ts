import { describe, expect, it } from "vitest";
import { csvCell, csvLine, jsonRow } from "../src/journal-export.js";
import { EventFilters, JOURNAL_COLS, eventsWhere, openJournal, pageSql } from "../src/journal.js";
import { auth, createUser, makeApp, setupAdmin } from "./helpers.js";

type App = Awaited<ReturnType<typeof makeApp>>["app"];
type S = { cookie: string; csrf: string };
const URL = "/api/admin/journal/export";
const get = (app: App, s: S, q = "") => app.inject({ method: "GET", url: `${URL}${q ? `?${q}` : ""}`, headers: auth(s) });
/** Lignes de données d'un CSV (BOM et en-tête retirés). */
const body = (payload: string) => payload.replace(/^\uFEFF/, "").split("\r\n").filter(Boolean);
/** Cellules d'une ligne CSV (\u00AB ; \u00BB, guillemets RFC 4180 retir\u00E9s). */
function cells(l: string) {
  const out: string[] = [];
  let i = 0;
  while (i <= l.length) {
    if (l[i] === '"') {
      let j = i + 1;
      let s = "";
      while (j < l.length) {
        if (l[j] === '"') {
          if (l[j + 1] === '"') { s += '"'; j += 2; continue; }
          break;
        }
        s += l[j++];
      }
      out.push(s);
      i = j + 2;
    } else {
      const k = l.indexOf(";", i);
      const e = k < 0 ? l.length : k;
      out.push(l.slice(i, e));
      i = e + 1;
    }
  }
  return out;
}

describe("export CSV du journal", () => {
  it("droits : administrateur seulement (sous-administrateur et utilisateur : 403, anonyme : 401)", async () => {
    const { app, db } = await makeApp();
    const admin = await setupAdmin(app);
    const alice = await createUser(app, db, "alice");
    const sub = await createUser(app, db, "sous");
    db.prepare("UPDATE users SET sub_admin=1 WHERE username='sous'").run();
    expect((await app.inject({ method: "GET", url: URL })).statusCode).toBe(401);
    expect((await get(app, alice)).statusCode).toBe(403);
    expect((await get(app, sub)).statusCode).toBe(403);
    expect((await get(app, admin)).statusCode).toBe(200);
  });

  it("fichier : pièce jointe horodatée, UTF-8 avec BOM, séparateur « ; », CRLF ; l'export est journalisé", async () => {
    const { app, db } = await makeApp();
    const admin = await setupAdmin(app);
    await app.inject({ method: "GET", url: "/api/notifications" }); // anonyme : 401
    const r = await get(app, admin);
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(r.headers["content-disposition"]).toMatch(/^attachment; filename="vaeom-journal-requetes-\d{8}-\d{6}\.csv"$/);
    expect(r.headers["cache-control"]).toBe("no-store");
    expect(r.rawPayload.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
    const lines = body(r.payload);
    expect(lines[0]).toBe('"Date (UTC)";"Méthode";"Route";"Statut";"Durée (ms)";"Identifiant";"Nom";"Adresse IP";"Taille (octets)"');
    expect(lines.some((l) => /^"\d{4}-\d\d-\d\d \d\d:\d\d:\d\d";"GET";"\/api\/notifications";401;/.test(l))).toBe(true);
    expect(r.payload.includes("\r\n")).toBe(true);
    const a = db.prepare("SELECT action, actor, detail FROM audit WHERE action='journal.export'").get() as { action: string; actor: string; detail: string };
    expect(a.actor).toBe("admin");
    expect(a.detail).toMatch(/^requetes : \d+ ligne\(s\)/);
    app.journal.flush();
    expect(app.journal.read().prepare("SELECT count(*) n FROM events WHERE action='journal.export'").get()).toEqual({ n: 1 });
  });

  it("injection de formules : apostrophe devant = + - @ tabulation et retour chariot ; guillemets RFC 4180", () => {
    for (const s of ["=SOMME(A1)", "+33", "-2", "@cmd", "\tx", "\rx"]) expect(csvCell(s)).toBe(`"'${s}"`);
    expect(csvCell("=1;2")).toBe("\"'=1;2\"");
    expect(csvCell('a"b')).toBe('"a""b"');
    expect(csvCell("ligne\nsuite")).toBe('"ligne\nsuite"');
    expect(csvCell(null)).toBe("");
    expect(csvCell(200)).toBe("200");
    expect(csvLine(["a", "=b", 3])).toBe("\"a\";\"'=b\";3\r\n");
  });

  it("revue v0.17.0 : tout texte entre guillemets ; un segment après « , » ou « ; » qui commence par = + - @ neutralise la cellule", () => {
    // Tableur qui découpe sur la virgule : sans guillemets, « a,=HYPERLINK(…) » donnerait une cellule « =HYPERLINK(…) ».
    expect(csvCell("a,=HYPERLINK(\"http://x\")")).toBe("\"'a,=HYPERLINK(\"\"http://x\"\")\"");
    for (const s of ["a,+1", "a, -1", "a;@x", "x,y;=z"]) expect(csvCell(s)).toBe(`"'${s}"`);
    // Texte ordinaire (virgule, tiret au milieu) : entre guillemets, sans apostrophe.
    for (const s of ["a,b", "jean-paul", "a, b", "/api/tasks/:id", "2026-11-25 10:00:00", ""]) expect(csvCell(s)).toBe(`"${s}"`);
    // Toute virgule ou tout point-virgule d'un texte est donc à l'intérieur de guillemets.
    const line = csvLine(["a,b", "c;d", 4, null]);
    expect(line).toBe("\"a,b\";\"c;d\";4;\r\n");
    expect(cells(line.trimEnd())).toEqual(["a,b", "c;d", "4", ""]);
  });

  it("revue v0.17.0 : HEAD sur l'export = 404, sans travail, sans audit, sans verrou", async () => {
    const { app, db } = await makeApp();
    const admin = await setupAdmin(app);
    const head = await app.inject({ method: "HEAD", url: URL, headers: auth(admin) });
    expect([404, 405]).toContain(head.statusCode);
    expect(db.prepare("SELECT count(*) n FROM audit WHERE action='journal.export'").get()).toEqual({ n: 0 });
    // Verrou libre : un GET juste après passe (pas de 429).
    expect((await get(app, admin)).statusCode).toBe(200);
    expect(db.prepare("SELECT count(*) n FROM audit WHERE action='journal.export'").get()).toEqual({ n: 1 });
  });

  it("injection de formules de bout en bout : détail et identifiant saisi neutralisés", async () => {
    const { app } = await makeApp();
    const admin = await setupAdmin(app);
    app.journal.event({ action: "test.formule", userId: null, actor: "=HYPERLINK(\"http://x\")", ip: null, detail: "@SOMME(1;2)" });
    const r = await get(app, admin, "source=evenements&action=test.");
    expect(r.statusCode).toBe(200);
    const lines = body(r.payload);
    expect(cells(lines[0]!)).toEqual(["Date (UTC)", "Événement", "Identifiant", "Nom", "Identifiant saisi", "Adresse IP", "Détail"]);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(`;"'=HYPERLINK(""http://x"")";`);
    expect(lines[1]).toMatch(/;"'@SOMME\(1;2\)"$/);
  });

  it("filtres : route en texte simple (caractères spéciaux d'expression régulière : jamais d'erreur), méthode, statut, compte, IP", async () => {
    const { app, db } = await makeApp();
    const admin = await setupAdmin(app);
    const alice = await createUser(app, db, "alice");
    await app.inject({ method: "GET", url: "/api/teams/1", headers: auth(alice) }); // 404
    await app.inject({ method: "POST", url: "/api/tasks", headers: auth(alice), payload: { title: "x" } }); // 201
    for (const route of ["/api/(.*)+[", "/.*", "/a\\b$^|?{}", "/100%_"]) {
      const r = await get(app, admin, `route=${encodeURIComponent(route)}`);
      expect(r.statusCode, route).toBe(200);
      expect(body(r.payload), route).toHaveLength(1); // en-tête seulement : rien ne commence par ce texte
    }
    // Même règle pour l'affichage.
    expect((await app.inject({ method: "GET", url: `/api/admin/journal/requetes?route=${encodeURIComponent("/api/(.*)+[")}`, headers: auth(admin) })).statusCode).toBe(200);
    const rows = async (q: string) => body((await get(app, admin, q)).payload).slice(1).map(cells);
    expect((await rows("route=/api/teams/&utilisateur=alice")).map((l) => l[2])).toEqual(["/api/teams/:id"]);
    expect((await rows("methode=POST&utilisateur=ALICE")).map((l) => l.slice(1, 4))).toEqual([["POST", "/api/tasks", "201"]]);
    expect((await rows("statut=4xx&utilisateur=alice")).every((l) => l[3]!.startsWith("4"))).toBe(true);
    expect((await rows("utilisateur=alice&statut=201"))[0]![5]).toBe("alice");
    expect(await rows("ip=10.9.9.9")).toEqual([]);
    expect(await rows("du=2000-01-01T00:00:00Z&au=2000-12-31T23:59:59Z")).toEqual([]);
    const ev = await rows("source=evenements&action=auth.&utilisateur=alice");
    expect(ev.map((l) => l[1])).toEqual(["auth.connexion"]);
  });

  it("validation stricte et bornes", async () => {
    const { app } = await makeApp();
    const admin = await setupAdmin(app);
    const bad = [
      "source=tout", "statut=6xx", "methode=TRACE", "route=api", "route=%2Fa%00b", "ip=1.2.3.4%3Bx", "inconnu=1",
      "du=hier", "du=1999-12-31T23:59:59Z", "au=2999-01-01T00:00:00Z", "du=2027-01-02T00:00:00Z&au=2027-01-01T00:00:00Z",
      "source=evenements&route=/api", "source=evenements&methode=GET", "action=auth.", "source=evenements&action=AUTH%25",
      "utilisateur=" + "a".repeat(65), "route=/" + "a".repeat(200),
    ];
    for (const q of bad) expect((await get(app, admin, q)).statusCode, q).toBe(400);
  });

  it("plafond de lignes : 413 avant tout envoi, rien n'est tronqué en silence", async () => {
    const { app } = await makeApp();
    const admin = await setupAdmin(app);
    const jdb = app.journal.read();
    const ins = jdb.prepare("INSERT INTO requests(at,method,route,status,ms) VALUES(?,'GET','/masse',200,1)");
    const at = new Date(Date.now() - 60e3).toISOString();
    jdb.exec("BEGIN");
    for (let i = 0; i < 100_001; i++) ins.run(at);
    jdb.exec("COMMIT");
    const r = await get(app, admin, "route=/masse");
    expect(r.statusCode).toBe(413);
    expect(r.json().error).toMatch(/resserrez les filtres/);
    jdb.prepare("DELETE FROM requests WHERE id = (SELECT max(id) FROM requests WHERE route='/masse')").run();
    jdb.prepare("DELETE FROM requests WHERE id = (SELECT max(id) FROM requests WHERE route='/masse')").run();
    const ok = await get(app, admin, "route=/masse");
    expect(ok.statusCode).toBe(200);
    expect(body(ok.payload)).toHaveLength(99_999 + 1);
  }, 60_000);

  it("type d'événement : début du code servi par l'index events_action (schéma v3)", () => {
    const j = openJournal(null, { days: 90, maxRows: 1000 });
    const jdb = j.read();
    const { w, arms } = eventsWhere(EventFilters.parse({ action: "auth." }), null, null);
    const { sql, args } = pageSql(w, JOURNAL_COLS.events, 100, arms);
    const plan = (jdb.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args) as { detail: string }[]).map((p) => p.detail).join("\n");
    expect(plan).toContain("events_action");
    j.close();
  });
});

describe("export JSON du journal", () => {
  it("droits : administrateur seulement, comme le CSV", async () => {
    const { app, db } = await makeApp();
    const admin = await setupAdmin(app);
    const alice = await createUser(app, db, "alice");
    const sub = await createUser(app, db, "sous");
    db.prepare("UPDATE users SET sub_admin=1 WHERE username='sous'").run();
    expect((await app.inject({ method: "GET", url: `${URL}?format=json` })).statusCode).toBe(401);
    expect((await get(app, alice, "format=json")).statusCode).toBe(403);
    expect((await get(app, sub, "format=json")).statusCode).toBe(403);
    expect((await get(app, admin, "format=json")).statusCode).toBe(200);
  });

  it("format : csv par défaut, json sur demande, toute autre valeur refusée (400)", async () => {
    const { app, db } = await makeApp();
    const admin = await setupAdmin(app);
    expect((await get(app, admin)).headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect((await get(app, admin, "format=csv")).headers["content-type"]).toBe("text/csv; charset=utf-8");
    for (const q of ["format=xml", "format=JSON", "format="]) expect((await get(app, admin, q)).statusCode, q).toBe(400);
    const r = await get(app, admin, "format=json");
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-type"]).toBe("application/json; charset=utf-8");
    expect(r.headers["content-disposition"]).toMatch(/^attachment; filename="vaeom-journal-requetes-\d{8}-\d{6}\.json"$/);
    expect(r.headers["cache-control"]).toBe("no-store");
    expect(r.rawPayload[0]).toBe(0x5b); // « [ » : pas de BOM
    const rows = JSON.parse(r.payload) as Record<string, unknown>[];
    expect(Array.isArray(rows)).toBe(true);
    expect(rows.length).toBeGreaterThan(0);
    expect(Object.keys(rows[0]!)).toEqual(["date", "methode", "route", "statut", "dureeMs", "identifiant", "nom", "ip", "taille"]);
    const audits = db.prepare("SELECT detail FROM audit WHERE action='journal.export' ORDER BY id").all() as { detail: string }[];
    expect(audits.at(-1)!.detail).toMatch(/^requetes : \d+ ligne\(s\) ; format : json/);
    expect(audits[0]!.detail).toMatch(/format : csv/);
  });

  it("valeurs hostiles : guillemets, retours à la ligne, caractères de contrôle, séparateurs Unicode : le JSON reste valide et fidèle", async () => {
    const { app } = await makeApp();
    const admin = await setupAdmin(app);
    const hostile = [
      "a\"b\\c", "ligne\nsuite\r\nfin", "\u0000\u0001\u001f\u007f", "  ", "]}, {\"x\":1", "=HYPERLINK(\"http://x\")", "</script>",
    ];
    for (const [i, d] of hostile.entries()) app.journal.event({ action: `test.json${i}`, userId: null, actor: d.slice(0, 32), ip: null, detail: d });
    const r = await get(app, admin, "source=evenements&action=test.json&format=json");
    expect(r.statusCode).toBe(200);
    const rows = JSON.parse(r.payload) as { evenement: string; detail: string; identifiantSaisi: string; identifiant: string | null }[];
    expect(rows).toHaveLength(hostile.length);
    const byAction = new Map(rows.map((x) => [x.evenement, x]));
    for (const [i, d] of hostile.entries()) {
      expect(byAction.get(`test.json${i}`)!.detail).toBe(d); // pas d'apostrophe ajoutée : aucune formule en JSON
      expect(byAction.get(`test.json${i}`)!.identifiantSaisi).toBe(d.slice(0, 32));
    }
    expect(rows[0]!.identifiant).toBeNull();
    // Aucun caractère de contrôle brut dans le fichier : tout est échappé.
    expect([...r.payload].filter((c) => c.charCodeAt(0) < 0x20 && c !== "\n")).toEqual([]);
  });

  it("aucun résultat : tableau vide valide ; mêmes filtres et validation que le CSV", async () => {
    const { app } = await makeApp();
    const admin = await setupAdmin(app);
    expect(JSON.parse((await get(app, admin, "format=json&ip=10.9.9.9")).payload)).toEqual([]);
    expect((await get(app, admin, "format=json&source=evenements&methode=GET")).statusCode).toBe(400);
  });

  it("jsonRow : séparateur entre deux objets seulement", () => {
    expect(jsonRow({ a: "x\"\n" }, true)).toBe('{"a":"x\\"\\n"}');
    expect(jsonRow({ a: null }, false)).toBe(',\n{"a":null}');
  });

  it("plafond de lignes : 413 aussi en JSON", async () => {
    const { app } = await makeApp();
    const admin = await setupAdmin(app);
    const jdb = app.journal.read();
    const ins = jdb.prepare("INSERT INTO requests(at,method,route,status,ms) VALUES(?,'GET','/masse',200,1)");
    const at = new Date(Date.now() - 60e3).toISOString();
    jdb.exec("BEGIN");
    for (let i = 0; i < 100_001; i++) ins.run(at);
    jdb.exec("COMMIT");
    expect((await get(app, admin, "route=/masse&format=json")).statusCode).toBe(413);
  }, 60_000);
});
