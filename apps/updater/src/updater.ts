import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Config } from "./config.js";
import type { Docker } from "./docker.js";
import type { Registry } from "./registry.js";
import { latestAbove } from "./semver.js";

export type Phase = "idle" | "checking" | "available" | "pulling" | "verifying" | "applying" | "healthcheck" | "done" | "rolled_back" | "error";
export type State = {
  current: string;
  latest: string | null;
  available: boolean;
  phase: Phase;
  message: string;
  checkedAt: string | null;
  autoUpdate: boolean;
  history: { at: string; from: string; to: string; result: "ok" | "rolled_back" | "error" }[];
  failed: string[];
};
type Deps = { docker: Docker; registry: Registry; verify: (ref: string, version: string) => Promise<void>; sleep?: (ms: number) => Promise<void> };

const VERSION_LABEL = "org.opencontainers.image.version";
const BUSY: Phase[] = ["checking", "pulling", "verifying", "applying", "healthcheck"];

export function createUpdater(cfg: Config, deps: Deps) {
  const { docker, registry, verify } = deps;
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const state: State = load();

  function load(): State {
    const base: State = { current: "0.0.0", latest: null, available: false, phase: "idle", message: "", checkedAt: null, autoUpdate: cfg.autoUpdate, history: [], failed: [] };
    try {
      const s = JSON.parse(readFileSync(cfg.stateFile, "utf8")) as Partial<State>;
      return { ...base, history: s.history ?? [], checkedAt: s.checkedAt ?? null, failed: s.failed ?? [] };
    } catch {
      return base;
    }
  }
  function save() {
    mkdirSync(dirname(cfg.stateFile), { recursive: true });
    writeFileSync(cfg.stateFile, JSON.stringify({ history: state.history.slice(-20), checkedAt: state.checkedAt, failed: state.failed.slice(-20) }), { mode: 0o600 });
  }
  const set = (phase: Phase, message = "") => Object.assign(state, { phase, message });

  async function appContainer() {
    const list = await docker.findByLabel(cfg.appLabel);
    if (list.length !== 1) throw new Error(`conteneur applicatif introuvable ou ambigu (${list.length})`);
    return docker.inspect(list[0]!.Id);
  }

  async function refreshCurrent() {
    const c = await appContainer();
    state.current = c.Config.Labels[VERSION_LABEL] ?? "0.0.0";
    return c;
  }

  async function check(): Promise<State> {
    if (BUSY.includes(state.phase)) return state;
    set("checking");
    try {
      await refreshCurrent();
      state.latest = latestAbove(await registry.tags(), state.current);
      state.available = state.latest !== null;
      state.checkedAt = new Date().toISOString();
      save();
      const failedBefore = state.latest !== null && state.failed.includes(state.latest);
      set(
        state.available ? "available" : "idle",
        !state.available ? "À jour" : failedBefore ? `Version ${state.latest} disponible (échec précédent : relance manuelle uniquement)` : `Version ${state.latest} disponible`,
      );
    } catch (e) {
      set("error", `Vérification impossible : ${msg(e)}`);
    }
    return state;
  }

  // Seules les surcharges du conteneur (compose) sont reportées ; le reste vient de la nouvelle image.
  function cloneBody(old: Awaited<ReturnType<typeof appContainer>>, oldImage: { Env?: string[]; User?: string; Healthcheck?: unknown }, image: string) {
    const c = old.Config as Record<string, unknown> & { Env?: string[]; Labels: Record<string, string> };
    const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    const labels = Object.fromEntries(Object.entries(c.Labels).filter(([k]) => !k.startsWith("org.opencontainers.image.")));
    const imageEnv = new Set(oldImage.Env ?? []);
    const networks = Object.fromEntries(
      Object.entries(old.NetworkSettings.Networks).map(([name, n]) => [
        name,
        { Aliases: ((n.Aliases as string[] | null) ?? []).filter((a) => !old.Id.startsWith(a)), IPAMConfig: n.IPAMConfig ?? null },
      ]),
    );
    return {
      Image: image,
      User: same(c.User, oldImage.User) ? undefined : c.User,
      Env: (c.Env ?? []).filter((e) => !imageEnv.has(e)),
      Labels: labels,
      ExposedPorts: c.ExposedPorts,
      Healthcheck: same(c.Healthcheck, oldImage.Healthcheck) ? undefined : c.Healthcheck,
      StopSignal: c.StopSignal,
      HostConfig: old.HostConfig,
      NetworkingConfig: { EndpointsConfig: networks },
    };
  }

  async function waitHealthy(id: string) {
    const deadline = Date.now() + cfg.healthTimeoutSec * 1000;
    while (Date.now() < deadline) {
      const s = (await docker.inspect(id)).State;
      if (!s.Running) throw new Error("le nouveau conteneur s'est arrêté");
      if (s.Health?.Status === "healthy") return;
      if (s.Health?.Status === "unhealthy") throw new Error("contrôle de santé en échec");
      await sleep(2000);
    }
    throw new Error("contrôle de santé : délai dépassé");
  }

  function restoreDb(target: string): boolean {
    try {
      const metaFile = join(cfg.dataDir, "backups", "last-migration.json");
      if (!existsSync(metaFile)) return false;
      const meta = JSON.parse(readFileSync(metaFile, "utf8")) as { appVersion?: unknown; backup?: unknown };
      const file = typeof meta.backup === "string" ? (meta.backup.split(/[\\/]/).pop() ?? "") : "";
      if (meta.appVersion !== target || !/^pre-\d+-[\w.-]+\.db$/.test(file)) return false;
      const backup = join(cfg.dataDir, "backups", file);
      if (!existsSync(backup)) return false;
      const db = join(cfg.dataDir, "vaeom.db");
      for (const f of [`${db}-wal`, `${db}-shm`]) rmSync(f, { force: true });
      copyFileSync(backup, db);
      rmSync(metaFile);
      return true;
    } catch {
      return false;
    }
  }

  async function apply(): Promise<State> {
    if (BUSY.includes(state.phase)) return state;
    if (!state.latest) await check();
    const target = state.latest;
    if (!target) return state;
    const from = state.current;
    const ref = `${cfg.image}:${target}`;
    let old: Awaited<ReturnType<typeof appContainer>> | null = null;
    let newId: string | null = null;
    let name = "";
    try {
      set("pulling", `Téléchargement de ${target}`);
      await docker.pull(cfg.image, target, registry.authHeader());
      const img = await docker.imageInspect(ref);
      const announced = img.Config.Labels?.[VERSION_LABEL];
      if (announced !== target) throw new Error(`l'image ${target} annonce la version ${announced ?? "?"}`);
      const digest = img.RepoDigests.find((d) => d.startsWith(`${cfg.image}@`));
      if (!digest) throw new Error("empreinte de l'image introuvable");
      if (cfg.verifySignature) {
        set("verifying", "Vérification de la signature");
        await verify(digest, target);
      }
      set("applying", `Remplacement ${from} -> ${target}`);
      old = await appContainer();
      const oldImg = await docker.imageInspect(old.Config.Image);
      const body = cloneBody(old, oldImg.Config, digest);
      name = old.Name.replace(/^\//, "");
      await docker.stop(old.Id);
      await docker.rename(old.Id, `${name}-old`);
      newId = await docker.create(name, body);
      await docker.start(newId);
      set("healthcheck", "Contrôle de santé");
      await waitHealthy(newId);
      // Point de validation : le nouveau conteneur est sain, plus aucun retour arrière après ce point.
      const oldId = old.Id;
      old = null;
      state.history.push({ at: new Date().toISOString(), from, to: target, result: "ok" });
      Object.assign(state, { current: target, latest: null, available: false, failed: state.failed.filter((f) => f !== target) });
      save();
      const cleanup = await Promise.allSettled([docker.tag(ref, cfg.image, "latest"), docker.remove(oldId)]);
      const warn = cleanup.some((r) => r.status === "rejected") ? " (nettoyage incomplet : ancien conteneur ou tag latest à vérifier)" : "";
      set("done", `Mise à jour ${from} -> ${target} réussie${warn}`);
    } catch (e) {
      const cause = msg(e);
      if (!state.failed.includes(target)) state.failed.push(target);
      save();
      if (old) {
        try {
          if (newId) await docker.remove(newId);
          const restored = restoreDb(target);
          await docker.rename(old.Id, name);
          await docker.start(old.Id);
          state.history.push({ at: new Date().toISOString(), from, to: target, result: "rolled_back" });
          save();
          set("rolled_back", `Échec (${cause}) : retour à ${from}${restored ? ", base restaurée" : ""}`);
          return state;
        } catch (e2) {
          state.history.push({ at: new Date().toISOString(), from, to: target, result: "error" });
          save();
          set("error", `Échec (${cause}) puis retour arrière impossible (${msg(e2)}) : intervention manuelle requise`);
          return state;
        }
      }
      set("error", `Échec avant remplacement : ${cause}`);
    }
    return state;
  }

  const shouldAutoApply = () => state.available && !!state.latest && !state.failed.includes(state.latest);

  return { state, check, apply, refreshCurrent, shouldAutoApply };
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);
