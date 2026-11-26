export type Health = {
  /**
   * Attend /healthz 200 et, si `version` est fournie, que l'application annonce exactement cette version
   * (`lenient` : une application qui n'annonce aucune version est acceptée — retour vers une ancienne version).
   */
  wait(version: string | null, timeoutMs: number, lenient?: boolean): Promise<void>;
};

type Deps = {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** Vrai si le service est en échec (systemctl is-failed) : inutile d'attendre la fin du délai. */
  failed?: () => Promise<boolean>;
  /** Vrai si le service redémarre en boucle (arrêts en échec répétés) : inutile d'attendre la fin du délai. */
  crashLoop?: () => Promise<boolean>;
};

// La version n'est renvoyée par /healthz qu'avec le jeton partagé (rien de public).
export function httpHealth(baseUrl: string, token: string, deps: Deps = {}): Health {
  const f = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const now = deps.now ?? Date.now;
  return {
    async wait(version, timeoutMs, lenient = false) {
      const deadline = now() + timeoutMs;
      let last: string;
      for (;;) {
        try {
          const r = await f(new URL("/healthz", baseUrl), { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000), redirect: "error" });
          if (r.status !== 200) last = `réponse ${r.status}`;
          else {
            const got = ((await r.json()) as { version?: unknown }).version;
            if (version === null || got === version || (lenient && got === undefined)) return;
            last = `version annoncée ${typeof got === "string" ? got.slice(0, 40) : "absente"} au lieu de ${version}`;
          }
        } catch (e) {
          last = e instanceof Error ? e.message : String(e);
        }
        if (deps.failed && (await deps.failed().catch(() => false))) throw new Error(`contrôle de santé en échec : service arrêté en échec (${last})`);
        if (deps.crashLoop && (await deps.crashLoop().catch(() => false))) throw new Error(`contrôle de santé en échec : service en redémarrage en boucle (${last})`);
        if (now() >= deadline) throw new Error(`contrôle de santé en échec : ${last}`);
        await sleep(2000);
      }
    },
  };
}
