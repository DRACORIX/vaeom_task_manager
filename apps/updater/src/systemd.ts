import { type Run, run as defaultRun } from "./exec.js";

export const UNIT_RE = /^[a-z0-9@._-]+\.service$/;

export type Systemd = {
  /** reset-failed puis restart (un service en échec ou à sa limite de démarrages repart). */
  restart(unit: string): Promise<void>;
  /** reset-failed puis start. */
  start(unit: string): Promise<void>;
  /** Redémarrage sans attendre la fin du travail (l'updater se relance lui-même). */
  restartLater(unit: string): Promise<void>;
  /** `systemctl is-failed --quiet` : code 0 = unité en échec (lecture seule, sans polkit). */
  isFailed(unit: string): Promise<boolean>;
  /**
   * Redémarrage en boucle (lecture seule, sans polkit) : au moins 3 arrêts en échec relancés par systemd depuis le
   * dernier démarrage demandé (NRestarts > 2), ou 2 déjà et de nouveau en attente de relance (sous-état auto-restart).
   * Le compteur repart de zéro au restart / reset-failed fait par l'updater avant le contrôle de santé.
   */
  crashLooping(unit: string): Promise<boolean>;
};

// Droits accordés par polkit (deploy/polkit) : start, restart, reset-failed de l'application ; restart de l'updater ;
// start des deux unités de compilation (build.ts). Rien d'autre : en particulier, pas d'arrêt de l'application (S-04).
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
    async crashLooping(u) {
      check(u);
      const out = await run("systemctl", ["show", "--property=NRestarts,SubState", u], { label: `systemctl show ${u}`, timeoutMs: 15_000 }).catch(() => "");
      const props = Object.fromEntries(out.split(/\r?\n/).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
      const n = /^\d{1,9}$/.test(props.NRestarts ?? "") ? Number(props.NRestarts) : 0;
      return n > 2 || (n >= 2 && props.SubState === "auto-restart");
    },
    restart: async (u) => {
      check(u);
      await resetFailed(u);
      await ctl(["restart"], u);
    },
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
