import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { npmBuilder } from "../src/build.js";
import { loadConfig } from "../src/config.js";
import { type Run, run } from "../src/exec.js";
import { GIT_ENV, GIT_OPTS, gitRepo } from "../src/git.js";
import { httpHealth } from "../src/health.js";
import { RESTORE_REQUEST, fsLinks, prune, removeRestoreRequest, writeRestoreRequest } from "../src/release.js";
import { systemctl } from "../src/systemd.js";

const TOKEN = "t".repeat(32);

function recorder(out = "", fail: (cmd: string, args: string[]) => boolean = () => false) {
  const calls: string[][] = [];
  const envs: (Record<string, string> | undefined)[] = [];
  const fake: Run = async (cmd, args, opts) => {
    calls.push([cmd, ...args]);
    envs.push(opts?.env);
    if (fail(cmd, args)) throw new Error(`${cmd} : code 1`);
    return out;
  };
  return { calls, envs, fake };
}

const URL = "https://github.com/DRACORIX/vaeom_task_manager.git";
const CLOSED_ENV = {
  GIT_TERMINAL_PROMPT: "0", GIT_ALLOW_PROTOCOL: "https", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GCM_INTERACTIVE: "never",
};
const G = ["git", "-c", "credential.helper=", "-c", "http.sslVerify=true", "-c", "core.fsmonitor=", "-c", "core.hooksPath=/dev/null"];

describe("configuration", () => {
  it("défauts de l'installation native", () => {
    const c = loadConfig({ UPDATER_TOKEN: TOKEN, DATA_DIR: "/var/lib/vaeom" });
    expect(c).toEqual({
      host: "127.0.0.1", port: 8081, token: TOKEN, repoDir: "/opt/vaeom/repo", releasesDir: "/opt/vaeom/releases", currentLink: "/opt/vaeom/releases/courante",
      buildDir: "/var/lib/vaeom-maj/build", repoUrl: URL,
      stateFile: "/var/lib/vaeom-maj/etat.json", appUnit: "vaeom.service", selfUnit: "vaeom-maj.service", healthUrl: "http://127.0.0.1:8080",
      healthTimeoutSec: 120, keepReleases: 3, autoUpdate: false, checkIntervalHours: 6, installedDeployVersionFile: "/etc/vaeom/deploy-version",
    });
    // DATA_DIR n'existe plus pour l'updater : ignorée même si présente dans l'environnement.
    expect(Object.values(c)).not.toContain("/var/lib/vaeom");
  });
  it.each([
    [{ UPDATER_TOKEN: "court" }, "32 caractères"],
    [{ REPO_DIR: "opt/vaeom/repo" }, "REPO_DIR"],
    [{ RELEASES_DIR: "/opt/vaeom/../etc" }, "RELEASES_DIR"],
    [{ APP_UNIT: "vaeom.service; reboot" }, "APP_UNIT"],
    [{ SELF_UNIT: "Vaeom.service" }, "SELF_UNIT"],
    [{ SELF_UNIT: "vaeom.service" }, "doivent différer"],
    [{ UPDATER_HOST: "0.0.0.0x" }, "UPDATER_HOST"],
    [{ UPDATER_PORT: "80a" }, "UPDATER_PORT"],
    [{ UPDATER_PORT: "70000" }, "UPDATER_PORT"],
    [{ AUTO_UPDATE: "oui" }, "AUTO_UPDATE"],
    [{ INSTALLED_DEPLOY_VERSION_FILE: "etc/vaeom/deploy-version" }, "INSTALLED_DEPLOY_VERSION_FILE"],
    [{ KEEP_RELEASES: "0" }, "KEEP_RELEASES"],
    [{ HEALTH_URL: "file:///etc/passwd" }, "HEALTH_URL"],
    [{ HEALTH_URL: "http://127.0.0.1:8080/api" }, "HEALTH_URL"],
    [{ BUILD_DIR: "/opt/vaeom/repo" }, "distincts"],
    [{ CURRENT_LINK: "/opt/vaeom/current" }, "CURRENT_LINK"],
    [{ CURRENT_LINK: "/opt/vaeom/releases/x/courante" }, "CURRENT_LINK"],
    [{ CURRENT_LINK: "/opt/vaeom/releases/restauration" }, "CURRENT_LINK"],
    [{ CURRENT_LINK: "/opt/vaeom/releases/1.2.0-abcdef1" }, "CURRENT_LINK"],
    [{ BUILD_DIR: "/opt/vaeom/releases/build" }, "BUILD_DIR"],
    [{ REPO_DIR: "/opt" }, "REPO_DIR"],
    [{ REPO_URL: "ssh://git@github.com/DRACORIX/vaeom_task_manager.git" }, "REPO_URL"],
    [{ REPO_URL: "git@github.com:DRACORIX/vaeom_task_manager.git" }, "REPO_URL"],
    [{ REPO_URL: "http://github.com/DRACORIX/vaeom_task_manager.git" }, "REPO_URL"],
    [{ REPO_URL: "file:///opt/vaeom/repo" }, "REPO_URL"],
    [{ REPO_URL: "--upload-pack=touch /tmp/x" }, "REPO_URL"],
    [{ REPO_URL: "https://github.com/DRACORIX/vaeom_task_manager.git --upload-pack=x" }, "REPO_URL"],
    [{ REPO_URL: "https://jeton@github.com/DRACORIX/vaeom_task_manager.git" }, "REPO_URL"],
    [{ REPO_URL: "https://github.com:8443/DRACORIX/vaeom_task_manager.git" }, "REPO_URL"],
    [{ REPO_URL: "https://github.com/DRACORIX/vaeom_task_manager/autre" }, "REPO_URL"],
    [{ REPO_URL: "https://github.com/../vaeom" }, "REPO_URL"],
    [{ REPO_URL: "https://github.com/DRACORIX/.." }, "REPO_URL"],
    [{ REPO_URL: "https://github.com/./vaeom_task_manager.git" }, "REPO_URL"],
    [{ REPO_URL: "https://github.com/DRACORIX/vaeom_task_manager.git\n" }, "REPO_URL"],
  ])("refuse %o", (over, err) => {
    expect(() => loadConfig({ UPDATER_TOKEN: TOKEN, ...over })).toThrow(err);
  });
  it.each(["https://github.com/DRACORIX/vaeom_task_manager", "https://git.exemple.fr/equipe/vaeom.git", "https://github.com/a_b/c_d.git"])("REPO_URL accepté : %s", (u) => {
    expect(loadConfig({ UPDATER_TOKEN: TOKEN, REPO_URL: u }).repoUrl).toBe(u);
  });
});

