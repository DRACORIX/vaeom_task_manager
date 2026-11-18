import { createHash, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { loadConfig } from "./config.js";
import { dockerClient } from "./docker.js";
import { registryClient } from "./registry.js";
import { createUpdater } from "./updater.js";
import { cosignVerifier } from "./verify.js";

const cfg = loadConfig();
const up = createUpdater(cfg, { docker: dockerClient(), registry: registryClient(cfg), verify: cosignVerifier(cfg) });
const digest = (s: string) => createHash("sha256").update(s).digest();
const expected = digest(`Bearer ${cfg.token}`);
let ready = false;

const log = (msg: string, extra: Record<string, unknown> = {}) => console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...extra }));

// Port interne uniquement (aucune publication dans docker-compose) ; jeton partagé avec l'application.
createServer((req, res) => {
  const send = (code: number, body: unknown) => {
    res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(body));
  };
  if (req.url === "/healthz") return send(ready ? 200 : 503, { ready });
  if (!timingSafeEqual(digest(req.headers.authorization ?? ""), expected)) return send(401, { error: "non autorisé" });
  if (req.method === "GET" && req.url === "/status") return send(200, up.state);
  if (req.method === "POST" && req.url === "/check") return void up.check().then((s) => send(200, s));
  if (req.method === "POST" && req.url === "/apply") {
    void up.apply().then((s) => log("maj", { phase: s.phase, message: s.message }));
    return send(202, up.state);
  }
  send(404, { error: "introuvable" });
}).listen(cfg.port, "0.0.0.0", () => log("updater démarré", { port: cfg.port, image: cfg.image, autoUpdate: cfg.autoUpdate }));

async function cycle() {
  const s = await up.check();
  log("vérification", { current: s.current, latest: s.latest, phase: s.phase, message: s.message });
  if (cfg.autoUpdate && up.shouldAutoApply()) {
    const r = await up.apply();
    log("maj", { phase: r.phase, message: r.message });
  }
}

// Démarrage : vérifier, mettre à jour si besoin, puis seulement se déclarer prêt (l'application en dépend).
await cycle().catch((e) => log("cycle en erreur", { err: String(e) }));
ready = true;
setInterval(() => void cycle().catch((e) => log("cycle en erreur", { err: String(e) })), cfg.checkIntervalHours * 3600e3).unref?.();
