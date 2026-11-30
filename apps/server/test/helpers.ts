import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { openDb } from "../src/db.js";
import { migrate } from "../src/migrations.js";

export const ORIGIN = "https://vaeom.test";
const dbOf = new WeakMap<object, import("../src/db.js").Db>();

export async function makeApp(over: Record<string, string> = {}, before?: (app: Awaited<ReturnType<typeof buildApp>>) => void) {
  const cfg = loadConfig({
    NODE_ENV: "test", PUBLIC_ORIGIN: ORIGIN, UPDATER_TOKEN: "u".repeat(40),
    UPDATER_URL: "http://127.0.0.1:9", WEB_DIR: "/nonexistent", APP_VERSION: "1.0.0", ...over,
  });
  const db = openDb(":memory:");
  migrate(db, { dataDir: null, appVersion: cfg.APP_VERSION });
  const app = await buildApp(cfg, db);
  dbOf.set(app, db);
  before?.(app);
  await app.ready();
  return { app, db, cfg };
}

type App = Awaited<ReturnType<typeof makeApp>>["app"];
export type Session = { cookie: string; csrf: string };

export function cookieOf(res: { headers: Record<string, unknown> }): string {
  const sc = res.headers["set-cookie"];
  const first = (Array.isArray(sc) ? sc[0] : sc) as string;
  return first.split(";")[0]!;
}

// Admin créé comme au premier démarrage (base directe), puis connecté.
export async function setupAdmin(app: App, username = "admin", password = "motdepasse-solide-1"): Promise<Session> {
  return createUser(app, dbOf.get(app)!, username, password, "admin");
}

export async function createUser(app: App, db: import("../src/db.js").Db, username: string, password = "motdepasse-solide-2", role = "user") {
  const { hashPassword } = await import("../src/passwords.js");
  db.prepare("INSERT INTO users(username,password_hash,role,created_at) VALUES(?,?,?,?)").run(username, await hashPassword(password), role, new Date().toISOString());
  const r = await app.inject({ method: "POST", url: "/api/auth/login", headers: { origin: ORIGIN }, payload: { username, password } });
  return { cookie: cookieOf(r), csrf: r.json().csrfToken } as Session;
}

/** En-têtes d'une page à jour : cookie, CSRF, origine, version du serveur chargée (1.0.0 par défaut, voir makeApp). */
export const auth = (s: Session, extra: Record<string, string> = {}) => ({ cookie: s.cookie, "x-csrf-token": s.csrf, origin: ORIGIN, "x-vaeom-version": "1.0.0", ...extra });
