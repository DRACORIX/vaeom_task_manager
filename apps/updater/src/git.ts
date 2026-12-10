import { chmodSync, closeSync, constants, fstatSync, lstatSync, openSync, readSync, renameSync, rmSync } from "node:fs";
import { type Run, run as defaultRun } from "./exec.js";

// Seuls les tags vX.Y.Z sont suivis ; toute version est validée avant de devenir un argument de git.
export const VERSION_RE = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const TAG_RE = /^v((?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5}))$/;
const SHA_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
/** Dépôt suivi : HTTPS uniquement, hôte/propriétaire/dépôt, rien d'autre (ni identifiant, ni port, ni option). */
const REPO_URL_RE = /^https:\/\/[A-Za-z0-9.-]+\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+(\.git)?$/;
/** Branche des versions publiées : le commit d'un tag doit en faire partie (S-42). */
export const PRODUCTION_BRANCH = "production";
const PRODUCTION_REF = `refs/remotes/origin/${PRODUCTION_BRANCH}`;
/** Fichier des signataires : petit, lu sans suivre de lien. */
const SIGNERS_MAX = 64 * 1024;
/** Types de clé reconnus dans une ligne allowed_signers (ssh-keygen) : principal, options facultatives, type, clé. */
const KEY_TYPES = new Set([
  "ssh-ed25519", "sk-ssh-ed25519@openssh.com", "ecdsa-sha2-nistp256", "ecdsa-sha2-nistp384", "ecdsa-sha2-nistp521", "sk-ecdsa-sha2-nistp256@openssh.com", "ssh-rsa",
]);
const isSignerLine = (line: string) => {
  const t = line.split(/\s+/);
  const i = KEY_TYPES.has(t[1] ?? "") ? 1 : KEY_TYPES.has(t[2] ?? "") ? 2 : -1;
  return i > 0 && /^[A-Za-z0-9+/]{16,}={0,3}$/.test(t[i + 1] ?? "");
};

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
 * aucun assistant d'identifiants, certificat TLS toujours vérifié, ni fsmonitor ni hooks (aucun programme lancé par git),
 * objets reçus contrôlés (transfer.fsckObjects), seul le protocole https autorisé (S-41).
 */
export const GIT_OPTS: readonly string[] = Object.freeze([
  "-c", "credential.helper=",
  "-c", "http.sslVerify=true",
  "-c", "core.fsmonitor=",
  "-c", "core.hooksPath=/dev/null",
  "-c", "transfer.fsckObjects=true",
  "-c", "protocol.allow=never",
  "-c", "protocol.https.allow=always",
]);

/**
 * Vérification des signatures SSH (S-01) : clés autorisées lues dans le fichier de root, jamais dans le dépôt ;
 * programme ssh-keygen du système ; signature d'une clé inconnue refusée (minTrustLevel=fully).
 */
export const signatureOpts = (allowedSignersFile: string): string[] => [
  "-c", "gpg.format=ssh",
  "-c", `gpg.ssh.allowedSignersFile=${allowedSignersFile}`,
  "-c", "gpg.ssh.program=ssh-keygen",
  // Seules les signatures SSH sont admises : git choisit le vérificateur selon la signature, pas selon gpg.format.
  "-c", "gpg.openpgp.program=false",
  "-c", "gpg.x509.program=false",
  "-c", "gpg.minTrustLevel=fully",
];

/** Tag vérifié : objet du tag (mémorisé, S-42), commit, date de publication signée (secondes, S-21). */
export type TagInfo = { version: string; tagObject: string; commit: string; date: number };

export type Git = {
  fetch(): Promise<void>;
  /** Versions publiées (tags vX.Y.Z), sans le « v ». */
  versions(): Promise<string[]>;
  /**
   * Contrôle complet d'un tag AVANT toute extraction : tag annoté, signé par une clé autorisée, nom interne = vX.Y.Z,
   * commit présent sur la branche production. Toute anomalie lève une erreur (jamais un avertissement).
   */
  verify(version: string): Promise<TagInfo>;
  /** Contenu d'un fichier du commit (lecture git, jamais l'arbre compilé), borné. */
  fileAt(sha: string, path: string): Promise<string>;
  /** Archive tar du commit, écrite à part puis renommée, lisible par le compte de compilation (0644). */
  archiveTo(sha: string, tarFile: string): Promise<void>;
};

