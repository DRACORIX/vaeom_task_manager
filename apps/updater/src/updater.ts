import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Builder } from "./build.js";
import type { Config } from "./config.js";
import { type Git, assertVersion } from "./git.js";
import type { Health } from "./health.js";
import { PENDING_RELEASE_RE, pendingPath, readPending, removePending, writePending } from "./pending.js";
import {
  type Links, assemble, fsLinks, isComplete, prune, readDeployVersion, readVersion, releaseName, removeRestoreRequest, removeTree, sameDir, writeRestoreRequest,
} from "./release.js";
import { latestAbove } from "./semver.js";
import type { Systemd } from "./systemd.js";

export type Phase = "idle" | "checking" | "available" | "pulling" | "verifying" | "applying" | "healthcheck" | "done" | "rolled_back" | "error";
type State = {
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
export type Deps = { git: Git; builder: Builder; systemd: Systemd; health: Health; links?: Links };

/** Phases pendant lesquelles une opération est en cours (aucune autre ne démarre ; install.sh attend leur fin). */
export const BUSY: readonly Phase[] = ["checking", "pulling", "verifying", "applying", "healthcheck"];

export function createUpdater(cfg: Config, deps: Deps) {
  const { git, builder, systemd, health } = deps;
  const links = deps.links ?? fsLinks;
  const state: State = load();
  const pendingFile = pendingPath(cfg.stateFile);
  const dropPending = () => {
    try {
      removePending(pendingFile);
      return "";
    } catch {
      return " (trace en-cours.json à supprimer)";
    }
  };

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

  /** Version en service : fichier VERSION du dossier pointé par le lien current. */
  function refreshCurrent() {
    const dir = links.read(cfg.currentLink);
    state.current = (dir && readVersion(dir)) || "0.0.0";
    return dir;
  }

  async function check(): Promise<State> {
    if (BUSY.includes(state.phase)) return state;
    set("checking");
    try {
      refreshCurrent();
      await git.fetch();
      state.latest = latestAbove(await git.versions(), state.current);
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

  // Compile le tag dans BUILD_DIR puis assemble RELEASES_DIR/X-sha7 ; une version déjà complète est réutilisée.
  async function prepare(target: string, sha: string, releaseDir: string) {
    if (isComplete(releaseDir, target, sha)) return set("pulling", `Version ${target} déjà compilée`);
    set("pulling", `Compilation de ${target}`);
    const cur = links.read(cfg.currentLink);
    if (cur && sameDir(cur, releaseDir)) throw new Error("dossier de la version en service incomplet");
    removeTree(releaseDir);
    cleanBuildDir();
    const work = join(cfg.buildDir, releaseName(target, sha));
    mkdirSync(work, { recursive: true });
    try {
      await git.exportTo(sha, work);
      const announced = (JSON.parse(readFileSync(join(work, "package.json"), "utf8")) as { version?: unknown }).version;
      if (announced !== target) throw new Error(`le tag v${target} annonce la version ${typeof announced === "string" ? announced.slice(0, 40) : "?"}`);
      await builder.install(work);
      await builder.build(work);
      mkdirSync(cfg.releasesDir, { recursive: true });
      assemble(work, releaseDir, target, sha);
    } finally {
      removeTree(work);
    }
  }

  // Restes d'une compilation interrompue : BUILD_DIR est vidé (lstat, aucun lien suivi) avant chaque compilation.
  function cleanBuildDir() {
    const st = lstatSync(cfg.buildDir, { throwIfNoEntry: false });
    if (st && !st.isDirectory()) throw new Error(`${cfg.buildDir} n'est pas un dossier (lien ou fichier) : refusé`);
    if (!st) return void mkdirSync(cfg.buildDir, { recursive: true, mode: 0o700 });
    for (const e of readdirSync(cfg.buildDir)) removeTree(join(cfg.buildDir, e));
  }

  // Retour arrière : l'updater ne touche jamais aux données de l'application. Il demande à l'application de
  // restaurer elle-même sa base (releases/restauration.json, lu au démarrage par apps/server/src/restore.ts),
  // remet le lien sur la version précédente, la relance, puis retire la demande une fois la santé confirmée.
  async function rollback(target: string, previous: string) {
    await systemd.stop(cfg.appUnit);
    writeRestoreRequest(cfg.releasesDir, target);
    links.point(cfg.currentLink, previous);
    await systemd.start(cfg.appUnit);
    await health.wait(readVersion(previous), cfg.healthTimeoutSec * 1000, true);
    try {
      removeRestoreRequest(cfg.releasesDir);
      return "";
    } catch {
      return " (demande de restauration à supprimer)";
    }
  }

  /** Retour arrière complet puis historique et phase finale ; la trace en-cours.json n'est retirée que s'il aboutit. */
  async function rollbackAndRecord(from: string, target: string, previous: string, cause: string, context: string): Promise<State> {
    try {
      const warn = await rollback(target, previous);
      state.history.push({ at: new Date().toISOString(), from, to: target, result: "rolled_back" });
      save();
      const warn2 = dropPending();
      set("rolled_back", `${context}Échec (${cause}) : retour à ${from} (base restaurée par l'application si ${target} l'avait migrée)${warn}${warn2}`);
    } catch (e2) {
      // Trace conservée : le prochain démarrage de l'updater reprendra le retour arrière.
      state.history.push({ at: new Date().toISOString(), from, to: target, result: "error" });
      save();
      set("error", `${context}Échec (${cause}) puis retour arrière impossible (${msg(e2)}) : intervention manuelle requise`);
    }
    return state;
  }

  /** `auto` : mise à jour automatique (AUTO_UPDATE), suspendue si la cible demande des fichiers d'installation plus récents. */
  async function apply(opts: { auto?: boolean } = {}): Promise<State> {
    if (BUSY.includes(state.phase)) return state;
    if (!state.latest) await check();
    const target = state.latest;
    if (!target) return state;
    let previous: string | null = null;
    let switched = false;
    let from = state.current;
    try {
      set("pulling", `Compilation de ${target}`);
      assertVersion(target);
      const sha = await git.commitOf(target);
      const releaseDir = join(cfg.releasesDir, releaseName(target, sha));
      await prepare(target, sha, releaseDir);

      set("verifying", "Contrôle de la version");
      if (!isComplete(releaseDir, target, sha)) throw new Error(`dossier de la version ${target} incomplet ou incohérent`);
      // Le bouton ne redéploie pas deploy/ (unités systemd, polkit, Caddyfile) : une cible qui attend des fichiers
      // d'installation plus récents que ceux posés par install.sh (absents = 0) n'est jamais appliquée seule.
      if (opts.auto) {
        const wanted = readDeployVersion(join(releaseDir, "DEPLOY_VERSION"));
        const installed = readDeployVersion(cfg.installedDeployVersionFile) ?? 0;
        if (wanted !== null && wanted > installed) {
          set("available", `Version ${target} disponible : mise à jour automatique suspendue, elle demande aussi de relancer install.sh (fichiers d'installation ${wanted}, installés ${installed || "inconnus"}). Lancer la mise à jour depuis l'administration, retélécharger install.sh, puis relancer « sudo bash install.sh ».`);
          return state;
        }
      }

      previous = refreshCurrent();
      from = state.current;
      if (!previous) throw new Error(`lien ${cfg.currentLink} introuvable : installation initiale requise`);
      if (sameDir(previous, releaseDir)) throw new Error(`version ${target} déjà en service`);
      if (!PENDING_RELEASE_RE.test(basename(previous)) || !sameDir(dirname(previous), cfg.releasesDir)) {
        throw new Error(`version en service hors de ${cfg.releasesDir} : bascule refusée`);
      }
      set("applying", `Remplacement ${from} -> ${target}`);
      // Une demande restée d'un retour arrière précédent ne doit jamais s'appliquer à la nouvelle version.
      removeRestoreRequest(cfg.releasesDir);
      // Trace persistante AVANT la bascule : un arrêt brutal de l'updater sera repris au démarrage suivant (resume).
      writePending(pendingFile, { from, target, previous: basename(previous), at: new Date().toISOString() });
      links.point(cfg.currentLink, releaseDir);
      switched = true;
      await systemd.restart(cfg.appUnit);

      set("healthcheck", "Contrôle de santé");
      await health.wait(target, cfg.healthTimeoutSec * 1000);
      // Point de validation : la nouvelle version répond, plus aucun retour arrière après ce point.
      switched = false;
      state.history.push({ at: new Date().toISOString(), from, to: target, result: "ok" });
      Object.assign(state, { current: target, latest: null, available: false, failed: state.failed.filter((f) => f !== target) });
      save();
      let warn = dropPending();
      try {
        removeRestoreRequest(cfg.releasesDir);
      } catch {
        warn = " (demande de restauration restée à supprimer)";
      }
      try {
        prune(cfg.releasesDir, cfg.keepReleases, [releaseDir, previous]);
      } catch {
        warn += " (nettoyage des anciennes versions incomplet)";
      }
      set("done", `Mise à jour ${from} -> ${target} réussie${warn}`);
      // L'updater fait partie de la version : il se relance sur le nouveau code (sans attendre, systemd s'en charge).
      await systemd.restartLater(cfg.selfUnit).catch(() => set("done", `${state.message} (redémarrage de l'updater à faire)`));
    } catch (e) {
      const cause = msg(e);
      if (!state.failed.includes(target)) state.failed.push(target);
      save();
      if (switched && previous) return rollbackAndRecord(from, target, previous, cause, "");
      set("error", `Échec avant remplacement : ${cause}${dropPending()}`);
    }
    return state;
  }

  /**
   * Reprise au démarrage d'une mise à jour interrompue (trace en-cours.json présente) :
   * - lien déjà sur la version précédente : retour arrière déjà fait, simple nettoyage ;
   * - lien sur la cible : démarrage (sans effet si déjà active), contrôle de santé, retour arrière normal en cas d'échec ;
   * - autre cas : rien n'est touché, intervention manuelle.
   */
  async function resume(): Promise<State> {
    if (BUSY.includes(state.phase)) return state;
    const r = readPending(pendingFile);
    if (r.status === "absent") return state;
    if (r.status === "invalid") {
      set("error", `Trace de mise à jour interrompue invalide (${r.reason}) : ignorée, vérifier la version en service${dropPending()}`);
      return state;
    }
    const { from, target, previous } = r.pending;
    const previousDir = join(cfg.releasesDir, previous);
    const cur = refreshCurrent();
    if (cur && sameDir(cur, previousDir)) {
      set("idle", `Mise à jour ${from} -> ${target} interrompue : version ${from} en service${dropPending()}`);
      return state;
    }
    if (!cur || readVersion(cur) !== target) {
      set("error", `Mise à jour ${from} -> ${target} interrompue : version en service inattendue (${state.current}), intervention manuelle requise${dropPending()}`);
      return state;
    }
    const context = `Reprise de la mise à jour ${from} -> ${target} interrompue : `;
    set("healthcheck", `${context}contrôle de santé`);
    try {
      await systemd.start(cfg.appUnit);
      await health.wait(target, cfg.healthTimeoutSec * 1000);
    } catch (e) {
      const cause = msg(e);
      if (!state.failed.includes(target)) state.failed.push(target);
      save();
      if (!lstatSync(previousDir, { throwIfNoEntry: false })?.isDirectory() || !readVersion(previousDir)) {
        state.history.push({ at: new Date().toISOString(), from, to: target, result: "error" });
        save();
        set("error", `${context}échec (${cause}) et version précédente ${previous} introuvable : intervention manuelle requise`);
        return state;
      }
      set("applying", `${context}retour arrière vers ${from}`);
      return rollbackAndRecord(from, target, previousDir, cause, context);
    }
    state.history.push({ at: new Date().toISOString(), from, to: target, result: "ok" });
    Object.assign(state, { current: target, latest: null, available: false, failed: state.failed.filter((f) => f !== target) });
    save();
    set("done", `${context}version ${target} en service et en bonne santé${dropPending()}`);
    return state;
  }

  const shouldAutoApply = () => state.available && !!state.latest && !state.failed.includes(state.latest);

  return { state, check, apply, resume, refreshCurrent, shouldAutoApply };
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);
