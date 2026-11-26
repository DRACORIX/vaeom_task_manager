import { createHash, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { npmBuilder } from "./build.js";
import { loadConfig } from "./config.js";
import { gitRepo } from "./git.js";
import { httpHealth } from "./health.js";
import { systemctl } from "./systemd.js";
import { createUpdater } from "./updater.js";

/** Délai maximal d'attente d'une opération en cours à l'arrêt (l'unité a TimeoutStopSec=60). */
const STOP_GRACE_MS = 50_000;

const cfg = loadConfig();
const systemd = systemctl();
const up = createUpdater(cfg, {
  git: gitRepo(cfg.repoDir, cfg.repoUrl),
  builder: npmBuilder(),
  systemd,
  // Sortie anticipée de l'attente si l'application est tombée en échec (systemctl is-failed).
  // Sortie anticipée aussi si elle redémarre en boucle (migration en échec, plantage au démarrage) : pas 120 s d'attente.
  health: httpHealth(cfg.healthUrl, cfg.token, { failed: () => systemd.isFailed(cfg.appUnit), crashLoop: () => systemd.crashLooping(cfg.appUnit) }),
});
const digest = (s: string) => createHash("sha256").update(s).digest();
const expected = digest(`Bearer ${cfg.token}`);

const log = (msg: string, extra: Record<string, unknown> = {}) => console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...extra }));

// Opérations en vol (vérification, mise à jour, reprise) : attendues à l'arrêt du service.
const inflight = new Set<Promise<unknown>>();
let stopping = false;
function track<T>(p: Promise<T>): Promise<T> {
  inflight.add(p);
  void p.finally(() => inflight.delete(p)).catch(() => {});
  return p;
}

// Boucle locale uniquement (UPDATER_HOST, 127.0.0.1 par défaut) ; jeton partagé avec l'application.
createServer((req, res) => {
  const send = (code: number, body: unknown) => {
    res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(body));
  };
  if (req.url === "/healthz") return send(200, { ready: true });
  if (!timingSafeEqual(digest(req.headers.authorization ?? ""), expected)) return send(401, { error: "non autorisé" });
  if (req.method === "GET" && req.url === "/status") return send(200, up.state);
  if (req.method === "POST" && (req.url === "/check" || req.url === "/apply") && stopping) return send(503, { error: "arrêt du service en cours" });
  if (req.method === "POST" && req.url === "/check") return void track(up.check()).then((s) => send(200, s));
  if (req.method === "POST" && req.url === "/apply") {
    void track(up.apply()).then((s) => log("maj", { phase: s.phase, message: s.message }));
    return send(202, up.state);
  }
  send(404, { error: "introuvable" });
}).listen(cfg.port, cfg.host, () => log("updater démarré", { host: cfg.host, port: cfg.port, autoUpdate: cfg.autoUpdate }));

async function cycle() {
  if (stopping) return;
  const s = await track(up.check());
  log("vérification", { current: s.current, latest: s.latest, phase: s.phase, message: s.message });
  if (!stopping && cfg.autoUpdate && up.shouldAutoApply()) {
    const r = await track(up.apply({ auto: true }));
    log("maj", { phase: r.phase, message: r.message });
  }
}

// Prêt dès l'écoute (/healthz 200). En arrière-plan : d'abord la reprise d'une mise à jour interrompue
// (en-cours.json), puis la première vérification (BUSY protège des doublons).
async function start() {
  const r = await track(up.resume());
  if (r.phase !== "idle" || r.message) log("reprise", { phase: r.phase, message: r.message });
  await cycle();
}
void start().catch((e) => log("cycle en erreur", { err: String(e) }));
const timer = setInterval(() => void cycle().catch((e) => log("cycle en erreur", { err: String(e) })), cfg.checkIntervalHours * 3600e3);
timer.unref?.();

// Arrêt (systemd : SIGTERM) : aucune nouvelle opération ; une opération en cours est attendue (50 s au plus)
// pour ne pas interrompre une bascule ; sinon sortie immédiate. Une opération coupée est reprise au démarrage (en-cours.json).
for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, () => {
    if (stopping) return;
    stopping = true;
    clearInterval(timer);
    if (inflight.size === 0) process.exit(0);
    log("arrêt : attente de l'opération en cours", { signal: sig, phase: up.state.phase });
    const deadline = setTimeout(() => {
      log("arrêt : délai dépassé, opération interrompue (reprise au prochain démarrage)", { phase: up.state.phase });
      process.exit(0);
    }, STOP_GRACE_MS);
    void Promise.allSettled([...inflight]).then(() => {
      clearTimeout(deadline);
      log("arrêt : opération terminée", { phase: up.state.phase });
      process.exit(0);
    });
  });
}
