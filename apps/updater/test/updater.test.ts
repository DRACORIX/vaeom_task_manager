import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Builder } from "../src/build.js";
import type { Config } from "../src/config.js";
import type { Git } from "../src/git.js";
import type { Health } from "../src/health.js";
import { PENDING_FILE, readPending, validPending, writePending } from "../src/pending.js";
import type { Links } from "../src/release.js";
import { latestAbove } from "../src/semver.js";
import type { Systemd } from "../src/systemd.js";
import { createUpdater } from "../src/updater.js";

describe("semver : saut de versions", () => {
  it("1.2.0 -> 1.4.0 directement, ignore pré-versions et tags non semver", () => {
    expect(latestAbove(["1.1.0", "1.3.0", "1.4.0", "1.5.0-rc.1", "latest", "sha-abc"], "1.2.0")).toBe("1.4.0");
  });
  it("aucune mise à jour si déjà à la dernière version", () => {
    expect(latestAbove(["1.2.0", "1.1.9"], "1.2.0")).toBeNull();
  });
  it("compare numériquement (1.10.0 > 1.9.0)", () => {
    expect(latestAbove(["1.9.0", "1.10.0"], "1.8.0")).toBe("1.10.0");
  });
});

const sha = (v: string) => v.replace(/\./g, "").padEnd(40, "a");
const rel = (v: string) => `${v}-${sha(v).slice(0, 7)}`;

function writeRelease(dir: string, v: string) {
  mkdirSync(join(dir, "web"), { recursive: true });
  for (const f of ["server.mjs", "healthcheck.mjs", "updater.mjs", "web/index.html"]) writeFileSync(join(dir, f), "x");
  writeFileSync(join(dir, "VERSION"), `${v}\n`);
  writeFileSync(join(dir, "REVISION"), `${sha(v)}\n`);
}

type Opts = {
  tags?: string[];
  current?: string;
  pkgVersion?: string;
  failBuild?: boolean;
  healthy?: boolean;
  failStart?: boolean;
  keep?: number;
  releases?: string[];
  slowExport?: Promise<void>;
  /** Version pointée par le lien au départ (défaut : current). */
  linkTo?: string;
  /** Contenu brut de en-cours.json déposé avant le démarrage de l'updater. */
  pending?: string;
  /** deploy/DEPLOY_VERSION du tag compilé (absent par défaut, comme avant la 0.19.1). */
  deployVersion?: string;
  /** /etc/vaeom/deploy-version posé par install.sh (absent par défaut). */
  installedDeploy?: string;
};

