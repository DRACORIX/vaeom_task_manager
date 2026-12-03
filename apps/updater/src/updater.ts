import { lstatSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Builder } from "./build.js";
import type { Config } from "./config.js";
import { type Git, SignersError, type TagInfo, VERSION_RE, assertVersion } from "./git.js";
import type { Health } from "./health.js";
import { PENDING_RELEASE_RE, pendingIsFresh, pendingPath, readPending, removePending, writeFileAtomic, writePending } from "./pending.js";
import {
  type Links, assemble, fsLinks, isComplete, parseDeployVersion, prune, readDeployVersion, readVersion, releaseName, removeRestoreRequest, removeTree,
  sameDir, writeRestoreRequest,
} from "./release.js";
import { compare, parse } from "./semver.js";
import type { Systemd } from "./systemd.js";

export type Phase = "idle" | "checking" | "available" | "pulling" | "verifying" | "applying" | "healthcheck" | "done" | "rolled_back" | "error";
type HistoryEntry = { at: string; from: string; to: string; result: "ok" | "rolled_back" | "error" };
type State = {
  current: string;
  latest: string | null;
  available: boolean;
  phase: Phase;
  message: string;
  checkedAt: string | null;
  autoUpdate: boolean;
  history: HistoryEntry[];
  failed: string[];
};
export type Deps = { git: Git; builder: Builder; systemd: Systemd; health: Health; links?: Links; now?: () => number };

/** Phases pendant lesquelles une opération est en cours (aucune autre ne démarre ; install.sh attend leur fin). */
export const BUSY: readonly Phase[] = ["checking", "pulling", "verifying", "applying", "healthcheck"];

/** Nombre maximal de tags examinés (et vérifiés) par vérification : un dépôt piégé ne peut pas faire travailler sans fin. */
const MAX_CANDIDATES = 20;
const SHA_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** Versions au-dessus de `current`, de la plus haute à la plus basse (saut de versions : 1.2 -> 1.4 directement). */
export function candidatesAbove(versions: string[], current: string): string[] {
  const cur = parse(current) ?? [0, 0, 0];
  return [...new Set(versions)]
    .flatMap((v) => {
      const p = parse(v);
      return p && VERSION_RE.test(v) && compare(p, cur) > 0 ? [{ v, p }] : [];
    })
    .sort((a, b) => compare(b.p, a.p))
    .slice(0, MAX_CANDIDATES)
    .map((x) => x.v);
}