describe("git", () => {
  it("extraction refusée par le bac à sable systemd (ENOSYS) : message qui dit quoi faire", async () => {
    const g = gitRepo("/r", URL, async (cmd) => {
      if (cmd === "tar") throw new Error(`tar : code 2 (${"tar: x: Cannot open: Function not implemented | ".repeat(6)}tar: Exiting with failure status)`);
      return "";
    });
    await expect(g.exportTo("a".repeat(40), "/tmp/vaeom-x")).rejects.toThrow(/^Filtre systemd de vaeom-maj\.service : relancer sudo bash install\.sh \(INSTALLATION\.md, Dépannage\)\. Détail : tar : code 2/);
    // Même coupé à 300 caractères (état de l'updater), la consigne reste entière.
    const cut = ((await g.exportTo("a".repeat(40), "/tmp/vaeom-x").catch((e: Error) => e)) as Error).message.slice(0, 300);
    expect(cut).toContain("relancer sudo bash install.sh (INSTALLATION.md, Dépannage)");
    const h = gitRepo("/r", URL, async (cmd) => {
      if (cmd === "tar") throw new Error("tar : code 2 (disque plein)");
      return "";
    });
    await expect(h.exportTo("a".repeat(40), "/tmp/vaeom-x")).rejects.toThrow(new Error("tar : code 2 (disque plein)"));
  });
  it("ne suit que les tags vX.Y.Z", async () => {
    const { fake } = recorder("v1.2.0\nv1.3.0-rc.1\nv01.2.3\nlatest\nv1.4.0\nv1.4\n");
    expect(await gitRepo("/opt/vaeom/repo", URL, fake).versions()).toEqual(["1.2.0", "1.4.0"]);
  });
  it("valide la version avant de la passer à git", async () => {
    const { calls, fake } = recorder(`${"a".repeat(40)}\n`);
    const g = gitRepo("/opt/vaeom/repo", URL, fake);
    await expect(g.commitOf("1.4.0 --upload-pack=x")).rejects.toThrow("version invalide");
    await expect(g.commitOf("HEAD")).rejects.toThrow("version invalide");
    expect(calls).toEqual([]);
    expect(await g.commitOf("1.4.0")).toBe("a".repeat(40));
    expect(calls[0]).toEqual([...G, "-C", "/opt/vaeom/repo", "rev-parse", "--verify", "--quiet", "refs/tags/v1.4.0^{commit}"]);
  });
  it("fetch des tags avec élagage, jamais forcé ; remote déjà sur REPO_URL laissé tel quel", async () => {
    const { calls, fake } = recorder(`${URL}\n`);
    await gitRepo("/r", URL, fake).fetch();
    expect(calls).toEqual([
      [...G, "-C", "/r", "remote", "get-url", "origin"],
      [...G, "-C", "/r", "fetch", "--quiet", "--prune", "--prune-tags", "--tags", "origin"],
    ]);
    expect(calls.flat()).not.toContain("--force");
    expect(calls.flat().some((a) => a.startsWith("+"))).toBe(false);
  });
  it("remote différent remis sur REPO_URL avant le fetch ; remote absent ajouté", async () => {
    const old = recorder("https://github.com/DRACORIX/ancien.git\n");
    await gitRepo("/r", URL, old.fake).fetch();
    expect(old.calls.map((c) => c.slice(G.length + 2))).toEqual([
      ["remote", "get-url", "origin"],
      ["remote", "set-url", "origin", URL],
      ["fetch", "--quiet", "--prune", "--prune-tags", "--tags", "origin"],
    ]);
    const none = recorder(URL, (_c, a) => a.includes("get-url"));
    await gitRepo("/r", URL, none.fake).fetch();
    expect(none.calls.map((c) => c.slice(G.length + 2))).toEqual([
      ["remote", "get-url", "origin"],
      ["remote", "add", "origin", URL],
      ["fetch", "--quiet", "--prune", "--prune-tags", "--tags", "origin"],
    ]);
  });
  it("REPO_URL validé aussi par gitRepo", () => {
    for (const u of ["ssh://git@github.com/a/b.git", "file:///r", "http://github.com/a/b", "--upload-pack=x"]) {
      expect(() => gitRepo("/r", u)).toThrow("REPO_URL invalide");
    }
  });
  it("export : archive puis extraction, révision validée ; environnement fermé pour git seulement", async () => {
    const { calls, envs, fake } = recorder();
    const g = gitRepo("/r", URL, fake);
    await expect(g.exportTo("main", "/b/x")).rejects.toThrow("révision invalide");
    await g.exportTo("b".repeat(40), "/b/x");
    expect(calls).toEqual([
      [...G, "-C", "/r", "archive", "--format=tar", "--output=/b/x.tar", "b".repeat(40)],
      ["tar", "-x", "--no-same-owner", "-f", "/b/x.tar", "-C", "/b/x"],
    ]);
    expect(envs[0]).toEqual(CLOSED_ENV);
    expect(envs[1]).toBeUndefined();
  });
  it("environnement fermé (HTTPS seul, sans configuration système ni globale, sans identifiant) pour toutes les commandes git", async () => {
    const { calls, envs, fake } = recorder(`${URL}\n`);
    const g = gitRepo("/r", URL, fake);
    await g.fetch();
    await g.versions();
    expect(GIT_ENV).toEqual(CLOSED_ENV);
    expect(envs).toEqual([CLOSED_ENV, CLOSED_ENV, CLOSED_ENV]);
    expect(envs.every((e) => e && !("GIT_SSH_COMMAND" in e))).toBe(true);
    expect(GIT_OPTS).toEqual(G.slice(1));
    expect(calls.every((c) => c.slice(0, G.length).join(" ") === G.join(" "))).toBe(true);
  });
  it("npm ne reçoit pas l'environnement git", async () => {
    const { envs, fake } = recorder();
    await npmBuilder(fake).install("/b");
    expect(envs[0]?.GIT_ALLOW_PROTOCOL).toBeUndefined();
  });
});