function setup(o: Opts = {}) {
  const root = mkdtempSync(join(tmpdir(), "upd-"));
  const cfg = {
    releasesDir: join(root, "releases"), currentLink: join(root, "releases", "courante"), buildDir: join(root, "build"),
    stateFile: join(root, "etat.json"), appUnit: "vaeom.service", selfUnit: "vaeom-maj.service", healthTimeoutSec: 1, keepReleases: o.keep ?? 3, autoUpdate: true,
    installedDeployVersionFile: join(root, "deploy-version"),
  } as Config;
  if (o.installedDeploy !== undefined) writeFileSync(cfg.installedDeployVersionFile, o.installedDeploy);
  // Données de l'application : l'updater ne doit jamais y toucher (aucun chemin vers elles dans sa configuration).
  const dataDir = join(root, "data");
  mkdirSync(join(dataDir, "backups"), { recursive: true });
  writeFileSync(join(dataDir, "vaeom.db"), "BASE");
  writeFileSync(join(dataDir, "backups", "last-migration.json"), JSON.stringify({ appVersion: "1.4.0", backup: "pre-1-1.4.0.db" }));
  const current = o.current ?? "1.2.0";
  for (const v of new Set([current, ...(o.releases ?? [])])) writeRelease(join(cfg.releasesDir, rel(v)), v);
  const calls: string[] = [];
  const requestFile = join(cfg.releasesDir, "restauration.json");
  const request = () => (existsSync(requestFile) ? readFileSync(requestFile, "utf8") : null);
  const pendingFile = join(root, PENDING_FILE);
  if (o.pending !== undefined) writeFileSync(pendingFile, o.pending);
  const pending = () => (existsSync(pendingFile) ? readFileSync(pendingFile, "utf8") : null);
  const pendingAtSwitch: (string | null)[] = [];
  let link: string | null = join(cfg.releasesDir, rel(o.linkTo ?? current));
  const links: Links = {
    read: () => link,
    point: (_l, t) => {
      calls.push(`lien ${basename(t)}${request() ? ` (demande ${request()})` : ""}`);
      pendingAtSwitch.push(pending());
      link = t;
    },
  };
  const git: Git = {
    fetch: async () => void calls.push("fetch"),
    versions: async () => o.tags ?? ["1.2.0", "1.3.0", "1.4.0"],
    commitOf: async (v) => sha(v),
    exportTo: async (s, dir) => {
      calls.push(`export ${s.slice(0, 7)}`);
      await o.slowExport;
      writeFileSync(join(dir, "package.json"), JSON.stringify({ version: o.pkgVersion ?? "1.4.0" }));
      if (o.deployVersion !== undefined) {
        mkdirSync(join(dir, "deploy"), { recursive: true });
        writeFileSync(join(dir, "deploy", "DEPLOY_VERSION"), o.deployVersion);
      }
    },
  };
  const builder: Builder = {
    install: async () => void calls.push("npm ci"),
    build: async (dir) => {
      calls.push("npm run build");
      if (o.failBuild) throw new Error("npm run build : code 1 (erreur de compilation)");
      for (const d of ["apps/server/dist", "apps/updater/dist", "apps/web/dist"]) mkdirSync(join(dir, d), { recursive: true });
      for (const f of ["apps/server/dist/server.mjs", "apps/server/dist/server.mjs.LEGAL.txt", "apps/server/dist/healthcheck.mjs", "apps/updater/dist/updater.mjs", "apps/web/dist/index.html"]) {
        writeFileSync(join(dir, f), f);
      }
    },
  };
  const systemd: Systemd = {
    restart: async (u) => void calls.push(`restart ${u}`),
    stop: async (u) => void calls.push(`stop ${u}`),
    start: async (u) => {
      calls.push(`start ${u}`);
      if (o.failStart) throw new Error("systemctl start : code 1");
    },
    restartLater: async (u) => void calls.push(`restart --no-block ${u}`),
    isFailed: async () => false,
    crashLooping: async () => false,
  };
  const health: Health = {
    wait: async (v, _t, lenient) => {
      calls.push(`santé ${v ?? "-"}${lenient ? " souple" : ""}`);
      if (!lenient && o.healthy === false) throw new Error("contrôle de santé en échec : réponse 503");
    },
  };
  const up = createUpdater(cfg, { git, builder, systemd, health, links });
  return { up, cfg, calls, root, dataDir, requestFile, request, pending, pendingFile, pendingAtSwitch, link: () => link && basename(link) };
}

