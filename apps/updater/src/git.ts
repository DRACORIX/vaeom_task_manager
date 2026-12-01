import { rmSync } from "node:fs";
import { type Run, run as defaultRun } from "./exec.js";

// Seuls les tags vX.Y.Z sont suivis ; toute version est validée avant de devenir un argument de git.
export const VERSION_RE = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const TAG_RE = /^v((?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5}))$/;
const SHA_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
/** Dépôt suivi : HTTPS uniquement, hôte/propriétaire/dépôt, rien d'autre (ni identifiant, ni port, ni option). */
const REPO_URL_RE = /^https:\/\/[A-Za-z0-9.-]+\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+(\.git)?$/;

export function assertVersion(v: string) {
  if (!VERSION_RE.test(v)) throw new Error(`version invalide : ${v.slice(0, 40)}`);
}

export function assertRepoUrl(url: string) {
  // Segments « . » ou « .. » refusés en plus de l'expression (chemin sans ambiguïté).
  if (!REPO_URL_RE.test(url) || url.slice(8).split("/").some((s) => s === "." || s === "..")) {
    throw new Error(`REPO_URL invalide : https://hôte/propriétaire/dépôt attendu (${url.slice(0, 80)})`);
  }
}

/**
 * Environnement fermé de toutes les commandes git (identique dans deploy/install.sh) : HTTPS seul, aucune question,
 * configurations système et globale ignorées (proxy, url.insteadOf, assistants d'identifiants), aucun identifiant.
 */
export const GIT_ENV: Readonly<Record<string, string>> = Object.freeze({
  GIT_TERMINAL_PROMPT: "0",
  GIT_ALLOW_PROTOCOL: "https",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GCM_INTERACTIVE: "never",
});

/**
 * Options sensibles forcées en ligne de commande sur chaque commande git (identiques dans deploy/install.sh) :
 * aucun assistant d'identifiants, certificat TLS toujours vérifié, ni fsmonitor ni hooks (aucun programme lancé par git).
 */
export const GIT_OPTS: readonly string[] = Object.freeze([
  "-c", "credential.helper=",
  "-c", "http.sslVerify=true",
  "-c", "core.fsmonitor=",
  "-c", "core.hooksPath=/dev/null",
]);

export type Git = {
  fetch(): Promise<void>;
  /** Versions publiées (tags vX.Y.Z), sans le « v ». */
  versions(): Promise<string[]>;
  commitOf(version: string): Promise<string>;
  /** Exporte l'arbre du commit (sans .git) dans un dossier existant et vide. */
  exportTo(sha: string, dir: string): Promise<void>;
};

export function gitRepo(repoDir: string, repoUrl: string, run: Run = defaultRun): Git {
  assertRepoUrl(repoUrl);
  // L'environnement fermé n'est transmis qu'aux commandes git (jamais à tar ni à npm) ; options sensibles forcées.
  const env = { ...GIT_ENV };
  const git = (label: string, args: string[], timeoutMs = 180_000) =>
    run("git", [...GIT_OPTS, "-C", repoDir, ...args], { label: `git ${label}`, timeoutMs, env });
  return {
    async fetch() {
      // Remote toujours ramené sur REPO_URL (dépôt changé par VAEOM_REPO, ou remote absent).
      const url = await git("remote", ["remote", "get-url", "origin"]).then(
        (out) => out.trim(),
        () => null,
      );
      if (url === null) await git("remote", ["remote", "add", "origin", repoUrl]);
      else if (url !== repoUrl) await git("remote", ["remote", "set-url", "origin", repoUrl]);
      // Tags jamais récupérés de force : un tag déplacé dans le dépôt fait échouer la récupération.
      await git("fetch", ["fetch", "--quiet", "--prune", "--prune-tags", "--tags", "origin"]);
    },
    async versions() {
      const out = await git("tag", ["tag", "-l", "v*"]);
      return out.split("\n").flatMap((t) => TAG_RE.exec(t.trim())?.[1] ?? []);
    },
    async commitOf(version) {
      assertVersion(version);
      const sha = (await git("rev-parse", ["rev-parse", "--verify", "--quiet", `refs/tags/v${version}^{commit}`])).trim();
      if (!SHA_RE.test(sha)) throw new Error(`tag v${version} introuvable`);
      return sha;
    },
    async exportTo(sha, dir) {
      if (!SHA_RE.test(sha)) throw new Error("révision invalide");
      const tar = `${dir}.tar`;
      try {
        await git("archive", ["archive", "--format=tar", `--output=${tar}`, sha]);
        await run("tar", ["-x", "--no-same-owner", "-f", tar, "-C", dir], { label: "tar", timeoutMs: 180_000 }).catch((e: unknown) => {
          // Appel système refusé par le bac à sable systemd (incident v0.19.2 : RestrictSUIDSGID bloque openat2) : dire quoi faire.
          const m = e instanceof Error ? e.message : String(e);
          // Consigne en tête : le message affiché est coupé à 300 caractères.
          throw new Error(/Function not implemented|ENOSYS/.test(m) ? `Filtre systemd de vaeom-maj.service : relancer sudo bash install.sh (INSTALLATION.md, Dépannage). Détail : ${m}` : m);
        });
      } finally {
        rmSync(tar, { force: true });
      }
    },
  };
}
