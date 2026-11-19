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
export type InstanceSettings = { registrationOpen: boolean };

export const Role = z.enum(["admin", "user"]);
export type Role = z.infer<typeof Role>;

export const Me = z.object({ id: z.number().int(), username: z.string(), displayName: z.string(), role: Role, csrfToken: z.string() });
export type Me = z.infer<typeof Me>;

export const TaskStatus = z.enum(["a_faire", "en_cours", "fait"]);
export const TaskInput = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: z.string().max(5000).default(""),
    status: TaskStatus.default("a_faire"),
  })
  .strict();
export const TaskPatch = TaskInput.partial().strict();
export const Task = z.object({
  id: z.number().int(),
  title: z.string(),
  description: z.string(),
  status: TaskStatus,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Task = z.infer<typeof Task>;
export type TaskInput = z.input<typeof TaskInput>;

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
