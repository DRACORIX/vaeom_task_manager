import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Config } from "../src/config.js";
import type { Docker } from "../src/docker.js";
import { latestAbove } from "../src/semver.js";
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

type Fake = { healthy: boolean; label?: string; failCleanup?: boolean; calls: string[]; containers: Map<string, { name: string; image: string; running: boolean }> };

function fakeDocker(f: Fake): Docker {
  let n = 0;
  const inspect = async (id: string) => {
    const c = f.containers.get(id)!;
    const version = c.image.split(":")[1] === "latest" ? "1.2.0" : c.image.split(":")[1]!;
    return {
      Id: id, Name: `/${c.name}`,
      Config: { Image: c.image, Env: ["APP_VERSION=" + version, "PUBLIC_ORIGIN=https://x"], Labels: { "vaeom.role": "app", "org.opencontainers.image.version": version } },
      HostConfig: { Binds: ["data:/data"] },
      NetworkSettings: { Networks: { vaeom_default: { Aliases: ["app", id.slice(0, 12)] } } },
      State: { Running: c.running, Health: { Status: id === "old" ? "healthy" : f.healthy ? "healthy" : "unhealthy" } },
    };
  };
  return {
    pull: async (i, t) => void f.calls.push(`pull ${i}:${t}`),
    imageInspect: async (ref) => {
      const v = ref.endsWith("latest") ? "1.2.0" : ref.split(":")[1]!;
      return { Id: "img", RepoDigests: [`${ref.split(":")[0]}@sha256:abc`], Config: { Labels: { "org.opencontainers.image.version": f.label ?? v }, Env: [`APP_VERSION=${v}`] } } as never;
    },
    tag: async (r, repo, t) => {
      f.calls.push(`tag ${r} ${repo}:${t}`);
      if (f.failCleanup) throw new Error("tag KO");
    },
    findByLabel: async () => [...f.containers.entries()].filter(([, c]) => c.name === "vaeom-app").map(([Id, c]) => ({ Id, Names: [c.name] })),
    inspect: inspect as never,
    create: async (name, body) => {
      const id = `new${n++}`;
      f.calls.push(`create ${name} ${(body as { Image: string }).Image} env=${(body as { Env: string[] }).Env.join(",")}`);
      f.containers.set(id, { name, image: (body as { Image: string }).Image, running: false });
      return id;
    },
    start: async (id) => { f.calls.push(`start ${id}`); f.containers.get(id)!.running = true; },
    stop: async (id) => { f.calls.push(`stop ${id}`); f.containers.get(id)!.running = false; },
    rename: async (id, name) => { f.calls.push(`rename ${id} ${name}`); f.containers.get(id)!.name = name; },
    remove: async (id) => { f.calls.push(`remove ${id}`); f.containers.delete(id); },
  };
}

function setup(healthy: boolean, verifyOk = true, extra: Partial<Fake> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "upd-"));
  const cfg = {
    image: "ghcr.io/dracorix/task_manager", appLabel: "vaeom.role=app", healthTimeoutSec: 1, dataDir: dir,
    stateFile: join(dir, "state.json"), autoUpdate: true, verifySignature: true,
  } as Config;
  const f: Fake = { healthy, ...extra, calls: [], containers: new Map([["old", { name: "vaeom-app", image: "ghcr.io/dracorix/task_manager:latest", running: true }]]) };
  const up = createUpdater(cfg, {
    docker: fakeDocker(f),
    registry: { tags: async () => ["1.2.0", "1.3.0", "1.4.0"], authHeader: () => "e30" },
    verify: async (ref, version) => {
      f.calls.push(`verify ${ref} ${version}`);
      if (!verifyOk) throw new Error("signature invalide");
    },
    sleep: async () => {},
  });
  return { up, f, dir };
}

