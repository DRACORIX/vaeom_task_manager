import { z } from "zod";

export const Username = z.string().trim().min(3).max(64).regex(/^[a-zA-Z0-9._-]+$/);
// Politique de mot de passe (décision produit 2026-11-19, écart ASVS documenté dans docs/securite/EXCEPTIONS.md) :
// 12 à 128 caractères, au moins une minuscule, une majuscule, un chiffre et un symbole.
// Une seule source : le formulaire (indicateur en direct) et le serveur appliquent les mêmes règles.
export const PASSWORD_RULES = [
  { id: "longueur", label: "12 caractères minimum", test: (p: string) => [...p].length >= 12 },
  { id: "minuscule", label: "une minuscule", test: (p: string) => /\p{Ll}/u.test(p) },
  { id: "majuscule", label: "une majuscule", test: (p: string) => /\p{Lu}/u.test(p) },
  { id: "chiffre", label: "un chiffre", test: (p: string) => /\p{Nd}/u.test(p) },
  { id: "symbole", label: "un symbole", test: (p: string) => /[^\p{L}\p{Nd}\s]/u.test(p) },
] as const;
export const passwordChecks = (p: string) => PASSWORD_RULES.map((r) => ({ id: r.id, label: r.label, ok: r.test(p) }));
export const isStrongPassword = (p: string) => PASSWORD_RULES.every((r) => r.test(p));
export const Password = z
  .string()
  .max(128)
  .refine(isStrongPassword, "Mot de passe trop faible : 12 caractères, minuscule, majuscule, chiffre et symbole");

// Connexion par identifiant ou par adresse e-mail.
export const LoginBody = z.object({ username: z.string().trim().min(1).max(254), password: z.string().min(1).max(128) }).strict();

const Name = z.string().trim().min(1).max(60);
const Email = z
  .union([z.literal(""), z.email().max(254)])
  .optional()
  .transform((e) => (e ? e.toLowerCase() : null));
export const RegisterBody = z.object({ firstName: Name, lastName: Name, email: Email, password: Password }).strict();
export type RegisterBody = z.input<typeof RegisterBody>;
export const CreateUserBody = z.object({ firstName: Name, lastName: Name, email: Email }).strict();
export type CreateUserBody = z.input<typeof CreateUserBody>;

export const AdminUser = z.object({
  id: z.number().int(),
  username: z.string(),
  displayName: z.string(),
  email: z.string().nullable(),
  role: z.enum(["admin", "user"]),
  locked: z.boolean(),
  createdAt: z.string(),
});
export type AdminUser = z.infer<typeof AdminUser>;
export type AdminUserPage = { items: AdminUser[]; total: number };
export type CreatedUser = { user: AdminUser; password: string };
export type InstanceSettings = { registrationOpen: boolean; timezone: string };

export const Role = z.enum(["admin", "user"]);
export type Role = z.infer<typeof Role>;

export const Me = z.object({ id: z.number().int(), username: z.string(), displayName: z.string(), role: Role, csrfToken: z.string() });
export type Me = z.infer<typeof Me>;

export const TaskStatus = z.enum(["a_faire", "en_cours", "fait"]);
// ADR-005 : date civile (YYYY-MM-DD) et heures murales (HH:MM) dans le fuseau de l'instance ; le serveur stocke les instants en UTC.
export const CivilDate = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, "date AAAA-MM-JJ");
export const WallTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "heure HH:MM");
const taskFields = {
  title: z.string().trim().min(1).max(200),
  description: z.string().max(10000),
  status: TaskStatus,
  important: z.boolean(),
  date: CivilDate.nullable(),
  startTime: WallTime.nullable(),
  endTime: WallTime.nullable(),
  teamId: z.number().int().positive().nullable(),
};
type Timing = { date?: string | null; startTime?: string | null; endTime?: string | null };
/** Un créneau exige une date, un début et une fin, la fin après le début. Sans heure : tâche « journée ». */
export const validTiming = (t: Timing) => {
  if (!t.startTime && !t.endTime) return true;
  return !!t.date && !!t.startTime && !!t.endTime && t.endTime > t.startTime;
};
const TIMING_MSG = { message: "Créneau : date, début et fin requis, la fin après le début", path: ["endTime"] };
export const TaskInput = z
  .object({
    ...taskFields,
    description: taskFields.description.default(""),
    status: taskFields.status.default("a_faire"),
    important: taskFields.important.default(false),
    date: taskFields.date.default(null),
    startTime: taskFields.startTime.default(null),
    endTime: taskFields.endTime.default(null),
    teamId: taskFields.teamId.default(null),
  })
  .strict()
  .refine(validTiming, TIMING_MSG);