/** Instantané récursif (chemins + contenus) d'un dossier. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    const p = join(e.parentPath, e.name);
    out[p] = e.isFile() ? readFileSync(p, "utf8") : "<dossier>";
  }
  return out;
}

const touched = (calls: string[]) => calls.filter((c) => /^(lien|restart|stop|start)/.test(c));

describe("updater natif", () => {
  it("met à jour 1.2.0 -> 1.4.0 : compilation, bascule, redémarrage, santé, relance de l'updater", async () => {
    const { up, cfg, calls, link } = setup();
    const s = await up.apply();
    expect(s.phase).toBe("done");
    expect(s.current).toBe("1.4.0");
    expect(link()).toBe(rel("1.4.0"));
    expect(calls).toEqual(["fetch", `export ${sha("1.4.0").slice(0, 7)}`, "npm ci", "npm run build", `lien ${rel("1.4.0")}`, "restart vaeom.service", "santé 1.4.0", "restart --no-block vaeom-maj.service"]);
    const dir = join(cfg.releasesDir, rel("1.4.0"));
    expect(readFileSync(join(dir, "VERSION"), "utf8")).toBe("1.4.0\n");
    expect(readFileSync(join(dir, "REVISION"), "utf8").trim()).toBe(sha("1.4.0"));
    expect(readFileSync(join(dir, "updater.mjs"), "utf8")).toBe("apps/updater/dist/updater.mjs");
    expect(existsSync(join(dir, "server.mjs.LEGAL.txt"))).toBe(true);
    expect(readdirSync(cfg.buildDir)).toEqual([]);
    expect(s.history.at(-1)).toMatchObject({ from: "1.2.0", to: "1.4.0", result: "ok" });
  });

  it("échec de compilation : rien n'est touché (lien, service, versions)", async () => {
    const { up, cfg, calls, link } = setup({ failBuild: true });
    const s = await up.apply();
    expect(s.phase).toBe("error");
    expect(s.message).toContain("Échec avant remplacement");
    expect(s.message).toContain("erreur de compilation");
    expect(touched(calls)).toEqual([]);
    expect(link()).toBe(rel("1.2.0"));
    expect(readdirSync(cfg.releasesDir)).toEqual([rel("1.2.0")]);
    expect(readdirSync(cfg.buildDir)).toEqual([]);
    expect(s.failed).toContain("1.4.0");
  });

  it("package.json du tag différent du tag : refusé avant compilation", async () => {
    const { up, calls } = setup({ pkgVersion: "1.3.9" });
    const s = await up.apply();
    expect(s.phase).toBe("error");
    expect(s.message).toContain("le tag v1.4.0 annonce la version 1.3.9");
    expect(calls).not.toContain("npm ci");
    expect(touched(calls)).toEqual([]);
  });

  it("santé en échec : arrêt, demande de restauration, lien remis, relance, santé, demande retirée, rolled_back", async () => {
    const { up, calls, link, request, dataDir } = setup({ healthy: false });
    const before = snapshot(dataDir);
    const s = await up.apply();
    expect(s.phase).toBe("rolled_back");
    expect(s.message).toContain("retour à 1.2.0");
    expect(link()).toBe(rel("1.2.0"));
    expect(calls.slice(-4)).toEqual(["stop vaeom.service", `lien ${rel("1.2.0")} (demande {"version":"1.4.0"})`, "start vaeom.service", "santé 1.2.0 souple"]);
    expect(request()).toBeNull();
    expect(calls).not.toContain("restart --no-block vaeom-maj.service");
    expect(s.current).toBe("1.2.0");
    expect(s.failed).toContain("1.4.0");
    expect(s.history.at(-1)?.result).toBe("rolled_back");
    // Les données de l'application ne sont jamais touchées par l'updater.
    expect(snapshot(dataDir)).toEqual(before);
  });

  it("retour arrière : la demande reste si la version précédente ne redémarre pas (nouvelle tentative au démarrage)", async () => {
    const { up, request } = setup({ healthy: false, failStart: true });
    await up.apply();
    expect(request()).toBe(JSON.stringify({ version: "1.4.0" }));
  });

  it("demande restée d'un retour arrière précédent : retirée avant la bascule, jamais vue par la nouvelle version", async () => {
    const { up, calls, request, requestFile } = setup();
    writeFileSync(requestFile, JSON.stringify({ version: "1.3.0" }));
    const s = await up.apply();
    expect(s.phase).toBe("done");
    expect(calls).toContain(`lien ${rel("1.4.0")}`);
    expect(request()).toBeNull();
  });

  it("retour arrière impossible : erreur explicite, intervention manuelle", async () => {
    const { up } = setup({ healthy: false, failStart: true });
    const s = await up.apply();
    expect(s.phase).toBe("error");
    expect(s.message).toContain("intervention manuelle requise");
    expect(s.history.at(-1)?.result).toBe("error");
  });

  it("le code de l'updater ne contient aucun chemin vers les données de l'application", () => {
    const src = join(import.meta.dirname, "..", "src");
    for (const f of readdirSync(src)) {
      expect(readFileSync(join(src, f), "utf8"), f).not.toMatch(/dataDir|DATA_DIR|\/var\/lib\/vaeom(?!-)/);
    }
  });

  it("tag déjà installé : à jour, aucune compilation ni bascule", async () => {
    const { up, calls } = setup({ current: "1.4.0" });
    expect((await up.check()).message).toBe("À jour");
    const s = await up.apply();
    expect(s.phase).toBe("idle");
    expect(calls.filter((c) => c !== "fetch")).toEqual([]);
  });

  it("version déjà compilée et complète : réutilisée sans recompiler", async () => {
    const { up, calls } = setup({ releases: ["1.4.0"] });
    const s = await up.apply();
    expect(s.phase).toBe("done");
    expect(calls.some((c) => c.startsWith("export") || c.startsWith("npm"))).toBe(false);
  });

  it("version incomplète sur le disque : recompilée", async () => {
    const { up, cfg, calls } = setup({ releases: ["1.4.0"] });
    writeFileSync(join(cfg.releasesDir, rel("1.4.0"), "VERSION"), "1.3.0\n");
    const s = await up.apply();
    expect(s.phase).toBe("done");
    expect(calls).toContain("npm run build");
    expect(readFileSync(join(cfg.releasesDir, rel("1.4.0"), "VERSION"), "utf8")).toBe("1.4.0\n");
  });

  it("opération déjà en cours : la seconde demande ne lance rien", async () => {
    let release!: () => void;
    const { up, calls } = setup({ slowExport: new Promise<void>((r) => (release = r)) });
    await up.check();
    const first = up.apply();
    await Promise.resolve();
    const second = await up.apply();
    expect(second.phase).toBe("pulling");
    expect(await up.check()).toBe(up.state);
    release();
    expect((await first).phase).toBe("done");
    expect(calls.filter((c) => c.startsWith("export"))).toHaveLength(1);
  });

  it("nettoyage KEEP_RELEASES : ne supprime jamais la version en service ni la précédente", async () => {
    const { up, cfg } = setup({ keep: 1, releases: ["1.0.0", "1.1.0", "1.3.0"] });
    const s = await up.apply();
    expect(s.phase).toBe("done");
    expect(readdirSync(cfg.releasesDir).sort()).toEqual([rel("1.2.0"), rel("1.4.0")]);
  });

  it("cible en échec : plus de mise à jour automatique, relance manuelle possible", async () => {
    const { up } = setup({ healthy: false });
    await up.apply();
    await up.check();
    expect(up.state.available).toBe(true);
    expect(up.shouldAutoApply()).toBe(false);
    expect(up.state.message).toContain("relance manuelle");
  });

  it("aucun lien current : refus avant toute bascule", async () => {
    const { cfg, calls } = setup();
    const u2 = createUpdater(cfg, {
      git: { fetch: async () => {}, versions: async () => ["1.4.0"], commitOf: async (v) => sha(v), exportTo: async () => {} },
      builder: { install: async () => {}, build: async () => {} },
      systemd: { restart: async () => void calls.push("restart"), stop: async () => {}, start: async () => {}, restartLater: async () => {}, isFailed: async () => false, crashLooping: async () => false },
      health: { wait: async () => {} },
      links: { read: () => null, point: () => void calls.push("lien") },
    });
    writeRelease(join(cfg.releasesDir, rel("1.4.0")), "1.4.0");
    const s = await u2.apply();
    expect(s.phase).toBe("error");
    expect(s.message).toContain("installation initiale requise");
    expect(touched(calls)).toEqual([]);
  });
});

describe("fichiers d'installation (deploy/DEPLOY_VERSION)", () => {
  it("copié dans le dossier de version ; absent du tag (avant 0.19.1) : rien", async () => {
    const a = setup({ deployVersion: "2\n" });
    expect((await a.up.apply()).phase).toBe("done");
    expect(readFileSync(join(a.cfg.releasesDir, rel("1.4.0"), "DEPLOY_VERSION"), "utf8")).toBe("2\n");
    const b = setup();
    expect((await b.up.apply()).phase).toBe("done");
    expect(existsSync(join(b.cfg.releasesDir, rel("1.4.0"), "DEPLOY_VERSION"))).toBe(false);
    const c = setup({ deployVersion: "deux" });
    expect((await c.up.apply()).phase).toBe("done");
    expect(existsSync(join(c.cfg.releasesDir, rel("1.4.0"), "DEPLOY_VERSION"))).toBe(false);
  });

  it("mise à jour AUTOMATIQUE suspendue si la cible demande des fichiers plus récents (aucune bascule) ; bouton possible", async () => {
    const { up, calls, link } = setup({ deployVersion: "2\n", installedDeploy: "1\n" });
    const s = await up.apply({ auto: true });
    expect(s.phase).toBe("available");
    expect(s.message).toContain("relancer install.sh");
    expect(touched(calls)).toEqual([]);
    expect(link()).toBe(rel("1.2.0"));
    expect(s.failed).toEqual([]);
    // Bouton (manuel) : appliquée, la page avertit ensuite de relancer install.sh.
    const m = await up.apply();
    expect(m.phase).toBe("done");
    expect(link()).toBe(rel("1.4.0"));
  });

  it("automatique : installé absent = 0 (suspendue) ; installé à jour ou cible sans fichier : appliquée", async () => {
    expect((await setup({ deployVersion: "1" }).up.apply({ auto: true })).phase).toBe("available");
    expect((await setup({ deployVersion: "2", installedDeploy: "2" }).up.apply({ auto: true })).phase).toBe("done");
    expect((await setup({ deployVersion: "2", installedDeploy: "3" }).up.apply({ auto: true })).phase).toBe("done");
    expect((await setup({ installedDeploy: "1" }).up.apply({ auto: true })).phase).toBe("done");
  });
});

const trace = (o: Record<string, unknown> = {}) => JSON.stringify({ from: "1.2.0", target: "1.4.0", previous: rel("1.2.0"), at: "2026-11-24T10:00:00.000Z", ...o });

describe("trace en-cours.json (mise à jour interrompue)", () => {
  it("écrite avant la bascule {from, target, previous, at}, supprimée après succès", async () => {
    const { up, pending, pendingAtSwitch } = setup();
    const s = await up.apply();
    expect(s.phase).toBe("done");
    expect(pendingAtSwitch).toHaveLength(1);
    const t = JSON.parse(pendingAtSwitch[0] ?? "null") as Record<string, unknown>;
    expect(Object.keys(t)).toEqual(["from", "target", "previous", "at"]);
    expect(t).toMatchObject({ from: "1.2.0", target: "1.4.0", previous: rel("1.2.0") });
    expect(validPending(t)).not.toBeNull();
    expect(pending()).toBeNull();
  });

  it("supprimée après un retour arrière terminé, absente après une erreur avant bascule", async () => {
    const a = setup({ healthy: false });
    expect((await a.up.apply()).phase).toBe("rolled_back");
    expect(a.pendingAtSwitch[0]).not.toBeNull();
    expect(a.pending()).toBeNull();
    const b = setup({ failBuild: true });
    expect((await b.up.apply()).phase).toBe("error");
    expect(b.pending()).toBeNull();
  });

  it("conservée si le retour arrière échoue (reprise au prochain démarrage)", async () => {
    const { up, pending } = setup({ healthy: false, failStart: true });
    expect((await up.apply()).phase).toBe("error");
    expect(validPending(JSON.parse(pending() ?? "null"))).toMatchObject({ target: "1.4.0", previous: rel("1.2.0") });
  });

  it("démarrage sans trace : rien à faire", async () => {
    const { up, calls } = setup();
    const s = await up.resume();
    expect(s.phase).toBe("idle");
    expect(calls).toEqual([]);
  });

  it("démarrage, lien déjà sur la version précédente : simple nettoyage", async () => {
    const { up, calls, pending } = setup({ releases: ["1.4.0"], pending: trace() });
    const s = await up.resume();
    expect(s.phase).toBe("idle");
    expect(s.message).toContain("interrompue");
    expect(calls).toEqual([]);
    expect(pending()).toBeNull();
  });

  it("démarrage, lien sur la cible en bonne santé : validée, historique ok, trace supprimée", async () => {
    const { up, calls, pending, link } = setup({ releases: ["1.4.0"], linkTo: "1.4.0", pending: trace() });
    const s = await up.resume();
    expect(s.phase).toBe("done");
    expect(s.current).toBe("1.4.0");
    expect(calls).toEqual(["start vaeom.service", "santé 1.4.0"]);
    expect(link()).toBe(rel("1.4.0"));
    expect(s.history.at(-1)).toMatchObject({ from: "1.2.0", to: "1.4.0", result: "ok" });
    expect(pending()).toBeNull();
  });

  it("démarrage, lien sur la cible en échec : retour arrière normal, historique, trace supprimée", async () => {
    const { up, calls, pending, request, link, dataDir } = setup({ releases: ["1.4.0"], linkTo: "1.4.0", pending: trace(), healthy: false });
    const before = snapshot(dataDir);
    const s = await up.resume();
    expect(s.phase).toBe("rolled_back");
    expect(s.message).toContain("Reprise");
    expect(calls).toEqual([
      "start vaeom.service", "santé 1.4.0", "stop vaeom.service", `lien ${rel("1.2.0")} (demande {"version":"1.4.0"})`, "start vaeom.service", "santé 1.2.0 souple",
    ]);
    expect(link()).toBe(rel("1.2.0"));
    expect(request()).toBeNull();
    expect(pending()).toBeNull();
    expect(s.failed).toContain("1.4.0");
    expect(s.history.at(-1)).toMatchObject({ from: "1.2.0", to: "1.4.0", result: "rolled_back" });
    expect(snapshot(dataDir)).toEqual(before);
  });

  it("démarrage, retour arrière impossible : erreur, trace conservée", async () => {
    const { up, pending } = setup({ releases: ["1.4.0"], linkTo: "1.4.0", pending: trace(), healthy: false, failStart: true });
    const s = await up.resume();
    expect(s.phase).toBe("error");
    expect(s.message).toContain("intervention manuelle");
    expect(pending()).not.toBeNull();
  });

  it("démarrage, lien sur une autre version : rien n'est touché, intervention manuelle", async () => {
    const { up, calls, pending } = setup({ releases: ["1.3.0", "1.4.0"], linkTo: "1.3.0", pending: trace() });
    const s = await up.resume();
    expect(s.phase).toBe("error");
    expect(s.message).toContain("intervention manuelle");
    expect(calls).toEqual([]);
    expect(pending()).toBeNull();
  });

  it.each([
    ["semver invalide", trace({ target: "1.4.0-rc.1" })],
    ["dossier précédent invalide", trace({ previous: "../../etc" })],
    ["champ en trop", trace({ extra: 1 })],
    ["champ manquant", JSON.stringify({ from: "1.2.0", target: "1.4.0", previous: rel("1.2.0") })],
    ["date invalide", trace({ at: "hier" })],
    ["JSON illisible", "{"],
    ["taille excessive", JSON.stringify({ x: "a".repeat(5000) })],
  ])("démarrage, trace invalide (%s) : ignorée et supprimée, rien n'est touché", async (_n, raw) => {
    const { up, calls, pending } = setup({ releases: ["1.4.0"], linkTo: "1.4.0", pending: raw });
    const s = await up.resume();
    expect(s.phase).toBe("error");
    expect(s.message).toContain("invalide");
    expect(calls).toEqual([]);
    expect(pending()).toBeNull();
  });

  it("écriture atomique et lecture : aucun fichier temporaire restant, lien refusé", () => {
    const dir = mkdtempSync(join(tmpdir(), "encours-"));
    const file = join(dir, PENDING_FILE);
    writePending(file, { from: "1.2.0", target: "1.4.0", previous: rel("1.2.0"), at: "2026-11-24T10:00:00.000Z" });
    expect(readdirSync(dir)).toEqual([PENDING_FILE]);
    expect(readPending(file)).toEqual({ status: "ok", pending: { from: "1.2.0", target: "1.4.0", previous: rel("1.2.0"), at: "2026-11-24T10:00:00.000Z" } });
    expect(readPending(join(dir, "absent.json"))).toEqual({ status: "absent" });
    const sub = join(dir, "dossier");
    mkdirSync(sub);
    expect(readPending(sub).status).toBe("invalid");
  });
});

describe("BUILD_DIR vidé avant chaque compilation", () => {
  it("restes d'une compilation interrompue supprimés, liens retirés sans être suivis", async () => {
    const { up, cfg, root } = setup();
    mkdirSync(join(cfg.buildDir, "1.3.0-reste", "apps"), { recursive: true });
    writeFileSync(join(cfg.buildDir, "1.3.0-reste", "apps", "f"), "x");
    writeFileSync(join(cfg.buildDir, "fichier"), "x");
    const outside = join(root, "hors");
    mkdirSync(outside);
    writeFileSync(join(outside, "precieux"), "garder");
    symlinkSync(outside, join(cfg.buildDir, "lien"), process.platform === "win32" ? "junction" : "dir");
    const s = await up.apply();
    expect(s.phase).toBe("done");
    expect(readdirSync(cfg.buildDir)).toEqual([]);
    expect(readFileSync(join(outside, "precieux"), "utf8")).toBe("garder");
  });
});