describe("updater", () => {
  it("met à jour 1.2.0 -> 1.4.0 : pull, signature, remplacement, santé, nettoyage", async () => {
    const { up, f } = setup(true);
    const s = await up.apply();
    expect(s.phase).toBe("done");
    expect(s.current).toBe("1.4.0");
    expect(f.calls).toContain("pull ghcr.io/dracorix/task_manager:1.4.0");
    expect(f.calls).toContain("verify ghcr.io/dracorix/task_manager@sha256:abc 1.4.0");
    expect(f.calls).toContain("remove old");
    expect(f.calls).toContain("tag ghcr.io/dracorix/task_manager:1.4.0 ghcr.io/dracorix/task_manager:latest");
    const create = f.calls.find((c) => c.startsWith("create"))!;
    expect(create).toContain("vaeom-app ghcr.io/dracorix/task_manager@sha256:abc");
    expect(create).not.toContain("APP_VERSION=1.2.0");
    expect(create).toContain("PUBLIC_ORIGIN=https://x");
  });

  it("santé en échec : retour à l'ancien conteneur et restauration de la base", async () => {
    const { up, f, dir } = setup(false);
    mkdirSync(join(dir, "backups"));
    writeFileSync(join(dir, "backups", "pre-1-1.4.0.db"), "SAUVEGARDE");
    writeFileSync(join(dir, "vaeom.db"), "MIGRÉE");
    writeFileSync(join(dir, "backups", "last-migration.json"), JSON.stringify({ appVersion: "1.4.0", backup: "/data/backups/pre-1-1.4.0.db" }));
    const s = await up.apply();
    expect(s.phase).toBe("rolled_back");
    expect(s.message).toContain("base restaurée");
    expect(readFileSync(join(dir, "vaeom.db"), "utf8")).toBe("SAUVEGARDE");
    expect(f.calls).toContain("rename old vaeom-app");
    expect(f.calls.at(-1)).toBe("start old");
    expect(s.history.at(-1)?.result).toBe("rolled_back");
  });

  it("signature invalide : rien n'est remplacé", async () => {
    const { up, f } = setup(true, false);
    const s = await up.apply();
    expect(s.phase).toBe("error");
    expect(f.calls.some((c) => c.startsWith("stop") || c.startsWith("create"))).toBe(false);
    expect(f.containers.get("old")?.running).toBe(true);
  });

  it("image dont le label de version ne correspond pas au tag : refusée", async () => {
    const { up, f } = setup(true, true, { label: "1.1.0" });
    const s = await up.apply();
    expect(s.phase).toBe("error");
    expect(s.message).toContain("annonce la version 1.1.0");
    expect(f.calls.some((c) => c.startsWith("verify") || c.startsWith("stop"))).toBe(false);
  });

  it("échec du nettoyage après validation : pas de retour arrière, nouveau conteneur conservé", async () => {
    const { up, f } = setup(true, true, { failCleanup: true });
    const s = await up.apply();
    expect(s.phase).toBe("done");
    expect(s.message).toContain("nettoyage incomplet");
    expect(f.calls.some((c) => c.startsWith("remove new"))).toBe(false);
  });

  it("cible en échec : plus de mise à jour automatique, relance manuelle possible", async () => {
    const { up } = setup(false);
    await up.apply();
    await up.check();
    expect(up.state.available).toBe(true);
    expect(up.shouldAutoApply()).toBe(false);
    expect(up.state.message).toContain("relance manuelle");
  });

  it("métadonnées de sauvegarde piégées (..) : ignorées, ancien conteneur redémarré", async () => {
    const { up, f, dir } = setup(false);
    mkdirSync(join(dir, "backups"));
    writeFileSync(join(dir, "backups", "last-migration.json"), JSON.stringify({ appVersion: "1.4.0", backup: ".." }));
    const s = await up.apply();
    expect(s.phase).toBe("rolled_back");
    expect(s.message).not.toContain("base restaurée");
    expect(f.calls.at(-1)).toBe("start old");
  });
});