describe("compilation et systemd", () => {
  it("commandes npm exactes", async () => {
    const { calls, fake } = recorder();
    const b = npmBuilder(fake);
    await b.install("/b");
    await b.build("/b");
    expect(calls).toEqual([["npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund", "--include=dev"], ["npm", "run", "build"]]);
  });
  it("npm ci : une seconde tentative après une coupure réseau, pas de troisième", async () => {
    const pauses: number[] = [];
    const sleep = async (ms: number) => { pauses.push(ms); };
    let n = 0;
    const flaky: Run = async () => { n++; if (n === 1) throw new Error("npm ci : ETIMEDOUT"); return ""; };
    await npmBuilder(flaky, sleep).install("/b");
    expect(n).toBe(2);
    expect(pauses).toEqual([30_000]);
    let m = 0;
    const down: Run = async () => { m++; throw new Error("npm ci : ETIMEDOUT"); };
    await expect(npmBuilder(down, sleep).install("/b")).rejects.toThrow("ETIMEDOUT");
    expect(m).toBe(2);
    let k = 0;
    const slow: Run = async () => { k++; throw new Error("npm ci : délai dépassé"); };
    await expect(npmBuilder(slow, sleep).install("/b")).rejects.toThrow("délai dépassé");
    expect(k).toBe(1);
  });
  it("commandes systemctl exactes (règle polkit) et unités validées", async () => {
    const { calls, fake } = recorder();
    const s = systemctl(fake);
    await s.restart("vaeom.service");
    await s.stop("vaeom.service");
    await s.start("vaeom.service");
    await s.restartLater("vaeom-maj.service");
    await expect(s.restart("../x")).rejects.toThrow("unité systemd invalide");
    await expect(s.start("vaeom.service x")).rejects.toThrow("unité systemd invalide");
    expect(calls).toEqual([
      ["systemctl", "--no-ask-password", "reset-failed", "vaeom.service"],
      ["systemctl", "--no-ask-password", "restart", "vaeom.service"],
      ["systemctl", "--no-ask-password", "stop", "vaeom.service"],
      ["systemctl", "--no-ask-password", "reset-failed", "vaeom.service"],
      ["systemctl", "--no-ask-password", "start", "vaeom.service"],
      ["systemctl", "--no-ask-password", "--no-block", "restart", "vaeom-maj.service"],
    ]);
  });
  it("reset-failed en échec : le démarrage est quand même tenté", async () => {
    const { calls, fake } = recorder("", (_c, a) => a.includes("reset-failed"));
    await systemctl(fake).start("vaeom.service");
    expect(calls.at(-1)).toEqual(["systemctl", "--no-ask-password", "start", "vaeom.service"]);
  });
  it("is-failed : code 0 = en échec, autre code = pas en échec", async () => {
    const ok = recorder();
    expect(await systemctl(ok.fake).isFailed("vaeom.service")).toBe(true);
    expect(ok.calls).toEqual([["systemctl", "is-failed", "--quiet", "vaeom.service"]]);
    expect(await systemctl(recorder("", () => true).fake).isFailed("vaeom.service")).toBe(false);
  });
  it("redémarrage en boucle : NRestarts > 2, ou 2 et en attente de relance (lecture seule)", async () => {
    const show = async (out: string, fail = false) => {
      const r = recorder(out, () => fail);
      const v = await systemctl(r.fake).crashLooping("vaeom.service");
      return { v, calls: r.calls };
    };
    const a = await show("NRestarts=3\nSubState=running\n");
    expect(a.v).toBe(true);
    expect(a.calls).toEqual([["systemctl", "show", "--property=NRestarts,SubState", "vaeom.service"]]);
    expect((await show("SubState=auto-restart\nNRestarts=2\n")).v).toBe(true);
    expect((await show("NRestarts=2\nSubState=start\n")).v).toBe(false);
    expect((await show("NRestarts=1\nSubState=auto-restart\n")).v).toBe(false);
    expect((await show("NRestarts=0\nSubState=running\n")).v).toBe(false);
    expect((await show("NRestarts=x\nSubState=auto-restart\n")).v).toBe(false);
    expect((await show("", true)).v).toBe(false);
    await expect(systemctl(recorder().fake).crashLooping("../x")).rejects.toThrow("unité systemd invalide");
  });
  it("exécution sans shell : code de sortie et fin de stderr dans l'erreur, délai", async () => {
    await expect(run(process.execPath, ["-e", "process.stderr.write('boum'); process.exit(3)"], { label: "essai" })).rejects.toThrow("essai : code 3 (boum)");
    await expect(run(process.execPath, ["-e", "setTimeout(() => {}, 10000)"], { timeoutMs: 200 })).rejects.toThrow("délai dépassé");
    process.env.UPDATER_TOKEN = "secret";
    try {
      expect(await run(process.execPath, ["-e", "process.stdout.write(process.env.UPDATER_TOKEN ?? 'absent')"])).toBe("absent");
    } finally {
      delete process.env.UPDATER_TOKEN;
    }
  });
});

