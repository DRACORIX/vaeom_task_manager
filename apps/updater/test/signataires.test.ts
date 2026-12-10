import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { type Git, SignersError, checkSigners, countSignerKeys, gitRepo, parseTagHeader } from "../src/git.js";

// S-01 : tags signés par une clé SSH (FIDO2 en production), vérifiés AVANT toute extraction ou compilation, par
// l'updater (apps/updater/src/git.ts) et par install.sh, avec le fichier des signataires posé par install.sh.

const ROOT = join(import.meta.dirname, "..", "..", "..");
const URL = "https://github.com/DRACORIX/vaeom_task_manager.git";
const fwd = (p: string) => p.replace(/\\/g, "/");

const hasTools = (() => {
  const k = spawnSync("ssh-keygen", ["-Y"], { encoding: "utf8" });
  const g = spawnSync("git", ["--version"], { encoding: "utf8" });
  // ssh-keygen sans argument après -Y répond par son aide (code non nul) : seul ENOENT signifie absent.
  return !k.error && !g.error && /-Y/.test(`${k.stderr}${k.stdout}`);
})();

describe("fichier des signataires (format allowed_signers)", () => {
  it("compte les clés, ignore commentaires et lignes vides", () => {
    expect(countSignerKeys("# rien\n\n#  a@b namespaces=\"git\" ssh-ed25519 AAAA\n")).toBe(0);
    expect(countSignerKeys('a@b namespaces="git" ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIK cle\n')).toBe(1);
    expect(countSignerKeys('a@b namespaces="git" sk-ssh-ed25519@openssh.com AAAAGnNrLXNzaC1lZDI1NTE5\nc@d ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIK\n')).toBe(2);
    expect(countSignerKeys('a@b ssh-ed25519 court\n')).toBe(0);
    expect(countSignerKeys("n'importe quoi\n")).toBe(0);
  });

  it("absent, dossier ou lien : refus avec consigne (relancer install.sh) ; vide ou sans clé : 0 (signature facultative)", () => {
    const d = mkdtempSync(join(tmpdir(), "sig-"));
    const f = (name: string, content: string) => {
      writeFileSync(join(d, name), content);
      return join(d, name);
    };
    for (const file of [join(d, "absent"), d]) {
      expect(() => checkSigners({ allowedSignersFile: file })).toThrow(SignersError);
      expect(() => checkSigners({ allowedSignersFile: file })).toThrow("install.sh");
    }
    expect(checkSigners({ allowedSignersFile: f("vide", "") })).toBe(0);
    expect(checkSigners({ allowedSignersFile: f("commentaires", "# aucune clé\n  # indenté\n\n") })).toBe(0);
    // Ligne indentée ou illisible : comptée, la signature reste exigée (jamais désactivée par une erreur de saisie).
    expect(checkSigners({ allowedSignersFile: f("indentee", '  a@b namespaces="git,vaeom-install" sk-ssh-ed25519@openssh.com AAAA\n') })).toBe(1);
    expect(checkSigners({ allowedSignersFile: f("illisible", "n'importe quoi\n") })).toBe(1);
    const ok = f("ok", 'a@b namespaces="git" ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIK\n');
    expect(checkSigners({ allowedSignersFile: ok })).toBe(1);
    if (process.platform !== "win32") {
      symlinkSync(ok, join(d, "lien"));
      expect(() => checkSigners({ allowedSignersFile: join(d, "lien") })).toThrow("pas un fichier ordinaire");
      chmodSync(ok, 0o666);
      // En service : root seul propriétaire, personne d'autre ne peut l'écrire.
      expect(() => checkSigners({ allowedSignersFile: ok, strictOwner: true })).toThrow("root");
    }
  });

  it("en-tête du tag : nom, objet, type et date signés", () => {
    const h = parseTagHeader(`object ${"a".repeat(40)}\ntype commit\ntag v1.2.3\ntagger X <x@y> 1796298258 +0100\n\nmessage\n-----BEGIN SSH SIGNATURE-----\n`);
    expect(h).toEqual({ object: "a".repeat(40), type: "commit", tag: "v1.2.3", date: 1796298258 });
    expect(parseTagHeader("object x\ntype commit\ntag v1\n\nmsg").date).toBeNull();
  });
});

describe("deploy/signataires-autorises : fichier versionné et copie embarquée dans install.sh", () => {
  const file = readFileSync(join(ROOT, "deploy", "signataires-autorises"), "utf8").replace(/\r\n/g, "\n");
  const sh = readFileSync(join(ROOT, "deploy", "install.sh"), "utf8").replace(/\r\n/g, "\n");

  it("install.sh embarque exactement le même contenu (c'est lui qui pose /etc/vaeom/signataires-autorises)", () => {
    const m = /^signataires_embarques\(\) \{\n {2}cat <<'SIGNATAIRES'\n([\s\S]*?)SIGNATAIRES\n\}$/m.exec(sh);
    expect(m, "fonction signataires_embarques absente de install.sh").not.toBeNull();
    expect(m?.[1]).toBe(file);
  });

  it('chaque clé est limitée aux tags et à install.sh (namespaces="git,vaeom-install")', () => {
    for (const l of file.split("\n").filter((x) => x.trim() && !x.trim().startsWith("#"))) {
      const [principal, options, type, key] = l.split(" ");
      expect(principal).toMatch(/^\S+$/);
      expect(options).toBe('namespaces="git,vaeom-install"');
      expect(["sk-ssh-ed25519@openssh.com", "ssh-ed25519", "sk-ecdsa-sha2-nistp256@openssh.com"]).toContain(type);
      expect(key).toMatch(/^[A-Za-z0-9+/]+={0,3}$/);
    }
  });

});