export function createUpdater(cfg: Config, deps: Deps) {
  const { git, builder, systemd, health } = deps;
  const links = deps.links ?? fsLinks;
  const now = deps.now ?? Date.now;
  // Objet de chaque tag déjà vérifié (S-42) : un tag recréé ou déplacé (autre objet sous le même nom) est refusé.
  const pins: Record<string, string> = {};
  const state: State = load();
  const pendingFile = pendingPath(cfg.stateFile);
  /** Cible de la mise à jour AUTOMATIQUE : plus haute version vérifiée publiée depuis au moins autoDelayHours (S-21). */
  let autoTarget: string | null = null;
  const dropPending = () => {
    try {
      removePending(pendingFile);
      return "";
    } catch {
      return " (trace en-cours.json à supprimer)";
    }
  };

  // État relu avec validation : un fichier abîmé ne fait perdre que l'historique, jamais démarrer avec des valeurs douteuses.
  function load(): State {
    const base: State = { current: "0.0.0", latest: null, available: false, phase: "idle", message: "", checkedAt: null, autoUpdate: cfg.autoUpdate, history: [], failed: [] };
    try {
      const s = JSON.parse(readFileSync(cfg.stateFile, "utf8")) as Record<string, unknown>;
      const str = (v: unknown) => typeof v === "string" && v.length <= 40;
      const history = (Array.isArray(s.history) ? s.history : []).filter(
        (h): h is HistoryEntry => !!h && typeof h === "object" && str(h.at) && str(h.from) && str(h.to) && ["ok", "rolled_back", "error"].includes(h.result as string),
      );
      const failed = (Array.isArray(s.failed) ? s.failed : []).filter((v): v is string => typeof v === "string" && VERSION_RE.test(v));
      if (s.tags && typeof s.tags === "object" && !Array.isArray(s.tags)) {
        for (const [v, o] of Object.entries(s.tags as Record<string, unknown>)) if (VERSION_RE.test(v) && typeof o === "string" && SHA_RE.test(o)) pins[v] = o;
      }
      return { ...base, history: history.slice(-20), checkedAt: str(s.checkedAt) ? (s.checkedAt as string) : null, failed: failed.slice(-20) };
    } catch {
      return base;
    }
  }
  // Écriture atomique (S-66) : un arrêt brutal ne laisse jamais un état tronqué.
  function save() {
    const tags = Object.fromEntries(
      Object.entries(pins)
        .sort(([a], [b]) => compare(parse(b) ?? [0, 0, 0], parse(a) ?? [0, 0, 0]))
        .slice(0, 200),
    );
    writeFileAtomic(cfg.stateFile, JSON.stringify({ history: state.history.slice(-20), checkedAt: state.checkedAt, failed: state.failed.slice(-20), tags }));
  }
  const set = (phase: Phase, message = "") => Object.assign(state, { phase, message });

  /** Version en service : fichier VERSION du dossier pointé par le lien current. */
  function refreshCurrent() {
    const dir = links.read(cfg.currentLink);
    state.current = (dir && readVersion(dir)) || "0.0.0";
    return dir;
  }

  /** Signature, nom, branche (git.verify), puis objet du tag comparé à celui déjà vu (S-42). */
  async function verifyPinned(version: string): Promise<TagInfo> {
    const info = await git.verify(version);
    const known = pins[version];
    if (known && known !== info.tagObject) {
      throw new Error(`tag v${version} recréé ou déplacé depuis sa première vérification (objet ${info.tagObject.slice(0, 12)} au lieu de ${known.slice(0, 12)}) : refusé`);
    }
    pins[version] = info.tagObject;
    return info;
  }
  const delayMs = () => cfg.autoDelayHours * 3600_000;
  /** Publiée depuis au moins le délai (date signée du tag ; une date dans le futur n'est jamais assez ancienne). */
  const aged = (info: TagInfo) => now() - info.date * 1000 >= delayMs();
  const day = (secs: number) => new Date(secs * 1000).toISOString().slice(0, 16).replace("T", " ");

  async function check(): Promise<State> {
    if (BUSY.includes(state.phase)) return state;
    set("checking");
    try {
      refreshCurrent();
      await git.fetch();
      const refused: string[] = [];
      let latest: TagInfo | null = null;
      let auto: TagInfo | null = null;
      for (const v of candidatesAbove(await git.versions(), state.current)) {
        let info: TagInfo;
        try {
          info = await verifyPinned(v);
        } catch (e) {
          if (e instanceof SignersError) throw e;
          refused.push(`v${v} : ${msg(e).slice(0, 160)}`);
          continue;
        }
        latest ??= info;
        if (aged(info)) {
          auto = info;
          break;
        }
      }
      state.latest = latest?.version ?? null;
      state.available = latest !== null;
      autoTarget = auto?.version ?? null;
      state.checkedAt = new Date(now()).toISOString();
      save();
      const failedBefore = state.latest !== null && state.failed.includes(state.latest);
      let text = !latest ? "À jour" : failedBefore ? `Version ${latest.version} disponible (échec précédent : relance manuelle uniquement)` : `Version ${latest.version} disponible (publiée le ${day(latest.date)} UTC)`;
      if (latest && cfg.autoUpdate && autoTarget !== latest.version) {
        text += autoTarget
          ? ` ; mise à jour automatique vers ${autoTarget} (publiée depuis plus de ${cfg.autoDelayHours} h)`
          : ` ; mise à jour automatique possible à partir du ${day(latest.date + cfg.autoDelayHours * 3600)} UTC (${cfg.autoDelayHours} h après publication), le bouton reste immédiat`;
      }
      if (refused.length) text += ` ; tag(s) refusé(s) : ${refused.join(" ; ")}`;
      set(latest ? "available" : "idle", text);
    } catch (e) {
      set("error", `Vérification impossible : ${msg(e)}`);
    }
    return state;
  }

  // Compile le tag (unités isolées, build.ts) puis assemble RELEASES_DIR/X-sha7 ; une version déjà complète est réutilisée.
  async function prepare(target: string, sha: string, releaseDir: string) {
    if (isComplete(releaseDir, target, sha)) return set("pulling", `Version ${target} déjà compilée`);
    set("pulling", `Compilation de ${target}`);
    const cur = links.read(cfg.currentLink);
    if (cur && sameDir(cur, releaseDir)) throw new Error("dossier de la version en service incomplet");
    removeTree(releaseDir);
    // Lus dans le commit vérifié (git), jamais dans l'arbre écrit par le compte de compilation.
    const announced = (JSON.parse(await git.fileAt(sha, "package.json")) as { version?: unknown }).version;
    if (announced !== target) throw new Error(`le tag v${target} annonce la version ${typeof announced === "string" ? announced.slice(0, 40) : "?"}`);
    const deployVersion = parseDeployVersion(await git.fileAt(sha, "deploy/DEPLOY_VERSION").catch(() => null));
    const sourceDir = join(cfg.compileDir, "source");
    const tar = join(sourceDir, "source.tar");
    mkdirSync(sourceDir, { recursive: true });
    try {
      await git.archiveTo(sha, tar);
      await builder.install();
      await builder.build();
      mkdirSync(cfg.releasesDir, { recursive: true });
      assemble(join(cfg.compileDir, "travail", "arbre"), releaseDir, target, sha, deployVersion);
    } finally {
      rmSync(tar, { force: true });
    }
  }

  // Retour arrière : l'updater ne touche jamais aux données de l'application. Il demande à l'application de
  // restaurer elle-même sa base (releases/restauration.json, lu au démarrage par apps/server/src/restore.ts),
  // remet le lien sur la version précédente, la relance, puis retire la demande une fois la santé confirmée.
  // Pas d'arrêt préalable (polkit ne l'autorise plus, S-04) : la demande est posée AVANT la bascule ; si la version en
  // échec redémarre entre-temps, elle l'ignore (elle ne restaure que pour une AUTRE version que la sienne).
  async function rollback(target: string, previous: string) {
    writeRestoreRequest(cfg.releasesDir, target);
    links.point(cfg.currentLink, previous);
    await systemd.restart(cfg.appUnit);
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
      state.history.push({ at: new Date(now()).toISOString(), from, to: target, result: "rolled_back" });
      save();
      const warn2 = dropPending();
      set("rolled_back", `${context}Échec (${cause}) : retour à ${from} (base restaurée par l'application si ${target} l'avait migrée)${warn}${warn2}`);
    } catch (e2) {
      // Trace conservée : le prochain démarrage de l'updater reprendra le retour arrière (s'il a lieu dans les 15 min).
      state.history.push({ at: new Date(now()).toISOString(), from, to: target, result: "error" });
      save();
      set("error", `${context}Échec (${cause}) puis retour arrière impossible (${msg(e2)}) : intervention manuelle requise`);
    }
    return state;
  }

  /**
   * `auto` : mise à jour automatique (AUTO_UPDATE) : cible publiée depuis au moins le délai (S-21), suspendue si elle
   * demande des fichiers d'installation plus récents. Le bouton (manuel) applique la plus haute version vérifiée.
   */
  async function apply(opts: { auto?: boolean } = {}): Promise<State> {
    if (BUSY.includes(state.phase)) return state;
    if (!state.latest) await check();
    const target = opts.auto ? autoTarget : state.latest;
    if (!target) return state;
    let previous: string | null = null;
    let switched = false;
    let from = state.current;
    try {
      set("pulling", `Contrôle de la signature de ${target}`);
      assertVersion(target);
      // Vérification refaite juste avant la compilation (jamais sur la foi d'une vérification précédente).
      const info = await verifyPinned(target);
      save();
      if (opts.auto && !aged(info)) {
        set("available", `Version ${target} disponible : mise à jour automatique possible à partir du ${day(info.date + cfg.autoDelayHours * 3600)} UTC (${cfg.autoDelayHours} h après publication) ; le bouton reste immédiat`);
        return state;
      }
      const sha = info.commit;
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
      writePending(pendingFile, { from, target, previous: basename(previous), at: new Date(now()).toISOString() });
      links.point(cfg.currentLink, releaseDir);
      switched = true;
      await systemd.restart(cfg.appUnit);

      set("healthcheck", "Contrôle de santé");
      await health.wait(target, cfg.healthTimeoutSec * 1000);
      // Point de validation : la nouvelle version répond, plus aucun retour arrière après ce point.
      switched = false;
      state.history.push({ at: new Date(now()).toISOString(), from, to: target, result: "ok" });
      Object.assign(state, { current: target, latest: null, available: false, failed: state.failed.filter((f) => f !== target) });
      autoTarget = null;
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
   * - lien sur la cible : démarrage (sans effet si déjà active), contrôle de santé ; en cas d'échec, retour arrière
   *   normal SEULEMENT si la trace a moins de 15 min (S-44) : au-delà, la base a pu recevoir des saisies, une
   *   restauration automatique les effacerait ; intervention manuelle ;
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
    const { from, target, previous, at } = r.pending;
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
    const fresh = pendingIsFresh(at, now());
    const context = `Reprise de la mise à jour ${from} -> ${target} interrompue : `;
    set("healthcheck", `${context}contrôle de santé`);
    try {
      await systemd.start(cfg.appUnit);
      await health.wait(target, cfg.healthTimeoutSec * 1000);
    } catch (e) {
      const cause = msg(e);
      if (!state.failed.includes(target)) state.failed.push(target);
      save();
      if (!fresh) {
        state.history.push({ at: new Date(now()).toISOString(), from, to: target, result: "error" });
        save();
        set("error", `${context}échec (${cause}) ; mise à jour commencée il y a plus de 15 min (${at}) : aucun retour arrière automatique, la base a pu recevoir des saisies depuis et sa restauration les effacerait ; intervention manuelle requise (docs/MISE-A-JOUR.md, « Restauration manuelle »)${dropPending()}`);
        return state;
      }
      if (!lstatSync(previousDir, { throwIfNoEntry: false })?.isDirectory() || !readVersion(previousDir)) {
        state.history.push({ at: new Date(now()).toISOString(), from, to: target, result: "error" });
        save();
        set("error", `${context}échec (${cause}) et version précédente ${previous} introuvable : intervention manuelle requise`);
        return state;
      }
      set("applying", `${context}retour arrière vers ${from}`);
      return rollbackAndRecord(from, target, previousDir, cause, context);
    }
    state.history.push({ at: new Date(now()).toISOString(), from, to: target, result: "ok" });
    Object.assign(state, { current: target, latest: null, available: false, failed: state.failed.filter((f) => f !== target) });
    save();
    set("done", `${context}version ${target} en service et en bonne santé${dropPending()}`);
    return state;
  }

  const shouldAutoApply = () => autoTarget !== null && !state.failed.includes(autoTarget);

  return { state, check, apply, resume, refreshCurrent, shouldAutoApply };
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);