describe("santé", () => {
  it("attend /healthz 200 et la version exacte, jeton transmis", async () => {
    const seen: string[] = [];
    const replies = [new Response("", { status: 503 }), Response.json({ status: "ok", version: "1.3.0" }), Response.json({ status: "ok", version: "1.4.0" })];
    const h = httpHealth("http://127.0.0.1:8080", TOKEN, {
      fetch: (async (url: URL, init: RequestInit) => {
        seen.push(`${url.href} ${(init.headers as Record<string, string>).authorization}`);
        return replies.shift()!;
      }) as typeof fetch,
      sleep: async () => {},
    });
    await h.wait("1.4.0", 60_000);
    expect(seen).toHaveLength(3);
    expect(seen[0]).toBe(`http://127.0.0.1:8080/healthz Bearer ${TOKEN}`);
  });
  it("délai dépassé : dernière cause dans l'erreur", async () => {
    let t = 0;
    const h = httpHealth("http://127.0.0.1:8080", TOKEN, {
      fetch: (async () => Response.json({ status: "ok", version: "1.2.0" })) as unknown as typeof fetch,
      sleep: async (ms) => void (t += ms),
      now: () => t,
    });
    await expect(h.wait("1.4.0", 10_000)).rejects.toThrow("version annoncée 1.2.0 au lieu de 1.4.0");
  });
  it("service en échec (is-failed) : sortie anticipée sans attendre le délai", async () => {
    let fetches = 0;
    let slept = 0;
    const h = httpHealth("http://127.0.0.1:8080", TOKEN, {
      fetch: (async () => {
        fetches++;
        throw new Error("connexion refusée");
      }) as unknown as typeof fetch,
      sleep: async () => void slept++,
      failed: async () => fetches >= 2,
    });
    await expect(h.wait("1.4.0", 3_600_000)).rejects.toThrow("service arrêté en échec");
    expect(fetches).toBe(2);
    expect(slept).toBe(1);
  });
  it("redémarrage en boucle : sortie anticipée sans attendre le délai", async () => {
    let fetches = 0;
    const h = httpHealth("http://127.0.0.1:8080", TOKEN, {
      fetch: (async () => {
        fetches++;
        throw new Error("connexion refusée");
      }) as unknown as typeof fetch,
      sleep: async () => {},
      failed: async () => false,
      crashLoop: async () => fetches >= 3,
    });
    await expect(h.wait("1.4.0", 3_600_000)).rejects.toThrow("redémarrage en boucle");
    expect(fetches).toBe(3);
  });
  it("mode souple (retour arrière) : une version qui n'annonce rien est acceptée, une autre version non", async () => {
    const h = (body: object) => httpHealth("http://127.0.0.1:8080", TOKEN, { fetch: (async () => Response.json(body)) as unknown as typeof fetch, sleep: async () => {}, now: () => 0 });
    await h({ status: "ok" }).wait("1.2.0", 1, true);
    await expect(h({ status: "ok" }).wait("1.2.0", 0)).rejects.toThrow("absente");
    await expect(h({ status: "ok", version: "1.4.0" }).wait("1.2.0", 0, true)).rejects.toThrow("1.4.0 au lieu de 1.2.0");
  });
});

