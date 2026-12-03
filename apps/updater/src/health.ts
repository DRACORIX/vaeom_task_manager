import { createHmac } from "node:crypto";

export type Health = {
  /**
   * Attend /healthz 200 et, si `version` est fournie, que l'application annonce exactement cette version
   * (`lenient` : une application qui n'annonce aucune version est acceptée : retour vers une ancienne version).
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

/**
 * Jeton propre au contrôle de santé (S-43), dérivé du jeton partagé : HMAC-SHA256(jeton, "vaeom-healthz"), en hexadécimal.
 * Le port 8080 peut être pris par n'importe quel compte local pendant un redémarrage de l'application : ce qui y est
 * envoyé ne doit donner accès à rien d'autre qu'à la version annoncée par /healthz. Le jeton partagé, qui ouvre l'API de
 * l'updater, n'y est donc jamais envoyé. Même calcul dans l'application (apps/server/src/update.ts) et dans install.sh.
 */
export const healthToken = (token: string) => createHmac("sha256", token).update("vaeom-healthz").digest("hex");

/** Réponse de /healthz lue avec une borne (quelques dizaines d'octets attendus). */
const MAX_BODY = 4096;
async function boundedJson(r: Response): Promise<unknown> {
  const reader = r.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel().catch(() => {});
      throw new Error("réponse trop volumineuse");
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export function httpHealth(baseUrl: string, token: string, deps: Deps = {}): Health {
  const f = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const now = deps.now ?? Date.now;
  const bearer = `Bearer ${healthToken(token)}`;
  return {
    async wait(version, timeoutMs, lenient = false) {
      const deadline = now() + timeoutMs;
      let last: string;
      for (;;) {
        try {
          const r = await f(new URL("/healthz", baseUrl), { headers: { authorization: bearer }, signal: AbortSignal.timeout(5000), redirect: "error" });
          if (r.status !== 200) last = `réponse ${r.status}`;
          else {
            const body = await boundedJson(r);
            const got = body && typeof body === "object" ? (body as { version?: unknown }).version : undefined;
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
