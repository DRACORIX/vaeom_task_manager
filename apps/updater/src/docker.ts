import { request } from "node:http";

type Json = Record<string, unknown>;

// Client minimal de l'API Docker Engine via le socket Unix.
export function dockerClient(socketPath = "/var/run/docker.sock") {
  function call<T = Json>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; data: T }> {
    return new Promise((resolve, reject) => {
      const payload = body === undefined ? undefined : JSON.stringify(body);
      const req = request(
        { socketPath, path: `/v1.44${path}`, method, headers: { "content-type": "application/json", ...(payload ? { "content-length": Buffer.byteLength(payload) } : {}), ...headers } },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            let data: unknown = text;
            try {
              data = text ? JSON.parse(text) : {};
            } catch {
              /* flux NDJSON (pull) : on garde le texte */
            }
            resolve({ status: res.statusCode ?? 0, data: data as T });
          });
        },
      );
      req.on("error", reject);
      req.setTimeout(600_000, () => req.destroy(new Error("docker : délai dépassé")));
      if (payload) req.write(payload);
      req.end();
    });
  }

  const ok = <T>(r: { status: number; data: T }, what: string) => {
    if (r.status >= 300) throw new Error(`docker ${what} : ${r.status} ${JSON.stringify(r.data).slice(0, 300)}`);
    return r.data;
  };

  return {
    async pull(image: string, tag: string, auth: string) {
      const r = await call<string>("POST", `/images/create?fromImage=${encodeURIComponent(image)}&tag=${encodeURIComponent(tag)}`, undefined, { "X-Registry-Auth": auth });
      ok(r, "pull");
      if (typeof r.data === "string" && /"error"/.test(r.data)) throw new Error(`docker pull : ${r.data.slice(-300)}`);
    },
    async imageInspect(ref: string) {
      return ok(await call<{ Id: string; RepoDigests: string[]; Config: { Labels: Record<string, string> | null; Env?: string[]; User?: string; Healthcheck?: unknown } }>("GET", `/images/${encodeURIComponent(ref)}/json`), "image");
    },
    async tag(ref: string, repo: string, tag: string) {
      ok(await call("POST", `/images/${encodeURIComponent(ref)}/tag?repo=${encodeURIComponent(repo)}&tag=${encodeURIComponent(tag)}`), "tag");
    },
    async findByLabel(label: string) {
      const f = encodeURIComponent(JSON.stringify({ label: [label] }));
      return ok(await call<{ Id: string; Names: string[] }[]>("GET", `/containers/json?all=1&filters=${f}`), "list");
    },
    async inspect(id: string) {
      return ok(await call<Json & { Id: string; Name: string; Config: Json & { Image: string; Labels: Record<string, string> }; HostConfig: Json; NetworkSettings: { Networks: Record<string, Json> }; State: { Running: boolean; Health?: { Status: string } } }>("GET", `/containers/${id}/json`), "inspect");
    },
    async create(name: string, body: Json) {
      return ok(await call<{ Id: string }>("POST", `/containers/create?name=${encodeURIComponent(name)}`, body), "create").Id;
    },
    async start(id: string) {
      const r = await call("POST", `/containers/${id}/start`);
      if (r.status !== 304) ok(r, "start");
    },
    async stop(id: string) {
      const r = await call("POST", `/containers/${id}/stop?t=30`);
      if (r.status !== 304) ok(r, "stop");
    },
    async rename(id: string, name: string) {
      ok(await call("POST", `/containers/${id}/rename?name=${encodeURIComponent(name)}`), "rename");
    },
    async remove(id: string) {
      ok(await call("DELETE", `/containers/${id}?force=1`), "remove");
    },
  };
}
export type Docker = ReturnType<typeof dockerClient>;
