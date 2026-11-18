process.env.NODE_ENV ??= "development";
process.env.DATA_DIR ??= "../../data";
process.env.WEB_DIR ??= "../web/dist";
process.env.PUBLIC_ORIGIN ??= "http://localhost:5173";
process.env.SETUP_TOKEN ??= "dev-setup-token-dev-setup-token-0000";
process.env.UPDATER_TOKEN ??= "dev-updater-token-dev-updater-token-00";
process.env.UPDATER_URL ??= "http://127.0.0.1:8081";
process.env.HOST ??= "127.0.0.1";
await import("./index.js");
