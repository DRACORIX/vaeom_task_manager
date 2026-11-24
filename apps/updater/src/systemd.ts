import { type Run, run as defaultRun } from "./exec.js";

export const UNIT_RE = /^[a-z0-9@._-]+\.service$/;

export type Systemd = {
  /** reset-failed puis restart (un service en échec ou à sa limite de démarrages repart). */
  restart(unit: string): Promise<void>;
  stop(unit: string): Promise<void>;
  /** reset-failed puis start. */
  start(unit: string): Promise<void>;
  /** Redémarrage sans attendre la fin du travail (l'updater se relance lui-même). */
  restartLater(unit: string): Promise<void>;
  /** `systemctl is-failed --quiet` : code 0 = unité en échec (lecture seule, sans polkit). */
  isFailed(unit: string): Promise<boolean>;
};

// Droits accordés par polkit (deploy/polkit) : start, stop, restart, reset-failed de l'application ; restart de l'updater. Rien d'autre.
export function systemctl(run: Run = defaultRun): Systemd {
  const check = (unit: string) => {
    if (!UNIT_RE.test(unit)) throw new Error(`unité systemd invalide : ${unit.slice(0, 60)}`);
  };
  const ctl = async (args: string[], unit: string) => {
    check(unit);
    await run("systemctl", ["--no-ask-password", ...args, unit], { label: `systemctl ${args.join(" ")} ${unit}`, timeoutMs: 180_000 });
  };
  // Échec possible si l'unité n'a jamais été chargée : sans conséquence, le start/restart qui suit dira l'erreur réelle.
  const resetFailed = (unit: string) => ctl(["reset-failed"], unit).catch(() => {});
  return {
    restart: async (u) => {
      check(u);
      await resetFailed(u);
      await ctl(["restart"], u);
    },
    stop: (u) => ctl(["stop"], u),
    start: async (u) => {
      check(u);
      await resetFailed(u);
      await ctl(["start"], u);
    },
    restartLater: (u) => ctl(["--no-block", "restart"], u),
    async isFailed(u) {
      check(u);
      return run("systemctl", ["is-failed", "--quiet", u], { label: `systemctl is-failed ${u}`, timeoutMs: 15_000 }).then(
        () => true,
        () => false,
      );
    },
  };
}
