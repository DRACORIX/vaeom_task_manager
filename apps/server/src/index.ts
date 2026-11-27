import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildApp } from "./app.js";
import { startArchiveSweeper } from "./archive.js";
import { pruneAudit } from "./audit.js";
import { FIRST_ACCESS_FILE, ensureAdmin, resetAdmin, resetUserPassword, takeFirstAccess } from "./bootstrap.js";
import { loadConfig } from "./config.js";
import { openDb } from "./db.js";
import { openJournal } from "./journal.js";
import { DowngradeError, IntegrityError, migrate } from "./migrations.js";
import { restoreIfRequested } from "./restore.js";
import { startSeriesSweeper } from "./recurrence.js";

const cfg = loadConfig();
mkdirSync(cfg.DATA_DIR, { recursive: true, mode: 0o700 });
// Commandes console (serveur) : vaeom <commande>, qui lance server.mjs avec la configuration du service.
const cmd = process.argv[2];
// Retour arrière demandé par l'updater : remettre la sauvegarde d'avant migration AVANT d'ouvrir la base (jamais bloquant).
// Uniquement au démarrage du service web : une commande console (premier-acces, reset-admin, reset-mdp…) ne restaure jamais.
if (!cmd) {
  const restore = restoreIfRequested({ requestFile: cfg.RESTORE_REQUEST_FILE, dataDir: cfg.DATA_DIR, appVersion: cfg.APP_VERSION });
  if (restore.status === "restauree") console.log(JSON.stringify({ msg: "base restaurée", detail: restore.detail }));
  else if (restore.status === "ignoree") console.warn(JSON.stringify({ msg: "restauration de la base non effectuée", detail: restore.detail }));
}
const db = openDb(join(cfg.DATA_DIR, "vaeom.db"));

try {
  const r = migrate(db, { dataDir: cfg.DATA_DIR, appVersion: cfg.APP_VERSION });
  if (r.applied.length) console.log(JSON.stringify({ msg: "migrations appliquées", ids: r.applied, backup: r.backup }));
} catch (e) {
  console.error(JSON.stringify({ msg: e instanceof Error ? e.message : String(e) }));
  // Code 3 (RestartPreventExitStatus=3) : base trop récente ou endommagée, redémarrer n'y changerait rien.
  process.exit(e instanceof DowngradeError || e instanceof IntegrityError ? 3 : 1);
}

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

// Journal des requêtes : base séparée dans DATA_DIR (même compte, mêmes droits), jamais bloquante au démarrage.
const journal = openJournal(join(cfg.DATA_DIR, "journal.db"), { days: cfg.JOURNAL_RETENTION_DAYS, maxRows: cfg.JOURNAL_MAX_ROWS, maxBytes: cfg.JOURNAL_MAX_MB * 1024 * 1024 });
const app = await buildApp(cfg, db, journal);
await app.listen({ host: cfg.HOST, port: cfg.PORT });
// Archivage des tâches terminées : un passage global par minute, par lots bornés (aucune boucle par personne).
const stopArchives = startArchiveSweeper(db, (e) => app.log.error({ err: e }, "archivage des tâches en échec"));
// Tâches récurrentes : occurrences prolongées sur l'horizon glissant, au démarrage puis toutes les heures, par lots bornés.
const stopSeries = startSeriesSweeper(db, (e) => app.log.error({ err: e }, "prolongation des tâches récurrentes en échec"));

for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.once(sig, async () => {
    stopArchives();
    stopSeries();
    await app.close();
    db.close();
    process.exit(0);
  });
}
