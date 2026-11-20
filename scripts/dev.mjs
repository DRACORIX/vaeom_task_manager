// Lance API (:8080) et interface (:5173) en parallèle, sur Windows comme sur Linux.
// Vérifie d'abord que les ports sont libres (un ancien `npm run dev` oublié est la cause n°1 de « Origine refusée »).
// À l'arrêt (Ctrl+C), tout l'arbre de processus est tué : aucun port ne reste occupé.
import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { URL } from "node:url";
import net from "node:net";
import console from "node:console";
import process from "node:process";

const PORTS = { 8080: "API", 5173: "interface" };
const busy = (port) =>
  new Promise((ok) => {
    const s = net.createServer().once("error", () => ok(true)).listen(port, "127.0.0.1", () => s.close(() => ok(false)));
  });

const taken = [];
for (const port of Object.keys(PORTS)) if (await busy(Number(port))) taken.push(port);
if (taken.length) {
  console.error(`\nPort(s) déjà utilisé(s) : ${taken.map((p) => `${p} (${PORTS[p]})`).join(", ")}.`);
  console.error("Un ancien « npm run dev » tourne sans doute encore. Fermez son terminal, ou trouvez le processus :");
  console.error(process.platform === "win32" ? "  netstat -ano | findstr :8080   puis   taskkill /PID <pid> /T /F\n" : "  lsof -i :8080   puis   kill <pid>\n");
  process.exit(1);
}

const win = process.platform === "win32";
// Version affichée en pied de menu : celle du package.json, suffixée « -dev ».
const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const env = { ...process.env, APP_VERSION: process.env.APP_VERSION ?? `${version}-dev` };
const procs = ["@vaeom/server", "@vaeom/web"].map((w) =>
  spawn(`npm run dev -w ${w}`, { stdio: "inherit", shell: true, detached: !win, env }),
);

let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  for (const p of procs) {
    if (p.exitCode !== null || !p.pid) continue;
    if (win) spawnSync("taskkill", ["/pid", String(p.pid), "/T", "/F"], { stdio: "ignore" });
    else try { process.kill(-p.pid, "SIGTERM"); } catch { /* déjà arrêté */ }
  }
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
procs.forEach((p) => p.on("exit", (code) => { stop(); process.exitCode ||= code ?? 0; }));
