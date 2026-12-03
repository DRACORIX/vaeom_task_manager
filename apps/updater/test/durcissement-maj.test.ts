import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BUILD_UNIT, DEPS_UNIT } from "../src/build.js";

// Incident v0.19.2 (docs/exploitation/INCIDENTS.md) : sur Ubuntu récent (noyau 7.0, systemd 259, GNU tar 1.35),
// RestrictSUIDSGID=yes refusait openat2 (ENOSYS) et tar ne savait pas s'en passer : aucune mise à jour par le bouton
// ne pouvait aboutir, alors que tous les tests passaient. Tar extrait désormais l'archive dans vaeom-dependances.service.
// Toute option de ces unités se recette sur un vrai serveur (docs/MISE-A-JOUR.md, « Publier une version »).

const ROOT = join(import.meta.dirname, "..", "..", "..");
const unit = (name: string) => {
  const text = readFileSync(join(ROOT, "deploy", "systemd", name), "utf8").replace(/\r\n/g, "\n");
  return text.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#") && !l.startsWith("["));
};
const values = (lines: string[], key: string) => lines.filter((l) => l.startsWith(`${key}=`)).map((l) => l.slice(key.length + 1));
const maj = unit("vaeom-maj.service");
const deps = unit(DEPS_UNIT);
const build = unit(BUILD_UNIT);

describe("unités de mise à jour : bac à sable compatible avec git, tar, npm, esbuild et Vite", () => {
  it("pas de RestrictSUIDSGID là où tar tourne (incident v0.19.2), ni MemoryDenyWriteExecute (V8)", () => {
    expect(readFileSync(join(ROOT, "deploy", "systemd", DEPS_UNIT), "utf8")).toContain("tar -x");
    for (const u of [maj, deps, build]) {
      expect(u.filter((l) => /^(RestrictSUIDSGID\s*=\s*(yes|true|1|on)|MemoryDenyWriteExecute\s*=)/i.test(l))).toEqual([]);
    }
  });
  it("filtre d'appels système : liste de REFUS seulement (S-46), jamais une liste d'autorisation", () => {
    for (const u of [maj, deps, build]) {
      const filters = values(u, "SystemCallFilter");
      expect(filters.length).toBeGreaterThan(0);
      expect(filters.every((f) => f.startsWith("~"))).toBe(true);
      const denied = filters.join(" ");
      for (const s of ["@debug", "@mount", "@module", "bpf", "io_uring_setup", "keyctl", "userfaultfd"]) expect(denied).toContain(s);
      expect(values(u, "SystemCallErrorNumber")).toEqual(["EPERM"]);
    }
  });
});

describe("vaeom-maj.service (S-04, S-43, S-46)", () => {
  it("n'écoute que sur 8081 (impossible de prendre le port de l'application), /proc réduit", () => {
    expect(values(maj, "SocketBindDeny")).toEqual(["any"]);
    expect(values(maj, "SocketBindAllow")).toEqual(["tcp:8081"]);
    expect(values(maj, "ProcSubset")).toEqual(["pid"]);
  });
  it("socket local dans son propre dossier d'exécution", () => {
    expect(values(maj, "RuntimeDirectory")).toEqual(["vaeom-maj"]);
  });
  it("commande vaeom et install.sh : repli sur 8081 (jeton envoyé) seulement pour une unité sans socket (S-43)", () => {
    // Avec l'unité actuelle, un socket absent = updater en plein redémarrage : le port 8081 est alors libre pour un
    // autre compte local, le jeton partagé ne doit pas y partir.
    const guard = "grep -qx 'RuntimeDirectory=vaeom-maj' /etc/systemd/system/vaeom-maj.service";
    const cli = readFileSync(join(ROOT, "deploy", "vaeom"), "utf8");
    const sh = readFileSync(join(ROOT, "deploy", "install.sh"), "utf8");
    expect(cli.slice(cli.indexOf("updater_call() {"), cli.indexOf("\n}\n", cli.indexOf("updater_call() {")))).toContain(guard);
    expect(sh.slice(sh.indexOf("stop_updater() {"), sh.indexOf("\n}\n", sh.indexOf("stop_updater() {")))).toContain(guard);
  });
  it("sortant : réseaux privés, lien local et multidiffusion refusés ; boucle locale permise (santé, DNS local)", () => {
    const deny = values(maj, "IPAddressDeny").join(" ");
    for (const r of ["link-local", "multicast", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "fc00::/7"]) expect(deny).toContain(r);
    expect(deny).not.toMatch(/\b(any|localhost)\b/);
  });
  it("n'écrit ni dans l'arbre de compilation ni dans les données ; plus aucune compilation dans ce service", () => {
    const rw = values(maj, "ReadWritePaths").join(" ").split(/\s+/);
    expect(rw).toEqual(["/opt/vaeom/releases", "/opt/vaeom/repo", "/var/lib/vaeom-maj", "/var/lib/vaeom-compil/source"]);
    expect(values(maj, "ExecStart")).toEqual(["/usr/bin/node /opt/vaeom/current/updater.mjs"]);
  });
});

