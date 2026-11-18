import { z } from "zod";

export const Username = z.string().trim().min(3).max(64).regex(/^[a-zA-Z0-9._-]+$/);
// ASVS V2.1 : 12 caractères minimum, 128 maximum, pas de règle de composition.
export const Password = z.string().min(12).max(128);

export const SetupBody = z.object({ setupToken: z.string().min(16).max(256), username: Username, password: Password }).strict();
export const LoginBody = z.object({ username: Username, password: z.string().min(1).max(128) }).strict();

export const Role = z.enum(["admin", "user"]);
export type Role = z.infer<typeof Role>;

export const Me = z.object({ id: z.number().int(), username: z.string(), role: Role, csrfToken: z.string() });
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
