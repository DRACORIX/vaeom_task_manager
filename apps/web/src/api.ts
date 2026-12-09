import type {
  ArchivePage, NotificationList, Person, Absence, AbsenceInput, AdminUser, AssignInput, WeekSummary, CalendarShare, Shares, AdminUserPage, DeleteUserBody, DeletionImpact, InvitationInput, TeamInvitation, AuditEntry, JournalEvent, JournalPage, JournalRequest, LabelInput, Preferences, PreferencesPatch, DueReminder, Label, Profile, TicketDetail, TicketSummary, CreatedUser, CreateUserBody, Holiday, HolidayConfig, InstanceSettings, Me, MyTeam, RegisterBody, Task, TaskInput, TaskPatch,
  TeamDetail, TeamSummary, UpdateStatus, CertificatEtat, CertificatAnalyse, CertificatAnalyseAd, CertNoms, SeriesEdit, SeriesInfo, SeriesPreview, SeriesPreviewInput,
  TaskFilter, TaskFilterInput, TaskFilterPatch, TaskSortId,
} from "@vaeom/shared";

const qs = (o: Record<string, string | number | undefined>) =>
  new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)])).toString();

// Le jeton CSRF reste en mémoire (jamais en localStorage) ; le cookie de session est HttpOnly.
let csrf = "";
export const setCsrf = (t: string) => (csrf = t);

// Appelé quand le serveur répond 401 hors connexion : la session a expiré (inactivité ou durée maximale).
let unauthorized: () => void = () => {};
export const onUnauthorized = (cb: () => void) => {
  unauthorized = cb;
  return () => { unauthorized = () => {}; };
};
/** Même traitement qu'une réponse 401 de l'API (flux temps réel refusé pour session expirée : lib/live.ts). */
export const signalUnauthorized = () => unauthorized();

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/**
 * Version du serveur au chargement de la page (lib/live.ts), envoyée avec chaque écriture (en-tête x-vaeom-version) :
 * un onglet resté sur l'ancienne interface après une mise à jour est refusé là où il pourrait perdre une donnée qu'il ne
 * connaît pas (droits d'équipe : un droit ajouté par la nouvelle version).
 */
let pageVersion: string | null = null;
export function setPageVersion(v: string | null) {
  pageVersion = v;
}

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, {
    method,
    credentials: "same-origin",
    headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(method !== "GET" ? { "x-csrf-token": csrf, ...(pageVersion ? { "x-vaeom-version": pageVersion } : {}) } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (r.status === 204) return undefined as T;
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && !url.startsWith("/api/auth/")) unauthorized();
  if (!r.ok) throw new ApiError(r.status, (data as { error?: string }).error ?? `Erreur ${r.status}`);
  return data as T;
}

/**
 * Liste des tâches (vue=liste) : tri, filtre enregistré, chaque occurrence ; calculés par le serveur. `ignorer` : critères
 * du filtre retirés pour cette fois (jetons séparés par des virgules, liste fermée vérifiée par le serveur).
 */
export type ListParams = { vue?: "liste"; tri?: TaskSortId; sens?: "asc" | "desc"; filtre?: number; occurrences?: 1; ignorer?: string };
type TaskRange = { from?: string; to?: string; team?: number; owner?: number; ouvertes?: 1 } & ListParams;
/**
 * Liste de tâches. Sur une période (ou « ouvertes ») : une requête. Sinon le serveur sert des pages (en-tête
 * x-vaeom-suite: 1 tant qu'il en reste) : elles sont lues l'une après l'autre, 40 au plus (20 000 tâches).
 */
async function taskList(range: TaskRange): Promise<Task[]> {
  if ((range.from && range.to) || range.ouvertes) return req<Task[]>("GET", `/api/tasks?${qs(range)}`);
  const all: Task[] = [];
  for (let page = 0; page < 40; page++) {
    const r = await fetch(`/api/tasks?${qs({ ...range, page })}`, { method: "GET", credentials: "same-origin", headers: {} });
    const data: unknown = await r.json().catch(() => ({}));
    if (r.status === 401) unauthorized();
    if (!r.ok) throw new ApiError(r.status, (data as { error?: string }).error ?? `Erreur ${r.status}`);
    if (!Array.isArray(data)) throw new ApiError(r.status, "Réponse inattendue du serveur");
    all.push(...(data as Task[]));
    if (r.headers.get("x-vaeom-suite") !== "1") break;
  }
  return all;
}