describe.skipIf(!hasTools)("vérification réelle d'un tag signé (git verify-tag + ssh-keygen)", { timeout: 60_000 }, () => {
  const d = mkdtempSync(join(tmpdir(), "tags-"));
  const repo = join(d, "depot");
  let main = "";
  let g: Git;
  const sh = (args: string[], env: Record<string, string> = {}) =>
    execFileSync("git", ["-C", repo, "-c", "user.name=Publication", "-c", "user.email=pub@vaeom", ...args], {
      encoding: "utf8",
      env: { ...process.env, GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null", GIT_CONFIG_NOSYSTEM: "1", ...env },
    }).trim();
  beforeAll(() => {
    for (const k of ["autorisee", "inconnue"]) execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", k, "-f", join(d, k)]);
    const signed = (key: string, tag: string, msg = tag) => sh(["-c", "gpg.format=ssh", "-c", `user.signingkey=${fwd(join(d, key))}`, "tag", "-s", "-m", msg, tag]);
    execFileSync("git", ["init", "-q", repo]);
    sh(["commit", "-q", "--allow-empty", "-m", "v1"]);
    main = sh(["rev-parse", "HEAD"]);
    signed("autorisee", "v1.0.0");
    signed("inconnue", "v1.1.0");
    sh(["tag", "v1.2.0"]);
    sh(["tag", "-a", "-m", "sans signature", "v1.3.0"]);
    // Commit hors de production, tag pourtant bien signé.
    sh(["checkout", "-q", "-b", "a-cote"]);
    sh(["commit", "-q", "--allow-empty", "-m", "hors production"]);
    signed("autorisee", "v1.4.0");
    // Tag v1.0.0 (signé) republié sous le nom v1.5.0 : signature valide, nom signé différent.
    sh(["update-ref", "refs/tags/v1.5.0", sh(["rev-parse", "refs/tags/v1.0.0"])]);
    sh(["update-ref", "refs/remotes/origin/production", main]);
    const allowed = join(d, "signataires");
    writeFileSync(allowed, `# test\npub@vaeom namespaces="git" ${readFileSync(join(d, "autorisee.pub"), "utf8").trim().split(" ").slice(0, 2).join(" ")}\n`);
    g = gitRepo(repo, URL, { allowedSignersFile: fwd(allowed) });
  }, 60_000);

  it("tag annoté, signé par une clé autorisée, sur production : accepté (objet, commit et date signée renvoyés)", async () => {
    const info = await g.verify("1.0.0");
    expect(info.version).toBe("1.0.0");
    expect(info.commit).toBe(main);
    expect(info.tagObject).toBe(sh(["rev-parse", "refs/tags/v1.0.0"]));
    expect(Math.abs(info.date - Date.now() / 1000)).toBeLessThan(3600);
  });
  it("clé non autorisée : refusé", async () => {
    await expect(g.verify("1.1.0")).rejects.toThrow("signature du tag v1.1.0");
  });
  it("tag léger : refusé", async () => {
    await expect(g.verify("1.2.0")).rejects.toThrow("léger");
  });
  it("tag annoté sans signature : refusé", async () => {
    await expect(g.verify("1.3.0")).rejects.toThrow("signature du tag v1.3.0");
  });
  it("commit hors de la branche production : refusé", async () => {
    await expect(g.verify("1.4.0")).rejects.toThrow("pas sur la branche production");
  });
  it("tag signé republié sous un autre nom : refusé", async () => {
    await expect(g.verify("1.5.0")).rejects.toThrow("nom signé « v1.0.0 »");
  });
  it("fichier des signataires sans clé : signature non exigée, mais tag annoté, nom et branche production toujours contrôlés", async () => {
    const empty = join(d, "vide");
    writeFileSync(empty, "# aucune\n");
    const sans = gitRepo(repo, URL, { allowedSignersFile: fwd(empty) });
    expect((await sans.verify("1.3.0")).commit).toBe(main);
    expect((await sans.verify("1.1.0")).commit).toBe(main);
    await expect(sans.verify("1.2.0")).rejects.toThrow("léger");
    await expect(sans.verify("1.4.0")).rejects.toThrow("pas sur la branche production");
    await expect(sans.verify("1.5.0")).rejects.toThrow("nom signé « v1.0.0 »");
  });
  it("fichier des signataires absent : rien n'est installé", async () => {
    await expect(gitRepo(repo, URL, { allowedSignersFile: fwd(join(d, "absent")) }).verify("1.0.0")).rejects.toThrow(SignersError);
  });
});
