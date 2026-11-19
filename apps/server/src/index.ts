import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildApp } from "./app.js";
import { pruneAudit } from "./audit.js";
import { FIRST_ACCESS_FILE, ensureAdmin, resetAdmin, resetUserPassword, takeFirstAccess } from "./bootstrap.js";
import { loadConfig } from "./config.js";
import { openDb } from "./db.js";
import { DowngradeError, migrate } from "./migrations.js";

const cfg = loadConfig();
mkdirSync(cfg.DATA_DIR, { recursive: true, mode: 0o700 });
const db = openDb(join(cfg.DATA_DIR, "vaeom.db"));

try {
  const r = migrate(db, { dataDir: cfg.DATA_DIR, appVersion: cfg.APP_VERSION });
  if (r.applied.length) console.log(JSON.stringify({ msg: "migrations appliquées", ids: r.applied, backup: r.backup }));
} catch (e) {
  console.error(JSON.stringify({ msg: e instanceof Error ? e.message : String(e) }));
  process.exit(e instanceof DowngradeError ? 3 : 1);
}

// Commandes console : docker compose exec app /nodejs/bin/node /app/server.mjs <commande>
const cmd = process.argv[2];
if (cmd === "premier-acces") {
  console.log(takeFirstAccess(cfg.DATA_DIR) ?? "Identifiants initiaux déjà récupérés (affichage unique). En cas de perte : commande reset-admin.");
  process.exit(0);
}
if (cmd === "reset-admin") {
  // Clé lue sur l'entrée standard, jamais en argument (visible dans la liste des processus et l'historique du shell).
  process.stdout.write("Clé de récupération : ");
  const key = readFileSync(0, "utf8").split(/\r?\n/)[0] ?? "";
  const out = await resetAdmin(db, key);
  console.log(out ? `\n${out}` : "\nClé invalide. Tentative journalisée.");
  process.exit(out ? 0 : 1);
}
if (cmd === "reset-mdp") {
  const r = await resetUserPassword(db, process.argv[3] ?? "");
  if (r.ok) console.log(r.text);
  else console.error(r.error);
  process.exit(r.ok ? 0 : 1);
}
if (cmd) {
  console.error(`Commande inconnue : ${cmd}. Disponibles : premier-acces, reset-admin, reset-mdp <identifiant>.`);
  process.exit(2);
}

await ensureAdmin(db, cfg.DATA_DIR);
if (existsSync(join(cfg.DATA_DIR, FIRST_ACCESS_FILE))) {
  console.log(JSON.stringify({ msg: "Identifiants administrateur en attente de récupération : commande premier-acces (affichage unique)." }));
}
pruneAudit(db);
db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(new Date().toISOString());

const app = await buildApp(cfg, db);
await app.listen({ host: cfg.HOST, port: cfg.PORT });

for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.once(sig, async () => {
    await app.close();
    db.close();
    process.exit(0);
  });
}