/** Une page d'occurrences d'une série (dépliage d'une ligne de série) ; `more` : une page suivante existe. */
async function seriesPage(range: { team?: number; owner?: number; filtre?: number; ignorer?: string }, serie: number, page: number): Promise<{ items: Task[]; more: boolean }> {
  const r = await fetch(`/api/tasks?${qs({ ...range, serie, page })}`, { method: "GET", credentials: "same-origin", headers: {} });
  const data: unknown = await r.json().catch(() => ({}));
  if (r.status === 401) unauthorized();
  if (!r.ok) throw new ApiError(r.status, (data as { error?: string }).error ?? `Erreur ${r.status}`);
  if (!Array.isArray(data)) throw new ApiError(r.status, "Réponse inattendue du serveur");
  return { items: data as Task[], more: r.headers.get("x-vaeom-suite") === "1" };
}

/** Téléchargement d'un fichier produit par le serveur (export CSV) : contenu brut et nom proposé par le serveur. */
async function reqFile(url: string): Promise<{ blob: Blob; disposition: string | null }> {
  const r = await fetch(url, { method: "GET", credentials: "same-origin" });
  if (r.status === 401) unauthorized();
  if (!r.ok) {
    const data = await r.json().catch(() => ({}));
    throw new ApiError(r.status, (data as { error?: string }).error ?? `Erreur ${r.status}`);
  }
  return { blob: await r.blob(), disposition: r.headers.get("content-disposition") };
}

/** Connexion, première étape : session ouverte (Me), ou code de double authentification attendu. */
export type LoginStep = { totpRequired: true; ticket: string };
export const needsCode = (r: Me | LoginStep): r is LoginStep => "totpRequired" in r;
/** Session ouverte du compte (page Compte, « Sessions actives »). */
export type SessionInfo = { ref: string; current: boolean; ip: string | null; userAgent: string; createdAt: string; lastSeenAt: string; expiresAt: string };
export type AccountSecurity = { totp: boolean; recoveryLeft: number };