describe("dossiers de version", () => {
  it("nettoyage : garde les plus récentes et les dossiers protégés", () => {
    const dir = mkdtempSync(join(tmpdir(), "rel-"));
    for (const v of ["1.0.0", "1.1.0", "1.2.0", "1.10.0"]) mkdirSync(join(dir, `${v}-abcdef1`));
    mkdirSync(join(dir, ".1.11.0-abcdef1.tmp"));
    mkdirSync(join(dir, "autre"));
    const removed = prune(dir, 1, [join(dir, "1.0.0-abcdef1"), join(dir, "1.1.0-abcdef1")]);
    expect(removed).toEqual(["1.2.0-abcdef1"]);
    expect(readdirSync(dir).sort()).toEqual(["1.0.0-abcdef1", "1.1.0-abcdef1", "1.10.0-abcdef1", "autre"]);
  });

  it("nettoyage par semver (1.10 > 1.9), demande de restauration et fichiers ignorés", () => {
    const dir = mkdtempSync(join(tmpdir(), "rel-"));
    for (const v of ["1.9.0", "1.10.0", "1.2.0", "2.0.0"]) mkdirSync(join(dir, `${v}-abcdef1`));
    writeFileSync(join(dir, "restauration.json"), "{}");
    writeFileSync(join(dir, "0.1.0-abcdef1"), "fichier, pas un dossier");
    expect(prune(dir, 2, []).sort()).toEqual(["1.2.0-abcdef1", "1.9.0-abcdef1"]);
    expect(readdirSync(dir).sort()).toEqual(["0.1.0-abcdef1", "1.10.0-abcdef1", "2.0.0-abcdef1", "restauration.json"]);
  });

  it.skipIf(process.platform === "win32")("nettoyage : lien courante ignoré, liens jamais suivis, liens temporaires retirés", () => {
    const root = mkdtempSync(join(tmpdir(), "rel-"));
    const dir = join(root, "releases");
    for (const v of ["1.0.0", "1.1.0", "1.2.0"]) mkdirSync(join(dir, `${v}-abcdef1`), { recursive: true });
    const outside = join(root, "hors");
    mkdirSync(outside);
    writeFileSync(join(outside, "garde"), "x");
    symlinkSync(outside, join(dir, "0.9.0-abcdef1"));
    symlinkSync("1.0.0-abcdef1", join(dir, "courante"));
    symlinkSync("1.1.0-abcdef1", join(dir, ".courante.tmp-1234"));
    const removed = prune(dir, 1, [join(dir, "courante"), join(dir, "1.1.0-abcdef1")]);
    expect(removed).toEqual([]);
    expect(readdirSync(dir).sort()).toEqual(["0.9.0-abcdef1", "1.0.0-abcdef1", "1.1.0-abcdef1", "1.2.0-abcdef1", "courante"]);
    expect(readFileSync(join(outside, "garde"), "utf8")).toBe("x");
  });

  it("demande de restauration : contenu exact, création exclusive, reste remplacé, suppression", () => {
    const dir = mkdtempSync(join(tmpdir(), "rel-"));
    const file = join(dir, RESTORE_REQUEST);
    writeFileSync(file, JSON.stringify({ version: "0.0.1" }));
    writeRestoreRequest(dir, "1.4.0");
    expect(readFileSync(file, "utf8")).toBe('{"version":"1.4.0"}');
    if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o640);
    expect(() => writeRestoreRequest(dir, "1.4.0;x")).toThrow("version invalide");
    removeRestoreRequest(dir);
    removeRestoreRequest(dir);
    expect(existsSync(file)).toBe(false);
  });

  it.skipIf(process.platform === "win32")("demande de restauration : un lien à ce nom est refusé, sa cible jamais touchée", () => {
    const root = mkdtempSync(join(tmpdir(), "rel-"));
    const dir = join(root, "releases");
    mkdirSync(dir);
    const target = join(root, "cible");
    writeFileSync(target, "INTACT");
    symlinkSync(target, join(dir, RESTORE_REQUEST));
    expect(() => writeRestoreRequest(dir, "1.4.0")).toThrow("lien symbolique");
    expect(readFileSync(target, "utf8")).toBe("INTACT");
    removeRestoreRequest(dir);
    expect(readFileSync(target, "utf8")).toBe("INTACT");
    expect(existsSync(join(dir, RESTORE_REQUEST))).toBe(false);
  });

  it.skipIf(process.platform === "win32")("bascule atomique du lien (relatif, remplacé par rename)", () => {
    const dir = mkdtempSync(join(tmpdir(), "lien-"));
    for (const v of ["a", "b"]) {
      mkdirSync(join(dir, "releases", v), { recursive: true });
      writeFileSync(join(dir, "releases", v, "VERSION"), v);
    }
    const link = join(dir, "releases", "courante");
    fsLinks.point(link, join(dir, "releases", "a"));
    expect(readFileSync(join(link, "VERSION"), "utf8")).toBe("a");
    fsLinks.point(link, join(dir, "releases", "b"));
    expect(fsLinks.read(link)).toBe(join(fsLinks.read(dir)!, "releases", "b"));
    expect(readlinkSync(link)).toBe("b");
    expect(readdirSync(join(dir, "releases")).sort()).toEqual(["a", "b", "courante"]);
  });
});
