import type { Config } from "./config.js";

// API OCI Distribution : fonctionne avec GHCR privé (jeton) et public (anonyme).
export function registryClient(cfg: Config) {
  const [host, ...rest] = cfg.image.split("/");
  const repo = rest.join("/");
  const basic = cfg.registryToken ? Buffer.from(`${cfg.registryUser || "token"}:${cfg.registryToken}`).toString("base64") : null;

  async function bearer(): Promise<string | null> {
    const r = await fetch(`https://${host}/token?scope=repository:${repo}:pull&service=${host}`, {
      headers: basic ? { authorization: `Basic ${basic}` } : {},
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw new Error(`registre : authentification ${r.status}`);
    const j = (await r.json()) as { token?: string; access_token?: string };
    return j.token ?? j.access_token ?? null;
  }

  return {
    async tags(): Promise<string[]> {
      const t = await bearer();
      const out: string[] = [];
      let url: string | null = `https://${host}/v2/${repo}/tags/list?n=1000`;
      for (let page = 0; url && page < 20; page++) {
        const r: Response = await fetch(url, { headers: t ? { authorization: `Bearer ${t}` } : {}, signal: AbortSignal.timeout(15000), redirect: "error" });
        if (!r.ok) throw new Error(`registre : liste des tags ${r.status}`);
        out.push(...(((await r.json()) as { tags?: string[] }).tags ?? []));
        const next = /<([^>]+)>;\s*rel="next"/.exec(r.headers.get("link") ?? "")?.[1];
        const nextUrl = next ? new URL(next, `https://${host}`) : null;
        url = nextUrl && nextUrl.host === host && nextUrl.protocol === "https:" ? nextUrl.toString() : null;
      }
      return out;
    },
    authHeader(): string {
      const auth = cfg.registryToken ? { username: cfg.registryUser || "token", password: cfg.registryToken, serveraddress: host } : {};
      return Buffer.from(JSON.stringify(auth)).toString("base64url");
    },
  };
}
export type Registry = ReturnType<typeof registryClient>;