describe("unités de compilation isolée (S-04)", () => {
  it("compte dédié, oneshot (tous les processus arrêtés à la fin), délai borné", () => {
    for (const u of [deps, build]) {
      expect(values(u, "User")).toEqual(["vaeom-compil"]);
      expect(values(u, "Type")).toEqual(["oneshot"]);
      expect(values(u, "KillMode")).toEqual([]);
      expect(values(u, "RemainAfterExit")).toEqual([]);
      expect(values(u, "TimeoutStartSec")).toEqual(["20min"]);
      expect(values(u, "SocketBindDeny")).toEqual(["any"]);
      expect(values(u, "ProtectSystem")).toEqual(["strict"]);
      expect(values(u, "NoNewPrivileges")).toEqual(["yes"]);
      expect(values(u, "ReadWritePaths").join(" ").split(/\s+/)).toEqual(
        u === deps ? ["/var/lib/vaeom-compil/travail", "/var/lib/vaeom-compil/cache", "/var/lib/vaeom-compil/journal"] : ["/var/lib/vaeom-compil/travail", "/var/lib/vaeom-compil/journal"],
      );
      const hidden = values(u, "InaccessiblePaths").join(" ");
      for (const p of ["/var/lib/vaeom", "/var/lib/vaeom-maj", "/etc/vaeom", "/opt/vaeom"]) expect(hidden).toContain(`-${p} `.trim());
    }
  });
  it("npm ci sans script ; npm run build SANS réseau", () => {
    expect(values(deps, "ExecStart")[0]).toContain("npm ci --ignore-scripts");
    expect(values(deps, "PrivateNetwork")).toEqual([]);
    expect(values(build, "ExecStart")).toEqual(["/usr/bin/npm run build --silent"]);
    expect(values(build, "PrivateNetwork")).toEqual(["yes"]);
    expect(values(build, "IPAddressDeny")).toEqual(["any"]);
  });
  it("rien ne survit d'une compilation à l'autre : travail/ vidé en entier, cache des téléchargements hors d'atteinte du code des dépendances", () => {
    // Sinon un ~/.npmrc (HOME = travail) déposé par une dépendance piégée (node-options, registry) serait relu par npm
    // aux compilations suivantes, même après le retrait de la dépendance ; et le cache npm pourrait être empoisonné.
    expect(values(deps, "WorkingDirectory")).toEqual(["/var/lib/vaeom-compil/travail"]);
    expect(values(deps, "ExecStart")[0]).toMatch(/^\/bin\/sh -c 'set -eu; find \. -mindepth 1 -maxdepth 1 -exec rm -rf \{\} \+; mkdir arbre;/);
    expect(values(build, "Environment")[0]).toContain("npm_config_cache=/var/lib/vaeom-compil/travail/");
    expect(values(build, "InaccessiblePaths").join(" ").split(/\s+/)).toContain("-/var/lib/vaeom-compil/cache");
  });
  it("polkit : vaeom-maj peut démarrer ces deux unités et rien d'autre de plus ; plus d'arrêt de l'application", () => {
    const rules = readFileSync(join(ROOT, "deploy", "polkit", "50-vaeom-maj.rules"), "utf8");
    expect(rules).toContain(`(unit === "${DEPS_UNIT}" || unit === "${BUILD_UNIT}") && verb === "start"`);
    expect(rules).not.toMatch(/verb === "stop"/);
    expect(rules).toContain('(verb === "start" || verb === "restart" || verb === "reset-failed")');
  });
});