export type SignersOptions = {
  /** Fichier des signataires autorisés (format allowed_signers), posé par install.sh. */
  allowedSignersFile: string;
  /** Exiger root comme propriétaire et aucun droit d'écriture pour le groupe ou les autres (vrai en service). */
  strictOwner?: boolean;
};

/** Fichier des signataires absent ou anormal : aucune version ne peut être installée (relancer install.sh). */
export class SignersError extends Error {}
const signersHelp = (file: string, why: string) =>
  new SignersError(`aucune clé de signature autorisée utilisable (${file} : ${why}) : relancez « sudo bash install.sh » (retéléchargé) ; aucune version n'est installée sans signature vérifiée`);

/**
 * Contrôle du fichier des signataires : fichier ordinaire (jamais un lien), petit ; en service, propriété de root et
 * non modifiable par un autre compte. Renvoie le nombre de clés : 0 = signature facultative (aucune clé inscrite à la
 * publication) ; dès qu'une clé est inscrite (install.sh relancé), seuls les tags signés par une clé autorisée passent.
 */
export function checkSigners(o: SignersOptions): number {
  const file = o.allowedSignersFile;
  const st = lstatSync(file, { throwIfNoEntry: false });
  if (!st) throw signersHelp(file, "absent");
  if (!st.isFile()) throw signersHelp(file, "pas un fichier ordinaire");
  if (st.size > SIGNERS_MAX) throw signersHelp(file, "taille excessive");
  if (o.strictOwner && (st.uid !== 0 || (st.mode & 0o022) !== 0)) throw signersHelp(file, "doit appartenir à root, sans droit d'écriture pour les autres");
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  let text: string;
  try {
    if (!fstatSync(fd).isFile()) throw signersHelp(file, "pas un fichier ordinaire");
    const buf = Buffer.alloc(SIGNERS_MAX + 1);
    let n = 0;
    for (let r = 1; r > 0 && n <= SIGNERS_MAX; n += r) r = readSync(fd, buf, n, SIGNERS_MAX + 1 - n, null);
    text = buf.subarray(0, n).toString("utf8");
  } finally {
    closeSync(fd);
  }
  // Décision « signature exigée » prise du côté qui bloque : toute ligne non vide hors commentaire compte (même mal
  // formée ou indentée) ; une ligne illisible fait alors échouer verify-tag au lieu de désactiver la vérification.
  return declaredSignerLines(text);
}

/** Lignes déclarées (ni vides ni commentaires) : même règle qu'install.sh et release.yml. */
export const declaredSignerLines = (text: string) =>
  text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#")).length;

/** Nombre de lignes de clé (hors commentaires et lignes vides). */
export const countSignerKeys = (text: string) =>
  text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#") && isSignerLine(l)).length;

/** En-tête d'un objet tag (`git cat-file tag`) : champs avant la première ligne vide. */
export function parseTagHeader(raw: string) {
  const head = raw.split("\n\n", 1)[0] ?? "";
  const field = (name: string) => head.split("\n").find((l) => l.startsWith(`${name} `))?.slice(name.length + 1);
  const tagger = /^.* (\d{1,12}) [+-]\d{4}$/.exec(field("tagger") ?? "");
  return { object: field("object") ?? "", type: field("type") ?? "", tag: field("tag") ?? "", date: tagger ? Number(tagger[1]) : null };
}