export const TaskPatch = z.object(taskFields).partial().strict();
export const Task = z.object({
  id: z.number().int(),
  title: z.string(),
  description: z.string(),
  status: TaskStatus,
  important: z.boolean(),
  date: z.string().nullable(),
  startTime: z.string().nullable(),
  endTime: z.string().nullable(),
  teamId: z.number().nullable(),
  ownerId: z.number(),
  ownerName: z.string(),
  canEdit: z.boolean(),
  canReschedule: z.boolean(),
  canDelete: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Task = z.infer<typeof Task>;
export type TaskInput = z.input<typeof TaskInput>;
export type TaskPatch = z.input<typeof TaskPatch>;

// ── Équipes (ADR-004) ───────────────────────────────────────────────
// Droits d'un membre sur le calendrier de son équipe, en masque de bits. Tout droit implique « voir ».
export const TEAM_PERMS = [
  { bit: 1, id: "voir", label: "Voir le calendrier" },
  { bit: 2, id: "ajouter", label: "Ajouter des tâches" },
  { bit: 4, id: "modifier", label: "Modifier" },
  { bit: 8, id: "replanifier", label: "Replanifier" },
  { bit: 16, id: "supprimer", label: "Supprimer" },
  { bit: 32, id: "gerer", label: "Gérer les membres" },
] as const;
export type TeamPermId = (typeof TEAM_PERMS)[number]["id"];
export const PERM = Object.fromEntries(TEAM_PERMS.map((p) => [p.id, p.bit])) as Record<TeamPermId, number>;
export const ALL_PERMS = 63;
/** Normalise : tout droit ajoute « voir » ; un responsable a tout. */
export const normalizePerms = (perms: number, role: "responsable" | "membre") => (role === "responsable" ? ALL_PERMS : perms === 0 ? 0 : perms | PERM.voir);
export const hasPerm = (perms: number, id: TeamPermId) => (perms & PERM[id]) === PERM[id];
export const TeamRole = z.enum(["responsable", "membre"]);
export const TeamInput = z.object({ name: z.string().trim().min(1).max(80), description: z.string().trim().max(500).default("") }).strict();
export const TeamPatch = z.object({ name: z.string().trim().min(1).max(80), description: z.string().trim().max(500) }).partial().strict();
export const MemberInput = z.object({ role: TeamRole, perms: z.number().int().min(0).max(ALL_PERMS) }).strict();
export type TeamSummary = { id: number; name: string; description: string; members: number; managers: string[] };
export type TeamMember = { userId: number; username: string; displayName: string; role: "responsable" | "membre"; perms: number };
export type TeamDetail = TeamSummary & { list: TeamMember[] };
export type MyTeam = { id: number; name: string; role: "responsable" | "membre"; perms: number };

// ── Jours fériés ────────────────────────────────────────────────────
export const HolidayConfig = z
  .object({
    country: z.enum(["FR", "aucun"]),
    alsaceMoselle: z.boolean(),
    disabled: z.array(z.string().max(40)).max(20),
    custom: z.array(z.object({ date: CivilDate, label: z.string().trim().min(1).max(80) }).strict()).max(200),
  })
  .strict();
export type HolidayConfig = z.infer<typeof HolidayConfig>;
export const DEFAULT_HOLIDAYS: HolidayConfig = { country: "FR", alsaceMoselle: false, disabled: [], custom: [] };
export type Holiday = { date: string; id: string; label: string; custom?: boolean };

const isoDate = (d: Date) => d.toISOString().slice(0, 10);
const plusDays = (d: Date, n: number) => new Date(d.getTime() + n * 864e5);
/** Dimanche de Pâques, calendrier grégorien (algorithme de Meeus/Jones/Butcher). */
export function easter(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}
/** Jours fériés légaux d'une année (France métropolitaine, option Alsace-Moselle). */
export function legalHolidays(year: number, cfg: Pick<HolidayConfig, "country" | "alsaceMoselle">): Holiday[] {
  if (cfg.country !== "FR") return [];
  const p = easter(year);
  const fixed = (m: number, d: number) => isoDate(new Date(Date.UTC(year, m - 1, d)));
  const list: Holiday[] = [
    { date: fixed(1, 1), id: "jour-de-l-an", label: "Jour de l'an" },
    { date: isoDate(plusDays(p, 1)), id: "lundi-de-paques", label: "Lundi de Pâques" },
    { date: fixed(5, 1), id: "fete-du-travail", label: "Fête du Travail" },
    { date: fixed(5, 8), id: "victoire-1945", label: "Victoire 1945" },
    { date: isoDate(plusDays(p, 39)), id: "ascension", label: "Ascension" },
    { date: isoDate(plusDays(p, 50)), id: "lundi-de-pentecote", label: "Lundi de Pentecôte" },
    { date: fixed(7, 14), id: "fete-nationale", label: "Fête nationale" },
    { date: fixed(8, 15), id: "assomption", label: "Assomption" },
    { date: fixed(11, 1), id: "toussaint", label: "Toussaint" },
    { date: fixed(11, 11), id: "armistice-1918", label: "Armistice 1918" },
    { date: fixed(12, 25), id: "noel", label: "Noël" },
  ];
  if (cfg.alsaceMoselle) {
    list.push(
      { date: isoDate(plusDays(p, -2)), id: "vendredi-saint", label: "Vendredi saint" },
      { date: fixed(12, 26), id: "saint-etienne", label: "Saint-Étienne" },
    );
  }
  return list.sort((x, y) => x.date.localeCompare(y.date));
}
/** Jours fériés entre deux dates civiles incluses : légaux actifs + jours personnalisés. */
export function holidaysBetween(from: string, to: string, cfg: HolidayConfig): Holiday[] {
  const out: Holiday[] = [];
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
    for (const h of legalHolidays(y, cfg)) if (!cfg.disabled.includes(h.id) && h.date >= from && h.date <= to) out.push(h);
  }
  for (const c of cfg.custom) if (c.date >= from && c.date <= to) out.push({ date: c.date, id: `perso-${c.date}`, label: c.label, custom: true });
  return out.sort((x, y) => x.date.localeCompare(y.date));
}

export const UpdatePhase = z.enum([
  "idle", "checking", "available", "pulling", "verifying", "applying", "healthcheck", "done", "rolled_back", "error",
]);
export const UpdateStatus = z.object({
  current: z.string(),
  latest: z.string().nullable(),
  available: z.boolean(),
  phase: UpdatePhase,
  message: z.string(),
  checkedAt: z.string().nullable(),
  autoUpdate: z.boolean(),
  history: z.array(z.object({ at: z.string(), from: z.string(), to: z.string(), result: z.enum(["ok", "rolled_back", "error"]) })),
});
export type UpdateStatus = z.infer<typeof UpdateStatus>;

export const AuditEntry = z.object({
  id: z.number().int(),
  at: z.string(),
  actor: z.string().nullable(),
  action: z.string(),
  ip: z.string().nullable(),
  detail: z.string(),
});
export type AuditEntry = z.infer<typeof AuditEntry>;
