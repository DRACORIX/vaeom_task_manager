import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Builder } from "../src/build.js";
import type { Config } from "../src/config.js";
import { type Git, SignersError } from "../src/git.js";
import type { Health } from "../src/health.js";
import { PENDING_FILE, readPending, validPending, writePending } from "../src/pending.js";
import type { Links } from "../src/release.js";
import { copyTreeStrict } from "../src/release.js";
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
const obj = (v: string) => v.replace(/\./g, "").padEnd(40, "b");
/** Horloge des tests : traces « en-cours » datées de 5 min avant, tags publiés 100 h avant (au-delà des 72 h). */
const NOW = Date.parse("2026-11-24T10:05:00.000Z");
const OLD_TAG = NOW / 1000 - 100 * 3600;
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
  /** Date de publication (secondes) du tag signé, par version (défaut : 100 h avant). */
  tagDate?: Record<string, number>;
  /** Versions dont la vérification (signature, nom, branche) échoue. */
  badSig?: string[];
  /** Objet du tag (S-42) renvoyé par la vérification, par version (défaut : stable). */
  tagObject?: Record<string, string>;
  /** Fichier des signataires absent : toute vérification échoue (SignersError). */
  noSigners?: boolean;
  /** Fichier d'état partagé (redémarrage simulé de l'updater). */
  stateFile?: string;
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
    releasesDir: join(root, "releases"), currentLink: join(root, "releases", "courante"), compileDir: join(root, "compil"),
    stateFile: o.stateFile ?? join(root, "etat.json"), appUnit: "vaeom.service", selfUnit: "vaeom-maj.service", healthTimeoutSec: 1, keepReleases: o.keep ?? 3, autoUpdate: true,
    installedDeployVersionFile: join(root, "deploy-version"), autoDelayHours: 72,
  } as Config;
  const tree = join(cfg.compileDir, "travail", "arbre");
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
  const verified: string[] = [];
  const git: Git = {
    fetch: async () => void calls.push("fetch"),
    versions: async () => o.tags ?? ["1.2.0", "1.3.0", "1.4.0"],
    verify: async (v) => {
      verified.push(v);
      if (o.noSigners) throw new SignersError("aucune clé de signature autorisée utilisable (absent) : relancez « sudo bash install.sh »");
      if (o.badSig?.includes(v)) throw new Error(`signature du tag v${v} absente, invalide ou d'une clé non autorisée : refusé`);
      return { version: v, tagObject: o.tagObject?.[v] ?? obj(v), commit: sha(v), date: o.tagDate?.[v] ?? OLD_TAG };
    },
    fileAt: async (_s, path) => {
      if (path === "package.json") return JSON.stringify({ version: o.pkgVersion ?? "1.4.0" });
      if (path === "deploy/DEPLOY_VERSION" && o.deployVersion !== undefined) return o.deployVersion;
      throw new Error("git show : code 128 (absent)");
    },
    archiveTo: async (s, tar) => {
      calls.push(`export ${s.slice(0, 7)}`);
      await o.slowExport;
      writeFileSync(tar, "archive");
    },
  };
  const builder: Builder = {
    install: async () => void calls.push("npm ci"),
    build: async () => {
      calls.push("npm run build");
      if (o.failBuild) throw new Error("npm run build : code 1 (erreur de compilation)");
      for (const d of ["apps/server/dist", "apps/updater/dist", "apps/web/dist"]) mkdirSync(join(tree, d), { recursive: true });
      for (const f of ["apps/server/dist/server.mjs", "apps/server/dist/server.mjs.LEGAL.txt", "apps/server/dist/healthcheck.mjs", "apps/updater/dist/updater.mjs", "apps/web/dist/index.html"]) {
        writeFileSync(join(tree, f), f);
      }
    },
  };
  const systemd: Systemd = {
    restart: async (u) => {
      calls.push(`restart ${u}`);
      if (o.failStart && request()) throw new Error("systemctl restart : code 1");
    },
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
  let clock = NOW;
  const up = createUpdater(cfg, { git, builder, systemd, health, links, now: () => clock });
  const tar = join(cfg.compileDir, "source", "source.tar");
  return {
    up, cfg, calls, root, dataDir, requestFile, request, pending, pendingFile, pendingAtSwitch, tree, tar, verified, link: () => link && basename(link),
    setClock: (t: number) => void (clock = t),
  };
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

const touched = (calls: string[]) => calls.filter((c) => /^(lien|restart|start)/.test(c));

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
    expect(existsSync(join(cfg.compileDir, "source", "source.tar"))).toBe(false);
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
    expect(existsSync(join(cfg.compileDir, "source", "source.tar"))).toBe(false);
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

  it("santé en échec : demande de restauration, lien remis, relance (sans arrêt, refusé par polkit), santé, demande retirée, rolled_back", async () => {
    const { up, calls, link, request, dataDir } = setup({ healthy: false });
    const before = snapshot(dataDir);
    const s = await up.apply();
    expect(s.phase).toBe("rolled_back");
    expect(s.message).toContain("retour à 1.2.0");
    expect(link()).toBe(rel("1.2.0"));
    expect(calls.slice(-3)).toEqual([`lien ${rel("1.2.0")} (demande {"version":"1.4.0"})`, "restart vaeom.service", "santé 1.2.0 souple"]);
    expect(calls.some((c) => c.startsWith("stop"))).toBe(false);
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
      git: {
        fetch: async () => {}, versions: async () => ["1.4.0"], verify: async (v) => ({ version: v, tagObject: obj(v), commit: sha(v), date: OLD_TAG }),
        fileAt: async () => JSON.stringify({ version: "1.4.0" }), archiveTo: async () => {},
      },
      builder: { install: async () => {}, build: async () => {} },
      systemd: { restart: async () => void calls.push("restart"), start: async () => {}, restartLater: async () => {}, isFailed: async () => false, crashLooping: async () => false },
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
      "start vaeom.service", "santé 1.4.0", `lien ${rel("1.2.0")} (demande {"version":"1.4.0"})`, "restart vaeom.service", "santé 1.2.0 souple",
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

describe("chaîne de confiance des versions (S-01, S-42)", () => {
  it("tag non vérifié (signature, nom, branche) : jamais compilé ; la plus haute version vérifiée est proposée", async () => {
    const { up, calls, verified } = setup({ tags: ["1.2.0", "1.3.0", "1.4.0", "9.9.9"], badSig: ["9.9.9"], pkgVersion: "1.4.0" });
    const c = await up.check();
    expect(c.latest).toBe("1.4.0");
    expect(c.message).toContain("v9.9.9");
    expect(c.message).toContain("refusé");
    expect(verified.slice(0, 2)).toEqual(["9.9.9", "1.4.0"]);
    const s = await up.apply();
    expect(s.phase).toBe("done");
    expect(calls).not.toContain(`export ${sha("9.9.9").slice(0, 7)}`);
  });

  it("bouton sur un tag qui ne se vérifie plus : refusé avant toute extraction", async () => {
    const o: Opts = {};
    const { up, calls } = setup(o);
    await up.check();
    o.badSig = ["1.4.0"];
    const s = await up.apply();
    expect(s.phase).toBe("error");
    expect(s.message).toContain("signature");
    expect(calls.some((c) => c.startsWith("export") || c.startsWith("npm"))).toBe(false);
    expect(touched(calls)).toEqual([]);
  });

  it("fichier des signataires absent : vérification en erreur, message qui dit quoi faire, rien n'est proposé", async () => {
    const { up, calls } = setup({ noSigners: true });
    const c = await up.check();
    expect(c.phase).toBe("error");
    expect(c.message).toContain("install.sh");
    expect(c.available).toBe(false);
    expect((await up.apply()).phase).toBe("error");
    expect(calls.some((x) => x.startsWith("export"))).toBe(false);
  });

  it("tag recréé ou déplacé (autre objet sous le même nom) : refusé, même après redémarrage de l'updater (mémoire sur disque)", async () => {
    const o: Opts = {};
    const first = setup(o);
    await first.up.check();
    const etat = JSON.parse(readFileSync(first.cfg.stateFile, "utf8")) as { tags: Record<string, string> };
    expect(etat.tags["1.4.0"]).toBe(obj("1.4.0"));
    // Redémarrage : nouvel updater sur le même fichier d'état ; le tag 1.4.0 désigne désormais un autre objet.
    const second = setup({ stateFile: first.cfg.stateFile, tagObject: { "1.4.0": "c".repeat(40) } });
    const c = await second.up.check();
    expect(c.latest).toBe("1.3.0");
    expect(c.message).toContain("recréé ou déplacé");
    expect(second.verified).toContain("1.4.0");
  });

  it("état écrit de façon atomique (S-66) : aucun fichier temporaire, contenu relu et validé", async () => {
    const { up, cfg } = setup();
    await up.check();
    expect(readdirSync(dirname(cfg.stateFile)).filter((n) => n.includes(".tmp"))).toEqual([]);
    writeFileSync(cfg.stateFile, JSON.stringify({ history: [{ at: 1 }], failed: ["../x", "1.4.0"], tags: { "1.4.0": "pas-un-sha", "x": obj("1.0.0") } }));
    const again = setup({ stateFile: cfg.stateFile });
    expect(again.up.state.history).toEqual([]);
    expect(again.up.state.failed).toEqual(["1.4.0"]);
  });
});

describe("délai avant application automatique (S-21)", () => {
  const H = 3600;
  it("version publiée depuis moins de 72 h : proposée au bouton, jamais appliquée automatiquement", async () => {
    const { up, calls, link } = setup({ tagDate: { "1.4.0": NOW / 1000 - 10 * H, "1.3.0": NOW / 1000 - 10 * H } });
    const c = await up.check();
    expect(c.latest).toBe("1.4.0");
    expect(up.shouldAutoApply()).toBe(false);
    expect(c.message).toContain("72 h");
    const a = await up.apply({ auto: true });
    expect(a.phase).toBe("available");
    expect(touched(calls)).toEqual([]);
    expect(link()).toBe(rel("1.2.0"));
    // Bouton : immédiat.
    expect((await up.apply()).phase).toBe("done");
    expect(link()).toBe(rel("1.4.0"));
  });

  it("automatique : la plus haute version publiée depuis 72 h (1.3.0), pas la plus récente (1.4.0, 10 h)", async () => {
    const { up, link } = setup({ pkgVersion: "1.3.0", tagDate: { "1.4.0": NOW / 1000 - 10 * H, "1.3.0": NOW / 1000 - 80 * H } });
    await up.check();
    expect(up.state.latest).toBe("1.4.0");
    expect(up.shouldAutoApply()).toBe(true);
    const s = await up.apply({ auto: true });
    expect(s.phase).toBe("done");
    expect(link()).toBe(rel("1.3.0"));
  });

  it("le délai se compte sur la date du tag signé : 72 h pile appliquée, date dans le futur jamais", async () => {
    const a = setup({ tagDate: { "1.4.0": NOW / 1000 - 72 * H, "1.3.0": NOW / 1000 + 100 * H } });
    await a.up.check();
    expect(a.up.shouldAutoApply()).toBe(true);
    const b = setup({ tags: ["1.2.0", "1.4.0"], tagDate: { "1.4.0": NOW / 1000 + 100 * H } });
    await b.up.check();
    expect(b.up.shouldAutoApply()).toBe(false);
    expect((await b.up.apply({ auto: true })).phase).toBe("available");
  });

  it("la date est revérifiée au moment d'appliquer (pas seulement à la vérification)", async () => {
    const o: Opts = {};
    const { up, link } = setup(o);
    await up.check();
    expect(up.shouldAutoApply()).toBe(true);
    o.tagDate = { "1.4.0": NOW / 1000 - H };
    const s = await up.apply({ auto: true });
    expect(s.phase).toBe("available");
    expect(link()).toBe(rel("1.2.0"));
  });
});

describe("reprise d'une trace ancienne (S-44)", () => {
  it("trace de plus de 15 min, cible en échec : aucun retour arrière ni demande de restauration, intervention manuelle", async () => {
    const { up, calls, request, link, pending } = setup({
      releases: ["1.4.0"], linkTo: "1.4.0", healthy: false, pending: trace({ at: new Date(NOW - 16 * 60_000).toISOString() }),
    });
    const s = await up.resume();
    expect(s.phase).toBe("error");
    expect(s.message).toContain("plus de 15 min");
    expect(calls).toEqual(["start vaeom.service", "santé 1.4.0"]);
    expect(request()).toBeNull();
    expect(link()).toBe(rel("1.4.0"));
    expect(pending()).toBeNull();
  });

  it("trace datée dans le futur (horloge reculée) : traitée comme ancienne", async () => {
    const { up, request } = setup({ releases: ["1.4.0"], linkTo: "1.4.0", healthy: false, pending: trace({ at: new Date(NOW + 10 * 60_000).toISOString() }) });
    expect((await up.resume()).message).toContain("plus de 15 min");
    expect(request()).toBeNull();
  });

  it("trace ancienne mais cible en bonne santé : validée normalement", async () => {
    const { up } = setup({ releases: ["1.4.0"], linkTo: "1.4.0", pending: trace({ at: new Date(NOW - 3 * 86400_000).toISOString() }) });
    expect((await up.resume()).phase).toBe("done");
  });
});

describe("compilation isolée : sortie du compte de compilation (S-04)", () => {
  it.skipIf(process.platform === "win32")("lien symbolique dans la sortie compilée : refusé, rien n'est basculé, rien n'est copié hors de l'arbre", async () => {
    const { up, calls, cfg, root, tree, link } = setup();
    const secret = join(root, "secret");
    writeFileSync(secret, "NE PAS COPIER");
    mkdirSync(join(tree, "apps", "web", "dist"), { recursive: true });
    symlinkSync(secret, join(tree, "apps", "web", "dist", "fuite.txt"));
    const s = await up.apply();
    expect(s.phase).toBe("error");
    expect(s.message).toContain("élément refusé");
    expect(touched(calls)).toEqual([]);
    expect(link()).toBe(rel("1.2.0"));
    expect(readdirSync(cfg.releasesDir)).toEqual([rel("1.2.0")]);
  });

  it.skipIf(process.platform === "win32")("dossier de sortie remplacé par un lien : refusé", () => {
    const base = mkdtempSync(join(tmpdir(), "arbre-"));
    const elsewhere = mkdtempSync(join(tmpdir(), "ailleurs-"));
    writeFileSync(join(elsewhere, "etat.json"), "{}");
    mkdirSync(join(base, "apps", "server"), { recursive: true });
    symlinkSync(elsewhere, join(base, "apps", "server", "dist"));
    expect(() => copyTreeStrict(base, "apps/server/dist", join(base, "sortie"))).toThrow("lien refusé");
  });

  it.skipIf(process.platform === "win32")("arbre compilé (travail/arbre) remplacé par un lien : refusé, rien n'est lu au travers", () => {
    const d = mkdtempSync(join(tmpdir(), "travail-"));
    const elsewhere = mkdtempSync(join(tmpdir(), "ailleurs-"));
    mkdirSync(join(elsewhere, "apps", "server", "dist"), { recursive: true });
    writeFileSync(join(elsewhere, "apps", "server", "dist", "etat.json"), "{}");
    symlinkSync(elsewhere, join(d, "arbre"));
    const out = join(d, "sortie");
    expect(() => copyTreeStrict(join(d, "arbre"), "apps/server/dist", out)).toThrow("lien refusé");
    expect(existsSync(out)).toBe(false);
  });
});
