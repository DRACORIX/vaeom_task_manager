import { rmSync } from "node:fs";
import { type Run, run as defaultRun } from "./exec.js";

// Seuls les tags vX.Y.Z sont suivis ; toute version est validée avant de devenir un argument de git.
export const VERSION_RE = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const TAG_RE = /^v((?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5}))$/;
const SHA_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
/** Chemins insérés dans GIT_SSH_COMMAND (lu par un shell côté git) : aucun caractère spécial possible. */
export const SSH_PATH_RE = /^\/[A-Za-z0-9._/-]+$/;

export function assertVersion(v: string) {
  if (!VERSION_RE.test(v)) throw new Error(`version invalide : ${v.slice(0, 40)}`);
}

export type SshAccess = { deployKey: string; knownHosts: string };

/**
 * Commande ssh commune à l'updater et à deploy/install.sh : clé de déploiement seule, hôte épinglé, aucune
 * configuration utilisateur (~/.ssh ignoré), aucune question.
 */
export function sshCommand({ deployKey, knownHosts }: SshAccess): string {
  for (const p of [deployKey, knownHosts]) {
    if (!SSH_PATH_RE.test(p) || p.split("/").includes("..")) throw new Error(`chemin ssh invalide : ${p.slice(0, 60)}`);
  }
  return [
    "ssh -F /dev/null -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o UpdateHostKeys=no",
    `-o UserKnownHostsFile=${knownHosts} -i ${deployKey}`,
  ].join(" ");
}

export type Git = {
  fetch(): Promise<void>;
  /** Versions publiées (tags vX.Y.Z), sans le « v ». */
  versions(): Promise<string[]>;
  commitOf(version: string): Promise<string>;
  /** Exporte l'arbre du commit (sans .git) dans un dossier existant et vide. */
  exportTo(sha: string, dir: string): Promise<void>;
};

export function gitRepo(repoDir: string, ssh: SshAccess, run: Run = defaultRun): Git {
  // GIT_SSH_COMMAND n'est transmis qu'aux commandes git (jamais à tar ni à npm).
  const env = { GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: sshCommand(ssh) };
  const git = (label: string, args: string[], timeoutMs = 180_000) => run("git", ["-C", repoDir, ...args], { label: `git ${label}`, timeoutMs, env });
  return {
    async fetch() {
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
        await run("tar", ["-x", "--no-same-owner", "-f", tar, "-C", dir], { label: "tar", timeoutMs: 180_000 });
      } finally {
        rmSync(tar, { force: true });
      }
    },
  };
}