export function gitRepo(repoDir: string, repoUrl: string, signers: SignersOptions, run: Run = defaultRun): Git {
  assertRepoUrl(repoUrl);
  // L'environnement fermé n'est transmis qu'aux commandes git (jamais à npm) ; options sensibles forcées.
  const env = { ...GIT_ENV };
  const git = (label: string, args: string[], timeoutMs = 180_000, pre: string[] = []) =>
    run("git", [...GIT_OPTS, ...pre, "-C", repoDir, ...args], { label: `git ${label}`, timeoutMs, env });
  const assertSha = (sha: string) => {
    if (!SHA_RE.test(sha)) throw new Error("révision invalide");
  };
  return {
    async fetch() {
      // Remote toujours ramené sur REPO_URL (dépôt changé par VAEOM_REPO, ou remote absent).
      const url = await git("remote", ["remote", "get-url", "origin"]).then(
        (out) => out.trim(),
        () => null,
      );
      if (url === null) await git("remote", ["remote", "add", "origin", repoUrl]);
      else if (url !== repoUrl) await git("remote", ["remote", "set-url", "origin", repoUrl]);
      // Tags jamais récupérés de force : un tag déplacé dans le dépôt fait échouer la récupération. Un tag supprimé
      // puis recréé passe ici, mais son objet diffère de celui mémorisé : refusé par l'updater (S-42).
      // Branche production récupérée explicitement : le commit de chaque tag doit en faire partie.
      await git("fetch", ["fetch", "--quiet", "--prune", "--prune-tags", "--tags", "origin", `+refs/heads/${PRODUCTION_BRANCH}:${PRODUCTION_REF}`]);
    },
    async versions() {
      const out = await git("tag", ["tag", "-l", "v*"]);
      return out.split("\n").flatMap((t) => TAG_RE.exec(t.trim())?.[1] ?? []);
    },
    async verify(version) {
      assertVersion(version);
      const name = `v${version}`;
      // Fichier des signataires contrôlé d'abord (absent ou anormal = rien n'est installé) ; sans clé, signature facultative.
      const keys = checkSigners(signers);
      // Tout se fait ensuite sur l'identifiant de l'objet, jamais sur le nom (qui pourrait changer entre deux commandes).
      const tagObject = (await git("rev-parse", ["rev-parse", "--verify", "--quiet", `refs/tags/${name}`]).catch(() => "")).trim();
      if (!SHA_RE.test(tagObject)) throw new Error(`tag ${name} introuvable`);
      const kind = (await git("cat-file", ["cat-file", "-t", tagObject])).trim();
      if (kind !== "tag") throw new Error(`tag ${name} léger : refusé (seuls les tags annotés sont publiés)`);
      if (keys > 0) await git("verify-tag", ["verify-tag", tagObject], 60_000, signatureOpts(signers.allowedSignersFile)).catch((e: unknown) => {
        const m = e instanceof Error ? e.message : String(e);
        throw new Error(`signature du tag ${name} absente, invalide ou d'une clé non autorisée : refusé (${m.slice(0, 160)})`);
      });
      const h = parseTagHeader(await git("cat-file", ["cat-file", "tag", tagObject], 30_000));
      if (h.tag !== name) throw new Error(`le tag ${name} porte le nom signé « ${h.tag.slice(0, 40)} » : refusé`);
      if (h.type !== "commit" || !SHA_RE.test(h.object)) throw new Error(`le tag ${name} ne désigne pas un commit : refusé`);
      if (h.date === null) throw new Error(`date de publication du tag ${name} illisible : refusé`);
      const commit = (await git("rev-parse", ["rev-parse", "--verify", "--quiet", `${tagObject}^{commit}`])).trim();
      if (commit !== h.object) throw new Error(`commit du tag ${name} incohérent : refusé`);
      await git("merge-base", ["merge-base", "--is-ancestor", commit, PRODUCTION_REF]).catch(() => {
        throw new Error(`le commit du tag ${name} n'est pas sur la branche ${PRODUCTION_BRANCH} : refusé`);
      });
      return { version, tagObject, commit, date: h.date };
    },
    async fileAt(sha, path) {
      assertSha(sha);
      if (!/^[A-Za-z0-9._/-]+$/.test(path) || path.split("/").some((s) => s === ".." || s === "")) throw new Error("chemin invalide");
      return git("show", ["show", `${sha}:${path}`], 30_000);
    },
    async archiveTo(sha, tarFile) {
      assertSha(sha);
      const tmp = `${tarFile}.tmp`;
      rmSync(tmp, { force: true });
      try {
        await git("archive", ["archive", "--format=tar", `--output=${tmp}`, sha]);
        chmodSync(tmp, 0o644);
        renameSync(tmp, tarFile);
      } finally {
        rmSync(tmp, { force: true });
      }
    },
  };
}
