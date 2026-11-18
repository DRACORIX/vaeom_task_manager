import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { buildApp } from "./app.js";
import { pruneAudit } from "./audit.js";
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
