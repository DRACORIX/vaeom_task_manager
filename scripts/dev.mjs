// Lance API (:8080) et interface (:5173) en parallèle, sur Windows comme sur Linux.
import { spawn } from "node:child_process";
import process from "node:process";

const procs = ["@vaeom/server", "@vaeom/web"].map((w) =>
  spawn("npm", ["run", "dev", "-w", w], { stdio: "inherit", shell: true }),
);
const stop = () => procs.forEach((p) => p.kill());
process.on("SIGINT", stop);
procs.forEach((p) => p.on("exit", (code) => { stop(); process.exitCode = code ?? 0; }));
