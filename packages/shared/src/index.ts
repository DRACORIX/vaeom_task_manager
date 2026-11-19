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

// ── Étiquettes ──────────────────────────────────────────────────────
export const LABEL_ICONS = [
  "tag", "star", "flag", "briefcase", "phone", "mail", "users", "file-text", "scale", "landmark",
  "calculator", "code", "wrench", "truck", "heart", "graduation-cap", "plane", "coffee", "bookmark", "zap",
] as const;
export const LABEL_PATTERNS = [
  { id: "plein", label: "Plein" },
  { id: "hachures", label: "Hachures" },
  { id: "points", label: "Points" },
  { id: "quadrillage", label: "Quadrillage" },
  { id: "rayures", label: "Rayures" },
  { id: "contour", label: "Contour" },
] as const;
export const HexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "couleur #RRGGBB");
export const LabelInput = z
  .object({
    name: z.string().trim().min(1).max(40),
    color: HexColor,
    icon: z.enum(LABEL_ICONS),
    pattern: z.enum(LABEL_PATTERNS.map((p) => p.id) as [string, ...string[]]),
  })
  .strict();
export type Label = { id: number; name: string; color: string; icon: (typeof LABEL_ICONS)[number]; pattern: (typeof LABEL_PATTERNS)[number]["id"] };

// ── Rappels ─────────────────────────────────────────────────────────
export const Urgency = z.enum(["info", "normal", "urgent"]);
export const ReminderInput = z
  .object({
    anchor: z.enum(["debut", "echeance"]),
    offsetMinutes: z.number().int().min(0).max(525600), // jusqu'à 1 an avant
    urgency: Urgency,
  })
  .strict();
export type ReminderInput = z.infer<typeof ReminderInput>;
export type Reminder = ReminderInput & { id: number; fireAt: string | null; dismissed: boolean };
export type DueReminder = { id: number; taskId: number; title: string; urgency: z.infer<typeof Urgency>; fireAt: string; anchor: "debut" | "echeance"; offsetMinutes: number };
export const REMINDER_PRESETS = [
  { label: "À l'heure", minutes: 0 },
  { label: "15 min avant", minutes: 15 },
  { label: "1 h avant", minutes: 60 },
  { label: "1 jour avant", minutes: 1440 },
  { label: "2 jours avant", minutes: 2880 },
  { label: "1 semaine avant", minutes: 10080 },
  { label: "2 semaines avant", minutes: 20160 },
  { label: "1 mois avant", minutes: 43200 },
] as const;

// ── Tâches ──────────────────────────────────────────────────────────
const taskFields = {
  title: z.string().trim().min(1).max(200),
  description: z.string().max(10000),
  status: TaskStatus,
  important: z.boolean(),
  date: CivilDate.nullable(), // jour prévu
  startTime: WallTime.nullable(),
  endTime: WallTime.nullable(),
  deadlineDate: CivilDate.nullable(), // échéance (jour)
  deadlineTime: WallTime.nullable(), // échéance (heure, facultative)
  estimateMinutes: z.number().int().min(5).max(10080).nullable(), // durée estimée : 5 min à 1 semaine
  teamId: z.number().int().positive().nullable(),
  labelIds: z.array(z.number().int().positive()).max(10),
  reminders: z.array(ReminderInput).max(5),
};
type Timing = { date?: string | null; startTime?: string | null; endTime?: string | null; deadlineDate?: string | null; deadlineTime?: string | null };
/**
 * Règles de cohérence (messages clairs côté formulaire et serveur) :
 * - une heure exige une date ; la fin exige un début et doit être après lui (même journée) ;
 * - une heure d'échéance exige un jour d'échéance.
 * Un début sans fin est accepté : la fin vaut début + durée estimée (ou 30 min).
 */
export function timingProblem(t: Timing): string | null {
  if ((t.startTime || t.endTime) && !t.date) return "Une heure demande une date";
  if (t.endTime && !t.startTime) return "Indiquez l'heure de début";
  if (t.startTime && t.endTime && t.endTime <= t.startTime) return "La fin doit être après le début";
  if (t.deadlineTime && !t.deadlineDate) return "Une heure d'échéance demande un jour d'échéance";
  return null;
}
export const validTiming = (t: Timing) => timingProblem(t) === null;
const refineTiming = (t: Timing, ctx: z.RefinementCtx) => {
  const p = timingProblem(t);
  if (p) ctx.addIssue({ code: "custom", message: p, path: ["endTime"] });
};
export const TaskInput = z
  .object({
    ...taskFields,
    description: taskFields.description.default(""),
    status: taskFields.status.default("a_faire"),
    important: taskFields.important.default(false),
    date: taskFields.date.default(null),
    startTime: taskFields.startTime.default(null),
    endTime: taskFields.endTime.default(null),
    deadlineDate: taskFields.deadlineDate.default(null),
    deadlineTime: taskFields.deadlineTime.default(null),
    estimateMinutes: taskFields.estimateMinutes.default(null),
    teamId: taskFields.teamId.default(null),
    labelIds: taskFields.labelIds.default([]),
    reminders: taskFields.reminders.default([]),
  })
  .strict()
  .superRefine(refineTiming);
export const TaskPatch = z.object(taskFields).partial().strict();
export type Task = {
  id: number;
  title: string;
  description: string;
  status: z.infer<typeof TaskStatus>;
  important: boolean;
  date: string | null;
  startTime: string | null;
  endTime: string | null;
  deadlineDate: string | null;
  deadlineTime: string | null;
  estimateMinutes: number | null;
  teamId: number | null;
  ownerId: number;
  ownerName: string;
  labels: Label[];
  reminders: Reminder[]; // les miens uniquement
  canEdit: boolean;
  canReschedule: boolean;
  canDelete: boolean;
  createdAt: string;
  updatedAt: string;
};
export type TaskInput = z.input<typeof TaskInput>;
export type TaskPatch = z.input<typeof TaskPatch>;
export const formatDuration = (m: number) => (m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}` : `${m / 60} h`);

// ── Profil ──────────────────────────────────────────────────────────
export const ProfileInput = z
  .object({
    firstName: z.string().trim().min(1).max(60),
    lastName: z.string().trim().min(1).max(60),
    email: z.union([z.literal(""), z.email().max(254)]).transform((e) => (e ? e.toLowerCase() : null)),
  })
  .strict();
export type Profile = { firstName: string; lastName: string; email: string | null; username: string };

// ── Support ─────────────────────────────────────────────────────────
export const TICKET_CATEGORIES = [
  { id: "question", label: "Question" },
  { id: "probleme", label: "Problème" },
  { id: "idee", label: "Idée d'amélioration" },
  { id: "compte", label: "Mon compte" },
] as const;
export const TicketStatus = z.enum(["ouvert", "en_cours", "resolu"]);
export const TicketInput = z
  .object({
    subject: z.string().trim().min(3).max(120),
    category: z.enum(["question", "probleme", "idee", "compte"]),
    body: z.string().trim().min(1).max(5000),
  })
  .strict();
export type TicketSummary = { id: number; subject: string; category: string; status: z.infer<typeof TicketStatus>; author: string; createdAt: string; updatedAt: string; messages: number };
export type TicketDetail = TicketSummary & { thread: { id: number; author: string; staff: boolean; body: string; createdAt: string }[] };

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
