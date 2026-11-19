import { DEFAULT_HOLIDAYS, type HolidayConfig, HolidayConfig as HolidaySchema } from "@vaeom/shared";
import type { Db } from "./db.js";

export const getSetting = (db: Db, key: string) => (db.prepare("SELECT value FROM settings WHERE key=?").get(key) as { value: string } | undefined)?.value;
export const setSetting = (db: Db, key: string, value: string) =>
  db.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, value);

export const timezone = (db: Db) => getSetting(db, "timezone") ?? "Europe/Paris";

export function holidayConfig(db: Db): HolidayConfig {
  const raw = getSetting(db, "jours_feries");
  if (!raw) return DEFAULT_HOLIDAYS;
  const r = HolidaySchema.safeParse(JSON.parse(raw));
  return r.success ? r.data : DEFAULT_HOLIDAYS;
}