export const api = {
  login: (b: { username: string; password: string }) => req<Me | LoginStep>("POST", "/api/auth/login", b),
  loginCode: (b: { ticket: string; code: string }) => req<Me>("POST", "/api/auth/login/code", b),
  register: (b: RegisterBody) => req<Me>("POST", "/api/auth/register", b),
  registration: () => req<{ open: boolean; firstAccess: boolean }>("GET", "/api/auth/registration"),
  logout: () => req<void>("POST", "/api/auth/logout"),
  me: () => req<Me>("GET", "/api/auth/me"),
  person: () => req<Person>("GET", "/api/auth/personne"),
  uploadAvatar: (data: string) => req<Person>("PUT", "/api/auth/avatar", { data }),
  deleteAvatar: () => req<void>("DELETE", "/api/auth/avatar"),
  /** Nouvelle session émise par le serveur : le jeton CSRF rendu remplace l'ancien (setCsrf). */
  changePassword: (b: { current: string; next: string }) => req<{ csrfToken: string }>("POST", "/api/auth/password", b),
  sessions: () => req<SessionInfo[]>("GET", "/api/auth/sessions"),
  closeSession: (ref: string) => req<void>("DELETE", `/api/auth/sessions/${encodeURIComponent(ref)}`),
  closeOtherSessions: () => req<{ closed: number }>("POST", "/api/auth/sessions/fermer-autres"),
  accountSecurity: () => req<AccountSecurity>("GET", "/api/auth/securite"),
  totpPrepare: (password: string) => req<{ secret: string; uri: string }>("POST", "/api/auth/totp/preparer", { password }),
  totpEnable: (code: string) => req<{ recoveryCodes: string[] }>("POST", "/api/auth/totp/activer", { code }),
  totpDisable: (b: { password: string; code: string }) => req<void>("POST", "/api/auth/totp/desactiver", b),
  totpNewCodes: (b: { password: string; code: string }) => req<{ recoveryCodes: string[] }>("POST", "/api/auth/totp/codes-secours", b),
  tasks: (range: TaskRange = {}) => taskList(range),
  /** Une tâche, description complète (les listes n'en donnent qu'un extrait). */
  task: (id: number) => req<Task>("GET", `/api/tasks/${id}`),
  createTask: (b: TaskInput) => req<Task>("POST", "/api/tasks", b),
  patchTask: (id: number, b: TaskPatch) => req<Task>("PATCH", `/api/tasks/${id}`, b),
  /** Cocher / décocher un élément de la liste de contrôle (droit « cocher » revérifié par le serveur). */
  checkItem: (id: number, itemId: number, done: boolean) => req<unknown>("PATCH", `/api/tasks/${id}/checklist/${itemId}`, { done }),
  assign: (id: number, b: AssignInput) => req<Task>("POST", `/api/tasks/${id}/attribution`, b),
  toDecide: () => req<Task[]>("GET", "/api/tasks/a-decider"),
  weekSummary: () => req<WeekSummary>("GET", "/api/tasks/semaine"),
  deleteTask: (id: number) => req<void>("DELETE", `/api/tasks/${id}`),
  // Archives (tâches terminées archivées par le serveur) : calendrier personnel ou d'une équipe, page suivante par curseur.
  archives: (o: { team?: number; avant?: string } = {}) => req<ArchivePage>("GET", `/api/tasks/archives?${qs(o)}`),
  // Tâches récurrentes (ADR-009) : aperçu d'une règle, série d'une occurrence, « et les suivantes », supprimer les suivantes, arrêter.
  seriesPreview: (b: SeriesPreviewInput) => req<SeriesPreview>("POST", "/api/series/apercu", b),
  series: (id: number) => req<SeriesInfo>("GET", `/api/series/${id}`),
  editSeries: (id: number, b: SeriesEdit) => req<{ seriesId: number; removed: number; created: number; first: number | null }>("PUT", `/api/series/${id}/suivantes`, b),
  deleteSeriesFrom: (id: number, taskId: number) => req<void>("DELETE", `/api/series/${id}/occurrences/${taskId}`),
  stopSeries: (id: number) => req<void>("POST", `/api/series/${id}/arreter`),
  restoreTask: (id: number) => req<Task>("POST", `/api/tasks/${id}/restaurer`),
  /** Annuler le dernier déplacement (jour, heure) fait par soi : le serveur remet créneau et attributions tels qu'avant. */
  undoMove: (id: number) => req<Task>("POST", `/api/tasks/${id}/annuler-deplacement`),
  // Archivage manuel (si `canArchive`, décidé par le serveur) : la tâche quitte les listes, « Restaurer » l'y remet.
  archiveTask: (id: number) => req<Task>("POST", `/api/tasks/${id}/archiver`),
  version: () => req<{ version: string }>("GET", "/api/version"),
  updateStatus: () => req<UpdateStatus>("GET", "/api/admin/update"),
  updateCheck: () => req<UpdateStatus>("POST", "/api/admin/update/check"),
  updateApply: () => req<UpdateStatus>("POST", "/api/admin/update/apply"),
  // Certificat HTTPS (ADR-008) : aperçu sans écriture, puis dépôt ; l'installation est faite par le composant root.
  certificate: () => req<CertificatEtat>("GET", "/api/admin/certificat"),
  analyseCertificate: (b: { certificat: string; chaine?: string; cle: string }) => req<CertificatAnalyse>("POST", "/api/admin/certificat/analyse", b),
  depositCertificate: (b: { certificat: string; chaine?: string; cle: string; confirmeEmetteur: boolean; confirmeBascule: boolean }) => req<CertificatEtat>("POST", "/api/admin/certificat", b),
  // ADR-010 : mode local, demande à l'AD CS (la clé reste sur le serveur), dépôt du fichier rendu, autorités de l'entreprise.
  certificateLocal: () => req<CertificatEtat>("POST", "/api/admin/certificat/interne", { confirmeBascule: true }),
  checkAdNames: (b: { cn: string; san: string[] }) => req<CertNoms>("POST", "/api/admin/certificat/demande-ad/verifier", b),
  createAdRequest: (b: { cn: string; san: string[]; algo: "rsa3072" | "rsa2048" }) => req<CertificatEtat>("POST", "/api/admin/certificat/demande-ad", b),
  cancelAdRequest: () => req<CertificatEtat>("DELETE", "/api/admin/certificat/demande-ad", { confirmeAnnulation: true }),
  downloadAdRequest: () => reqFile("/api/admin/certificat/demande-ad.csr"),
  analyseAdFile: (fichier: string) => req<CertificatAnalyseAd>("POST", "/api/admin/certificat/ad/analyse", { fichier }),
  depositAdFile: (b: { fichier: string; confirmeEmetteur: boolean; confirmeBascule: boolean }) => req<CertificatEtat>("POST", "/api/admin/certificat/ad", { ...b, confirmeInstallation: true }),
  addAuthority: (b: { fichier: string; empreinte: string }) => req<CertificatEtat>("POST", "/api/admin/certificat/autorites", { ...b, confirmeAutorite: true }),
  removeAuthority: (empreinte: string) => req<CertificatEtat>("DELETE", `/api/admin/certificat/autorites/${empreinte.replaceAll(":", "")}`, { confirmeAutorite: true }),
  downloadAuthority: (empreinte: string) => reqFile(`/api/admin/certificat/autorites/${empreinte.replaceAll(":", "")}/fichier`),
  audit: () => req<AuditEntry[]>("GET", "/api/admin/audit?limit=200"),
  // Journal complet (journal.db) : filtres validés par le serveur ; `avant` = curseur de la page suivante.
  journalRequests: (f: Record<string, string | number | undefined>) => req<JournalPage<JournalRequest>>("GET", `/api/admin/journal/requetes?${qs(f)}`),
  journalEvents: (f: Record<string, string | number | undefined>) => req<JournalPage<JournalEvent>>("GET", `/api/admin/journal/evenements?${qs(f)}`),
  // Export CSV (administrateur seulement) : mêmes filtres ; volume et durée bornés par le serveur (413 au-delà du plafond).
  journalExport: (f: Record<string, string | number | undefined>) => reqFile(`/api/admin/journal/export?${qs(f)}`),
  users: (q: string, offset: number, limit: number) =>
    req<AdminUserPage>("GET", `/api/admin/users?${new URLSearchParams({ q, offset: String(offset), limit: String(limit) })}`),
  createUser: (b: CreateUserBody) => req<CreatedUser>("POST", "/api/admin/users", b),
  settings: () => req<InstanceSettings>("GET", "/api/admin/settings"),
  saveSettings: (b: { registrationOpen: boolean }) => req<InstanceSettings>("PUT", "/api/admin/settings", b),
  saveTimezone: (timezone: string) => req<{ timezone: string }>("PUT", "/api/admin/timezone", { timezone }),
  calendarContext: () => req<{ timezone: string; today: string; now: string }>("GET", "/api/calendar/context"),
  holidays: (from: string, to: string) => req<Holiday[]>("GET", `/api/calendar/holidays?${qs({ from, to })}`),
  holidayConfig: () => req<{ config: HolidayConfig; catalog: Holiday[] }>("GET", "/api/admin/holidays"),
  saveHolidayConfig: (c: HolidayConfig) => req<{ config: HolidayConfig }>("PUT", "/api/admin/holidays", c),
  teams: () => req<TeamSummary[]>("GET", "/api/admin/teams"),
  myTeams: () => req<MyTeam[]>("GET", "/api/teams/mine"),
  seriesOccurrences: seriesPage,
  taskFilters: () => req<TaskFilter[]>("GET", "/api/task-filters"),
  createTaskFilter: (b: TaskFilterInput) => req<TaskFilter>("POST", "/api/task-filters", b),
  patchTaskFilter: (id: number, b: TaskFilterPatch) => req<TaskFilter>("PATCH", `/api/task-filters/${id}`, b),
  deleteTaskFilter: (id: number) => req<void>("DELETE", `/api/task-filters/${id}`),
  team: (id: number) => req<TeamDetail>("GET", `/api/teams/${id}`),
  createTeam: (b: { name: string; description?: string }) => req<TeamDetail>("POST", "/api/admin/teams", b),
  patchTeam: (id: number, b: { name?: string; description?: string }) => req<TeamDetail>("PATCH", `/api/admin/teams/${id}`, b),
  deleteTeam: (id: number) => req<void>("DELETE", `/api/admin/teams/${id}`),
  setMember: (teamId: number, userId: number, b: { role: "responsable" | "membre"; perms: number }) =>
    req<TeamDetail>("PUT", `/api/teams/${teamId}/members/${userId}`, { role: b.role, perms: b.perms }),
  removeMember: (teamId: number, userId: number) => req<TeamDetail>("DELETE", `/api/teams/${teamId}/members/${userId}`),
  teamInvitations: (teamId: number) => req<TeamInvitation[]>("GET", `/api/teams/${teamId}/invitations`),
  invite: (teamId: number, b: InvitationInput) => req<TeamInvitation>("POST", `/api/teams/${teamId}/invitations`, b),
  revokeInvitation: (teamId: number, id: number) => req<void>("DELETE", `/api/teams/${teamId}/invitations/${id}`),
  myInvitations: () => req<TeamInvitation[]>("GET", "/api/invitations/mine"),
  answerInvitation: (id: number, answer: "accepter" | "refuser") => req<void>("POST", `/api/invitations/${id}/${answer}`),
  userAction: (id: number, action: "desactiver" | "reactiver" | "deverrouiller") => req<AdminUser>("POST", `/api/admin/users/${id}/${action}`),
  setRole: (id: number, role: "sous_admin" | "user") => req<AdminUser>("POST", `/api/admin/users/${id}/role`, { role }),
  resetPassword: (id: number) => req<CreatedUser>("POST", `/api/admin/users/${id}/reinitialiser-mdp`),
  exportUser: (id: number) => req<unknown>("GET", `/api/admin/users/${id}/export`),
  exportMe: () => req<unknown>("GET", "/api/auth/export"),
  deletionImpact: (id: number) => req<DeletionImpact>("GET", `/api/admin/users/${id}/suppression`),
  deleteUser: (id: number, b: DeleteUserBody) => req<void>("DELETE", `/api/admin/users/${id}`, b),
  // Étiquettes personnelles, ou d'une équipe (team) : le serveur vérifie l'appartenance et le droit « Gérer les étiquettes ».
  labels: (team?: number) => req<Label[]>("GET", `/api/labels${team ? `?equipe=${team}` : ""}`),
  createLabel: (b: LabelInput, team?: number) => req<Label>("POST", `/api/labels${team ? `?equipe=${team}` : ""}`, b),
  updateLabel: (id: number, b: LabelInput, team?: number) => req<Label>("PUT", `/api/labels/${id}${team ? `?equipe=${team}` : ""}`, b),
  prefs: () => req<Preferences>("GET", "/api/auth/preferences"),
  savePrefs: (b: PreferencesPatch) => req<Preferences>("PATCH", "/api/auth/preferences", b),
  absences: (from: string, to: string, team?: number, owner?: number) => req<Absence[]>("GET", `/api/absences?${qs({ from, to, team, owner })}`),
  shares: () => req<Shares>("GET", "/api/shares"),
  share: (b: { userId: number; perms: number }) => req<CalendarShare>("POST", "/api/shares", b),
  patchShare: (id: number, perms: number) => req<CalendarShare>("PATCH", `/api/shares/${id}`, { perms }),
  acceptShare: (id: number) => req<CalendarShare>("POST", `/api/shares/${id}/accepter`),
  deleteShare: (id: number) => req<void>("DELETE", `/api/shares/${id}`),
  createAbsence: (b: AbsenceInput) => req<Absence>("POST", "/api/absences", b),
  updateAbsence: (id: number, b: AbsenceInput) => req<Absence>("PUT", `/api/absences/${id}`, b),
  deleteAbsence: (id: number) => req<void>("DELETE", `/api/absences/${id}`),
  deleteLabel: (id: number, team?: number) => req<void>("DELETE", `/api/labels/${id}${team ? `?equipe=${team}` : ""}`),
  addDefaultLabels: (team?: number) => req<{ added: number }>("POST", `/api/labels/proposees${team ? `?equipe=${team}` : ""}`),
  notifications: () => req<NotificationList>("GET", "/api/notifications"),
  readNotification: (id: number) => req<void>("POST", `/api/notifications/${id}/lu`),
  readAllNotifications: () => req<void>("POST", "/api/notifications/lu"),
  dueReminders: () => req<DueReminder[]>("GET", "/api/reminders/due"),
  upcomingReminders: (days = 30) => req<DueReminder[]>("GET", `/api/reminders/upcoming?${qs({ days })}`),
  reviewTasks: () => req<Task[]>("GET", "/api/tasks/review"),
  reviewLater: (id: number) => req<void>("POST", `/api/tasks/${id}/review/later`),
  todayReminders: () => req<DueReminder[]>("GET", "/api/reminders/today"),
  dismissReminder: (id: number) => req<void>("POST", `/api/reminders/${id}/dismiss`),
  snoozeReminder: (id: number, minutes: number) => req<void>("POST", `/api/reminders/${id}/snooze`, { minutes }),
  profile: () => req<Profile>("GET", "/api/auth/profile"),
  /** Changer d'adresse e-mail : mot de passe actuel (et code si double authentification), vérifiés par le serveur. */
  saveProfile: (b: { firstName: string; lastName: string; email: string; currentPassword?: string; code?: string }) => req<Profile>("PUT", "/api/auth/profile", b),
  tickets: () => req<TicketSummary[]>("GET", "/api/support/tickets"),
  ticket: (id: number) => req<TicketDetail>("GET", `/api/support/tickets/${id}`),
  createTicket: (b: { subject: string; category: string; body: string }) => req<TicketDetail>("POST", "/api/support/tickets", b),
  replyTicket: (id: number, body: string) => req<TicketDetail>("POST", `/api/support/tickets/${id}/messages`, { body }),
  setTicketStatus: (id: number, status: "ouvert" | "en_cours" | "resolu") => req<TicketDetail>("PATCH", `/api/support/tickets/${id}`, { status }),
  /** Annuaire : 3 caractères au moins ; nom affiché seulement (jamais l'identifiant de connexion). */
  searchUsers: (q: string) => req<{ id: number; displayName: string }[]>("GET", `/api/users/search?${qs({ q })}`),
};
