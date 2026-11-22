process.env.NODE_ENV ??= "development";
process.env.DATA_DIR ??= "../../data";
process.env.WEB_DIR ??= "../web/dist";
process.env.PUBLIC_ORIGIN ??= "http://localhost:5173";
process.env.UPDATER_TOKEN ??= "dev-updater-token-dev-updater-token-00";
process.env.UPDATER_URL ??= "http://127.0.0.1:8081";
process.env.HOST ??= "127.0.0.1";
// Version de dev (nom des sauvegardes de migration, journal) : celle du package.json, si le lanceur l'a indiqué.
if (!process.env.APP_VERSION && process.env.DEV_VERSION_FILE) {
  const { readFileSync } = await import("node:fs");
  process.env.APP_VERSION = `${(JSON.parse(readFileSync(process.env.DEV_VERSION_FILE, "utf8")) as { version: string }).version}-dev`;
}
await import("./index.js");
