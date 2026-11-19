import type { AdminUserPage, AuditEntry, CreatedUser, CreateUserBody, InstanceSettings, Me, RegisterBody, Task, TaskInput, UpdateStatus } from "@vaeom/shared";

// Le jeton CSRF reste en mémoire (jamais en localStorage) ; le cookie de session est HttpOnly.
let csrf = "";
export const setCsrf = (t: string) => (csrf = t);

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, {
    method,
    credentials: "same-origin",
    headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(method !== "GET" ? { "x-csrf-token": csrf } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (r.status === 204) return undefined as T;
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, (data as { error?: string }).error ?? `Erreur ${r.status}`);
  return data as T;
}

export const api = {
  login: (b: { username: string; password: string }) => req<Me>("POST", "/api/auth/login", b),
  register: (b: RegisterBody) => req<Me>("POST", "/api/auth/register", b),
  registration: () => req<{ open: boolean }>("GET", "/api/auth/registration"),
  logout: () => req<void>("POST", "/api/auth/logout"),
  me: () => req<Me>("GET", "/api/auth/me"),
  changePassword: (b: { current: string; next: string }) => req<void>("POST", "/api/auth/password", b),
  tasks: () => req<Task[]>("GET", "/api/tasks"),
  createTask: (b: TaskInput) => req<Task>("POST", "/api/tasks", b),
  patchTask: (id: number, b: Partial<TaskInput>) => req<Task>("PATCH", `/api/tasks/${id}`, b),
  deleteTask: (id: number) => req<void>("DELETE", `/api/tasks/${id}`),
  version: () => req<{ version: string }>("GET", "/api/version"),
  updateStatus: () => req<UpdateStatus>("GET", "/api/admin/update"),
  updateCheck: () => req<UpdateStatus>("POST", "/api/admin/update/check"),
  updateApply: () => req<UpdateStatus>("POST", "/api/admin/update/apply"),
  audit: () => req<AuditEntry[]>("GET", "/api/admin/audit?limit=200"),
  users: (q: string, offset: number, limit: number) =>
    req<AdminUserPage>("GET", `/api/admin/users?${new URLSearchParams({ q, offset: String(offset), limit: String(limit) })}`),
  createUser: (b: CreateUserBody) => req<CreatedUser>("POST", "/api/admin/users", b),
  settings: () => req<InstanceSettings>("GET", "/api/admin/settings"),
  saveSettings: (b: InstanceSettings) => req<InstanceSettings>("PUT", "/api/admin/settings", b),
};
