import { z } from "zod";
import { Recurrence } from "./recurrence.js";
import { type TimeSlot, TimeSlots, slotsInputProblem } from "./slots.js";
import { DEFAULT_TASK_SORT, type SeriesGroup, TASK_FILTER_NAME_MAX, TaskFilterCriteria, TaskSort } from "./task-list.js";

export * from "./recurrence.js";
export * from "./slots.js";
export * from "./task-list.js";

// ── Textes saisis (noms, titres, libellés) ───────────────────────────
// Normalisation NFC (une même lettre accentuée a une seule écriture), puis refus des caractères de contrôle (NUL, CR, LF
// dans une ligne…), de mise en forme invisibles (bidi U+202A-202E et U+2066-2069, marques de direction, espaces de
// largeur nulle non anodins), des séparateurs de ligne Unicode, de l'usage privé et des « lettres » vides connues : ils
// servent à usurper un nom (« Administrateur » + caractère invisible) ou à maquiller un texte affiché ailleurs.
// Exceptions : le liant U+200D à l'intérieur d'un emoji composé (famille, métiers) et les étiquettes U+E0020-E007F d'un
// drapeau de région (Écosse, Pays de Galles), indispensables à leur affichage.
// Retirés sans refus (un texte copié depuis un courriel, un traitement de texte ou une page web en contient souvent, sans
// que la personne puisse les voir) : trait d'union conditionnel U+00AD, espace de largeur nulle U+200B, gluon U+2060,
// U+FEFF. Retirés AVANT les contrôles : « Admin » + U+200B + « istrateur » redevient « Administrateur », refusé comme nom.
const EMOJI_ZWJ = /(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F])\u200D(?=\p{Extended_Pictographic})/gu;
/** Retire les étiquettes U+E0020-E007E d'un drapeau de région (U+1F3F4, étiquettes, puis U+E007F) ; une étiquette isolée reste. */
const BLACK_FLAG = String.fromCodePoint(0x1f3f4);
function dropFlagTags(s: string): string {
  if (!s.includes(BLACK_FLAG)) return s;
  const cps = [...s];
  const out: string[] = [];
  for (let i = 0; i < cps.length; i++) {
    out.push(cps[i]!);
    if (cps[i]!.codePointAt(0) !== 0x1f3f4) continue;
    let j = i + 1;
    while (j < cps.length && j - i <= 8 && cps[j]!.codePointAt(0)! >= 0xe0020 && cps[j]!.codePointAt(0)! <= 0xe007e) j++;
    if (j > i + 1 && cps[j]?.codePointAt(0) === 0xe007f) i = j;
  }
  return out.join("");
}
const SILENT = /[\u00AD\u200B\u2060\uFEFF]/g;
const FORBIDDEN_CHARS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\u034F\u115F\u1160\u3164\uFFA0\u2800]/u;
/** Vrai si le texte contient un caractère refusé ; `multiline` : retours à la ligne et tabulations permis. */
export function hasForbiddenChars(s: string, multiline = false): boolean {
  const t = dropFlagTags(s.replace(EMOJI_ZWJ, ""));
  return FORBIDDEN_CHARS.test(multiline ? t.replace(/[\n\t]/g, "") : t);
}
export const FORBIDDEN_CHARS_MESSAGE = "Caractère invisible ou de contrôle refusé";
/** Texte d'une ligne (nom, titre, libellé) : invisibles anodins retirés, tabulation changée en espace, NFC, espaces de bord retirés, sans caractère refusé. */
export const SafeLine = (max: number, min = 1) =>
  z.string().overwrite((s) => s.replace(SILENT, "").replace(/\t/g, " ")).normalize("NFC").trim().min(min).max(max).refine((s) => !hasForbiddenChars(s), FORBIDDEN_CHARS_MESSAGE);
/**
 * Texte de plusieurs lignes (description, message) : invisibles anodins retirés, fins de ligne unifiées (\n, y compris
 * saut de page, tabulation verticale et séparateurs de ligne Unicode, fréquents dans un texte collé), NFC, sans caractère refusé.
 */
export const SafeText = (max: number) =>
  z.string().overwrite((s) => s.replace(SILENT, "").replace(/\r\n?|[\v\f\u0085\u2028\u2029]/g, "\n")).normalize("NFC").max(max).refine((s) => !hasForbiddenChars(s, true), FORBIDDEN_CHARS_MESSAGE);

/**
 * Noms réservés à l'administration (« Administrateur », « Admin », « Sous-administrateur », « Support »…), refusés pour
 * un compte qui n'est pas administrateur, quelle que soit l'écriture : casse, accents, espaces ou tirets, chiffres ou
 * lettres cyrilliques et grecques qui imitent l'alphabet latin (« Аdm1n »). Vérifié sur le prénom, le nom et les deux réunis.
 */
const LOOKALIKE: Record<string, string> = {
  "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "@": "a", "$": "s", "|": "l", "!": "i",
  а: "a", в: "b", е: "e", к: "k", м: "m", н: "h", о: "o", р: "p", с: "c", т: "t", у: "y", х: "x", і: "i", ј: "j", ѕ: "s", ԁ: "d", ӏ: "l",
  α: "a", β: "b", ε: "e", η: "n", ι: "i", κ: "k", ν: "v", ο: "o", ρ: "p", τ: "t", υ: "u", χ: "x",
};
const RESERVED = /^(sous)?(admin|administrateur|administratrice|administrator|administration|adm|support|systeme|system|vaeom)s?$/;
const reservedKey = (s: string) =>
  [...s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()].map((c) => LOOKALIKE[c] ?? c).join("").replace(/[^a-z]/g, "");
export const isReservedName = (firstName: string, lastName = "") =>
  [firstName, lastName, `${firstName}${lastName}`].some((s) => { const k = reservedKey(s); return k !== "" && RESERVED.test(k); });
export const RESERVED_NAME_MESSAGE = "Ce nom est réservé à l'administration : choisissez votre vrai prénom et votre nom";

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

const Name = SafeLine(60);
const Email = z
  .union([z.literal(""), z.email().max(254)])
  .optional()
  .transform((e) => (e ? e.toLowerCase() : null));
/** Compte créé par inscription ou par la gestion : jamais administrateur, donc jamais un nom réservé. */
const notReserved = (b: { firstName: string; lastName: string }, ctx: z.RefinementCtx) => {
  if (isReservedName(b.firstName, b.lastName)) ctx.addIssue({ code: "custom", message: RESERVED_NAME_MESSAGE, path: ["firstName"] });
};
export const RegisterBody = z.object({ firstName: Name, lastName: Name, email: Email, password: Password }).strict().superRefine(notReserved);
export type RegisterBody = z.input<typeof RegisterBody>;
export const CreateUserBody = z.object({ firstName: Name, lastName: Name, email: Email }).strict().superRefine(notReserved);
export type CreateUserBody = z.input<typeof CreateUserBody>;

export const AdminUser = z.object({
  id: z.number().int(),
  username: z.string(),
  displayName: z.string(),
  email: z.string().nullable(),
  role: z.enum(["admin", "sous_admin", "user"]),
  locked: z.boolean(), // verrou temporaire après trop d'échecs de connexion
  disabled: z.boolean(),
  tempPassword: z.boolean(), // mot de passe temporaire pas encore changé // compte désactivé par un administrateur
  createdAt: z.string(),
});
export type AdminUser = z.infer<typeof AdminUser>;
export type AdminUserPage = { items: AdminUser[]; total: number };
export type CreatedUser = { user: AdminUser; password: string };
/** Ce que la suppression d'un compte emporte, et à qui confier ses tâches d'équipe. */
export type DeletionImpact = {
  personalTasks: number;
  teamTasks: { teamId: number; team: string; count: number }[];
  candidates: { id: number; displayName: string }[];
};
export const DeleteUserBody = z.object({ confirm: z.string().max(64), transferTo: z.number().int().positive().optional() }).strict();
export type DeleteUserBody = z.infer<typeof DeleteUserBody>;
export type InstanceSettings = { registrationOpen: boolean; timezone: string };

// ADR-004 : admin (tout), sous_admin (comptes utilisateurs, équipes, journal), user.
export const Role = z.enum(["admin", "sous_admin", "user"]);
export type Role = z.infer<typeof Role>;
/** Gère les comptes utilisateurs, les équipes et lit le journal (admin ou sous-admin). */
export const isStaff = (r: Role) => r === "admin" || r === "sous_admin";
export const ROLE_LABEL: Record<Role, string> = { admin: "Administrateur", sous_admin: "Sous-administrateur", user: "Utilisateur" };
export const RoleInput = z.object({ role: z.enum(["sous_admin", "user"]) }).strict();

// mustChangePassword : mot de passe temporaire (créé ou réinitialisé par un admin) ; le serveur refuse tout le reste tant qu'il n'est pas changé.
export const Me = z.object({ id: z.number().int(), username: z.string(), displayName: z.string(), role: Role, csrfToken: z.string(), mustChangePassword: z.boolean() });
export type Me = z.infer<typeof Me>;

export const TaskStatus = z.enum(["a_faire", "en_cours", "fait"]);
// ADR-005 : date civile (YYYY-MM-DD) et heures murales (HH:MM) dans le fuseau de l'instance ; le serveur stocke les instants en UTC.
// Date réelle (ni 31 février ni année 0000), années 1900 à 2200 : aucune erreur de calcul plus loin (jamais de 500).
export const CIVIL_MIN_YEAR = 1900;
export const CIVIL_MAX_YEAR = 2200;
const CIVIL_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export const isCivilDate = (d: string) => {
  if (!CIVIL_RE.test(d)) return false;
  const y = Number(d.slice(0, 4));
  return y >= CIVIL_MIN_YEAR && y <= CIVIL_MAX_YEAR && new Date(Date.UTC(y, Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)))).toISOString().slice(0, 10) === d;
};
export const CivilDate = z.string().refine(isCivilDate, `date AAAA-MM-JJ réelle, entre ${CIVIL_MIN_YEAR} et ${CIVIL_MAX_YEAR}`);
export const WallTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "heure HH:MM");

// ── Étiquettes ──────────────────────────────────────────────────────
export const LABEL_ICONS = [
  "tag", "star", "flag", "briefcase", "phone", "mail", "users", "file-text", "scale", "landmark",
  "calculator", "code", "wrench", "truck", "heart", "graduation-cap", "plane", "coffee", "bookmark", "zap",
  "house", "calendar", "clock", "triangle-alert", "circle-check", "shield", "lock", "book", "camera", "music",
  "gift", "shopping-cart", "map-pin", "globe", "lightbulb", "target", "trophy", "rocket", "leaf", "sun",
  "flame", "euro", "printer", "folder", "message-circle", "car", "stethoscope", "building-2", "handshake", "megaphone",
] as const;
export type LabelIcon = (typeof LABEL_ICONS)[number];
// Forme (motif) posée sur le fond ; « aucun » = fond uni.
export const LABEL_PATTERNS = [
  { id: "aucun", label: "Aucun" },
  { id: "hachures", label: "Hachures" },
  { id: "points", label: "Points" },
  { id: "quadrillage", label: "Quadrillage" },
  { id: "rayures", label: "Rayures" },
  { id: "croisillons", label: "Croisillons" },
] as const;
export type LabelPattern = (typeof LABEL_PATTERNS)[number]["id"];
export const LABEL_TEXT = [
  { id: "auto", label: "Auto" },
  { id: "noir", label: "Noir" },
  { id: "blanc", label: "Blanc" },
] as const;
export const HexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "couleur #RRGGBB").transform((c) => c.toUpperCase());
const segmenter = new Intl.Segmenter("fr", { granularity: "grapheme" });
/** Icône personnalisée : exactement un emoji (pas de texte libre, pas d'image téléversée). */
export const isSingleEmoji = (s: string) =>
  s.length <= 16 && [...segmenter.segment(s)].length === 1 && /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Component}|\u200d|\ufe0f)+$/u.test(s) && /[\p{Extended_Pictographic}\p{Regional_Indicator}]/u.test(s);
export const LabelInput = z
  .object({
    name: SafeLine(40),
    icon: z.enum(LABEL_ICONS),
    emoji: z.string().refine(isSingleEmoji, "un seul emoji").nullable().default(null),
    fill: HexColor.nullable(), // fond plein (null = transparent)
    outline: HexColor.nullable(), // contour (null = aucun)
    pattern: z.enum(LABEL_PATTERNS.map((p) => p.id) as [LabelPattern, ...LabelPattern[]]),
    patternColor: HexColor,
    text: z.enum(["auto", "noir", "blanc"]),
  })
  .strict()
  .refine((l) => l.fill || l.outline || l.pattern !== "aucun", { message: "Choisissez au moins un fond, un contour ou une forme", path: ["fill"] });
export type LabelInput = z.input<typeof LabelInput>;
export type Label = {
  id: number; name: string; icon: LabelIcon; emoji: string | null; fill: string | null; outline: string | null;
  pattern: LabelPattern; patternColor: string; text: "auto" | "noir" | "blanc";
  color: string; // couleur principale (fond, sinon contour, sinon forme), calculée par le serveur
};
/** Luminance relative WCAG d'une couleur #RRGGBB. */
export function luminance(hex: string) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
}
export const contrastRatio = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x! + 0.05) / (y! + 0.05);
};
export const INK = "#1F1A15";
export const WHITE = "#FFFFFF";
/** Couleur du texte d'une étiquette : choix explicite, sinon le plus lisible sur le fond. */
export const labelTextColor = (l: Pick<Label, "fill" | "text">) =>
  l.text === "noir" ? INK : l.text === "blanc" ? WHITE : l.fill && contrastRatio(l.fill, WHITE) > contrastRatio(l.fill, INK) ? WHITE : INK;

// ── Préférences d'affichage (par personne, stockées côté serveur) ──
export const WEEK_STARTS = ["lundi", "jour"] as const;
export type WeekStart = (typeof WEEK_STARTS)[number];
export const THEME_IDS = ["sable", "ocean", "pastel", "marine"] as const;
export const THEMES: { id: (typeof THEME_IDS)[number]; label: string; hint: string; swatch: [string, string, string] }[] = [
  { id: "sable", label: "Sable", hint: "clair, papier chaud", swatch: ["#f3ecdf", "#1f1a15", "#a8410e"] },
  { id: "ocean", label: "Océan", hint: "clair, bleu", swatch: ["#e9eff2", "#0f1d26", "#0a5c7a"] },
  { id: "pastel", label: "Pastel", hint: "clair, lavande", swatch: ["#f2edf5", "#241b2b", "#7b3d88"] },
  { id: "marine", label: "Marine sombre", hint: "sombre, bleu nuit", swatch: ["#0e1726", "#e9eef6", "#f2a65e"] },
];
/** Jours ISO : 1 = lundi … 7 = dimanche. */
export const ISO_DAYS = [
  { id: 1, label: "Lundi", short: "lun." },
  { id: 2, label: "Mardi", short: "mar." },
  { id: 3, label: "Mercredi", short: "mer." },
  { id: 4, label: "Jeudi", short: "jeu." },
  { id: 5, label: "Vendredi", short: "ven." },
  { id: 6, label: "Samedi", short: "sam." },
  { id: 7, label: "Dimanche", short: "dim." },
] as const;
const IsoDay = z.number().int().min(1).max(7);
/** Délai avant qu'une tâche faite ou annulée passe dans les archives (règle du propriétaire de la tâche). */
export const ARCHIVE_DELAYS = [
  { id: "immediat", label: "Immédiatement", ms: 0 },
  { id: "1h", label: "Après 1 heure", ms: 3_600_000 },
  { id: "1j", label: "Après 1 jour", ms: 86_400_000 },
  { id: "1sem", label: "Après 1 semaine", ms: 7 * 86_400_000 },
  { id: "1mois", label: "Après 1 mois (30 jours)", ms: 30 * 86_400_000 },
] as const;
export type ArchiveDelay = (typeof ARCHIVE_DELAYS)[number]["id"];
/** Sections repliables de la barre latérale (préférence `navCollapsed` : celles qui sont repliées). */
export const NAV_SECTIONS = ["personnel", "equipe", "administration", "aide"] as const;
export type NavSection = (typeof NAV_SECTIONS)[number];
const prefFields = {
  theme: z.enum(THEME_IDS),
  // Jours non travaillés (ex. samedi-dimanche, ou vendredi-samedi) : au moins un jour travaillé reste.
  nonWorkingDays: z.array(IsoDay).max(6).refine((a) => new Set(a).size === a.length, "jour en double").transform((a) => [...a].sort((x, y) => x - y)),
  firstDayOfWeek: IsoDay, // vue semaine civile : premier jour affiché (1 = lundi … 7 = dimanche)
  workdaysOnly: z.boolean(), // agenda et tableau de bord : n'afficher que les jours travaillés
  archiveAfter: z.enum(ARCHIVE_DELAYS.map((d) => d.id) as [ArchiveDelay, ...ArchiveDelay[]]),
  weekStart: z.enum(WEEK_STARTS), // vue semaine : semaine civile (« lundi » : historique, commence au firstDayOfWeek) ou fenêtre glissante autour d'aujourd'hui (jour)
  todayIndex: z.number().int().min(0).max(6), // fenêtre glissante : colonne du jour J (0 = 1re colonne)
  workHoursOnly: z.boolean(), // agenda semaine/jour : n'afficher que les heures habituelles
  dayStart: WallTime,
  dayEnd: WallTime,
  confirmMoves: z.boolean(), // confirmation avant un glisser-déposer
  savedColors: z.array(HexColor).max(24),
  onboarded: z.boolean(),
  introPerso: z.boolean(), // message de première visite de l'agenda personnel lu
  introEquipe: z.boolean(), // message de première visite de l'espace d'équipe lu
  taskSort: TaskSort, // tri de la liste des tâches (mémorisé par compte)
  // Sections de la barre latérale repliées (vide : tout déplié). Sans doublon, ordre canonique.
  navCollapsed: z.array(z.enum(NAV_SECTIONS)).max(NAV_SECTIONS.length).refine((a) => new Set(a).size === a.length, "section en double")
    .transform((a) => NAV_SECTIONS.filter((s) => a.includes(s))),
};
export const Preferences = z
  .object(prefFields)
  .strict()
  .refine((p) => p.dayEnd > p.dayStart, { message: "La fin de journée doit être après le début", path: ["dayEnd"] });
export type Preferences = z.output<typeof Preferences>;
export const PreferencesPatch = z.object(prefFields).partial().strict();
export type PreferencesPatch = z.input<typeof PreferencesPatch>;
export const DEFAULT_PREFS: Preferences = {
  theme: "sable", nonWorkingDays: [6, 7], firstDayOfWeek: 1, workdaysOnly: false, archiveAfter: "1sem", weekStart: "lundi", todayIndex: 0, workHoursOnly: false, dayStart: "08:00", dayEnd: "18:00", confirmMoves: true, savedColors: [], onboarded: false, introPerso: false, introEquipe: false, taskSort: DEFAULT_TASK_SORT, navCollapsed: [],
};

// ── Absences (congés, arrêts, temps bloqué) ──
export const ABSENCE_TYPES = [
  { id: "conge", label: "Congé" },
  { id: "rtt", label: "RTT" },
  { id: "maladie", label: "Arrêt maladie" },
  { id: "maternite", label: "Congé maternité" },
  { id: "paternite", label: "Congé paternité" },
  { id: "formation", label: "Formation" },
  { id: "deplacement", label: "Déplacement" },
  { id: "bloque", label: "Temps bloqué" },
] as const;
export type AbsenceType = (typeof ABSENCE_TYPES)[number]["id"];
export const ABSENCE_PERIODS = [
  { id: "journee", label: "Journée" },
  { id: "matin", label: "Matin" },
  { id: "apres_midi", label: "Après-midi" },
] as const;
export type AbsencePeriod = (typeof ABSENCE_PERIODS)[number]["id"];
const daysBetween = (a: string, b: string) => (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5;
export const AbsenceInput = z
  .object({
    type: z.enum(ABSENCE_TYPES.map((t) => t.id) as [AbsenceType, ...AbsenceType[]]),
    startDate: CivilDate,
    endDate: CivilDate,
    period: z.enum(["journee", "matin", "apres_midi"]),
    note: SafeLine(200, 0).default(""),
    // Motif montré à ces équipes / personnes seulement (la note reste toujours privée). Vérifié par le serveur.
    reasonTeams: z.array(z.number().int().positive()).max(50).default([]),
    reasonUsers: z.array(z.number().int().positive()).max(100).default([]),
  })
  .strict()
  .superRefine((a, ctx) => {
    if (a.endDate < a.startDate) ctx.addIssue({ code: "custom", message: "La fin doit être après le début", path: ["endDate"] });
    else if (daysBetween(a.startDate, a.endDate) > 366) ctx.addIssue({ code: "custom", message: "Un an au maximum", path: ["endDate"] });
    if (a.period !== "journee" && a.endDate !== a.startDate) ctx.addIssue({ code: "custom", message: "Une demi-journée porte sur un seul jour", path: ["period"] });
  });
export type AbsenceInput = z.input<typeof AbsenceInput>;
/** Pour un collègue, le motif est masqué (donnée personnelle, parfois de santé) : type null, note vide. */
/** type : le motif, seulement s'il est à moi ou partagé avec moi (équipe ou personne) ; sinon null (« absent »). */
export type Absence = {
  id: number; userId: number; userName: string; mine: boolean; type: AbsenceType | null; startDate: string; endDate: string; period: AbsencePeriod; note: string;
  reasonTeams: number[]; reasonUsers: number[]; // à qui je montre le motif (vides si l'absence n'est pas à moi)
};

// ── Rappels ─────────────────────────────────────────────────────────
export const Urgency = z.enum(["info", "normal", "urgent"]);
/** Date et heure murale (fuseau de l'instance) : « 2026-11-24T09:30 ». */
export const LocalDateTime = z.string().refine((v) => /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(v) && isCivilDate(v.slice(0, 10)), "date et heure AAAA-MM-JJTHH:MM réelles");
export const REPEATS = [
  { id: "jour", label: "Chaque jour" },
  { id: "semaine", label: "Chaque semaine" },
  { id: "mois", label: "Chaque mois" },
] as const;
export const Repeat = z.enum(["jour", "semaine", "mois"]);
/**
 * Rappel : relatif au début ou à l'échéance (offsetMinutes avant), à une date précise (at), ou « maintenant »
 * (le serveur le transforme en date précise à l'instant de l'enregistrement). Une répétition (jour, semaine, mois)
 * jusqu'à une date (until) n'est possible que pour une date précise ; plusieurs dates = plusieurs rappels.
 */
export const ReminderInput = z
  .object({
    anchor: z.enum(["debut", "echeance", "date", "maintenant"]),
    offsetMinutes: z.number().int().min(0).max(525600).default(0), // jusqu'à 1 an avant
    at: LocalDateTime.nullable().default(null),
    repeat: Repeat.nullable().default(null),
    until: CivilDate.nullable().default(null),
    urgency: Urgency,
  })
  .strict()
  .superRefine((r, ctx) => {
    const bad = (message: string, path: string) => ctx.addIssue({ code: "custom", message, path: [path] });
    if (r.anchor === "date" && !r.at) bad("Rappel à une date précise : indiquez la date et l'heure", "at");
    if (r.repeat && r.anchor !== "date" && r.anchor !== "maintenant") bad("La répétition demande une date précise", "repeat");
    if (r.repeat && !r.until) bad("Répétition : indiquez jusqu'à quand", "until");
    if (!r.repeat && r.until) bad("Date de fin sans répétition", "until");
    if (r.repeat && r.until && r.at) {
      const start = Date.parse(`${r.at.slice(0, 10)}T00:00:00Z`);
      const end = Date.parse(`${r.until}T00:00:00Z`);
      if (end < start) bad("La fin de la répétition doit suivre le premier rappel", "until");
      if (end - start > 366 * 864e5) bad("Répétition limitée à un an", "until");
    }
  });
export type ReminderInput = z.input<typeof ReminderInput>;
export type ReminderData = z.output<typeof ReminderInput>;
export type Reminder = {
  id: number; anchor: "debut" | "echeance" | "date"; offsetMinutes: number; at: string | null;
  repeat: z.infer<typeof Repeat> | null; until: string | null; urgency: z.infer<typeof Urgency>; fireAt: string | null; dismissed: boolean;
};
export type DueReminder = {
  id: number; taskId: number; title: string; urgency: z.infer<typeof Urgency>; fireAt: string;
  anchor: "debut" | "echeance" | "date"; offsetMinutes: number; at: string | null; repeat: z.infer<typeof Repeat> | null; until: string | null;
};
/** Libellé court d'un rappel : « 1 h avant le début », « le 24/11 à 09:30, chaque semaine jusqu'au 15/12 ». */
export function reminderText(r: Pick<Reminder, "anchor" | "offsetMinutes" | "at" | "repeat" | "until">): string {
  const d = (x: string) => `${x.slice(8, 10)}/${x.slice(5, 7)}`;
  if (r.anchor === "date" && r.at) {
    const every = r.repeat ? `, ${REPEATS.find((x) => x.id === r.repeat)!.label.toLowerCase()} jusqu'au ${d(r.until!)}` : "";
    return `le ${d(r.at)} à ${r.at.slice(11)}${every}`;
  }
  if (!r.offsetMinutes) return r.anchor === "echeance" ? "à l'heure de l'échéance" : "au début";
  const preset = REMINDER_PRESETS.find((p) => p.minutes === r.offsetMinutes)?.label ?? `${formatDuration(r.offsetMinutes)} avant`;
  return `${preset} ${r.anchor === "echeance" ? "l'échéance" : "le début"}`;
}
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
/** Personnes attribuées à une même tâche, au plus (sans doublon). */
export const MAX_ASSIGNEES = 20;
/** Liste de contrôle d'une tâche : éléments au plus, longueur d'un élément. */
export const MAX_CHECKLIST = 50;
export const MAX_CHECKLIST_TEXT = 200;
/**
 * Élément envoyé par le client : id = élément existant conservé (sinon nouveau) ; l'ordre du tableau fait foi.
 * done facultatif : absent sur un élément existant = coche inchangée en base (une coche posée entre-temps par une autre
 * personne n'est pas annulée par une liste périmée) ; absent sur un nouvel élément = non coché.
 */
export const ChecklistItemInput = z.object({ id: z.number().int().positive().optional(), text: SafeLine(MAX_CHECKLIST_TEXT), done: z.boolean().optional() }).strict();
export type ChecklistItemInput = z.input<typeof ChecklistItemInput>;
export type ChecklistItem = { id: number; text: string; done: boolean };
/** Cocher / décocher un élément (PATCH /api/tasks/:id/checklist/:itemId). */
export const ChecklistToggle = z.object({ done: z.boolean() }).strict();
const taskFields = {
  title: SafeLine(200),
  description: SafeText(10000),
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
  reminders: z.array(ReminderInput).max(10),
  cancelled: z.boolean(), // tâche annulée : conservée, barrée, hors statistiques
  /** Ancienne forme (une seule personne), acceptée pour compatibilité : équivaut à assigneeIds = [id] ou []. */
  assigneeId: z.number().int().positive().nullable(),
  /** Tâche d'équipe attribuée à 1..MAX_ASSIGNEES membres : chacun accepte, met en attente ou propose une autre date. */
  assigneeIds: z.array(z.number().int().positive()).max(MAX_ASSIGNEES).refine((a) => new Set(a).size === a.length, "Une même personne est indiquée deux fois"),
  /** Liste de contrôle complète (remplace l'existante). Une tâche peut n'être qu'une liste (sans date). */
  checklist: z.array(ChecklistItemInput).max(MAX_CHECKLIST),
  /**
   * Créneaux horaires sur la date de la tâche (ADR-011), triés, sans chevauchement, MAX_SLOTS au plus. Remplace
   * startTime / endTime quand il est donné ; ceux-ci, s'ils sont donnés aussi, valent le début du premier créneau et la
   * fin du dernier. Absent : les heures de startTime / endTime (un seul créneau, forme d'avant).
   */
  slots: TimeSlots,
};
type Timing = { date?: string | null; startTime?: string | null; endTime?: string | null; deadlineDate?: string | null; deadlineTime?: string | null; slots?: readonly TimeSlot[] | null };
/**
 * Règles de cohérence (messages clairs côté formulaire et serveur) :
 * - une heure exige une date ; la fin exige un début et doit être après lui (même journée) ;
 * - une heure d'échéance exige un jour d'échéance ;
 * - créneaux (slots) : voir slotsProblem et slotsInputProblem (slots.ts).
 * Un début sans fin est accepté (créneau seul) : la fin vaut début + durée estimée (ou 30 min).
 */
export function timingProblem(t: Timing): string | null {
  const slots = slotsInputProblem(t);
  if (slots) return slots;
  if ((t.startTime || t.endTime) && !t.date) return "Une heure demande une date";
  if (t.endTime && !t.startTime) return "Indiquez l'heure de début";
  if (t.startTime && t.endTime && t.endTime <= t.startTime) return "La fin doit être après le début";
  if (t.deadlineTime && !t.deadlineDate) return "Une heure d'échéance demande un jour d'échéance";
  return null;
}
const refineTiming = (t: Timing, ctx: z.RefinementCtx) => {
  const p = timingProblem(t);
  if (p) ctx.addIssue({ code: "custom", message: p, path: ["endTime"] });
};
function oneAssigneeForm(t: { assigneeId?: unknown; assigneeIds?: unknown }, ctx: z.RefinementCtx) {
  if (t.assigneeId !== undefined && t.assigneeIds !== undefined) ctx.addIssue({ code: "custom", message: "Indiquez assigneeIds seulement", path: ["assigneeId"] });
}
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
    cancelled: taskFields.cancelled.default(false),
    assigneeId: taskFields.assigneeId.optional(),
    assigneeIds: taskFields.assigneeIds.optional(),
    checklist: taskFields.checklist.default([]),
    slots: taskFields.slots.optional(),
    /** Tâche récurrente (ADR-009) : crée la série et ses premières occurrences ; exige une date. */
    recurrence: Recurrence.optional(),
  })
  .strict()
  .superRefine(refineTiming)
  .superRefine(oneAssigneeForm)
  .superRefine((t, ctx) => {
    if (t.recurrence && !t.date) ctx.addIssue({ code: "custom", message: "Une tâche récurrente demande une date", path: ["recurrence"] });
  });
/**
 * « Cette occurrence et les suivantes » (PUT /api/series/:id/suivantes) : `from` = l'occurrence modifiée ; `task` = la tâche
 * modèle complète (mêmes règles qu'une création), avec sa règle de répétition.
 */
export const SeriesEdit = z.object({ from: z.number().int().positive(), task: TaskInput }).strict()
  .refine((b) => !!b.task.recurrence, { message: "Indiquez la répétition", path: ["task", "recurrence"] });
export type SeriesEdit = z.input<typeof SeriesEdit>;
/** Aperçu d'une règle (POST /api/series/apercu) : résumé et prochaines dates, calculés par le serveur. */
export const SeriesPreviewInput = z.object({ recurrence: Recurrence, date: CivilDate, teamId: z.number().int().positive().nullable().default(null) }).strict();
export type SeriesPreviewInput = z.input<typeof SeriesPreviewInput>;
export type SeriesPreview = { summary: string; dates: string[]; until: string | null };
/** Une série vue par moi : règle, bornes, droits (décidés par le serveur). */
export type SeriesInfo = {
  id: number; teamId: number | null; ownerId: number; recurrence: Recurrence; summary: string;
  startDate: string; untilDate: string | null; ended: boolean;
  canEdit: boolean; // « Cette occurrence et les suivantes »
  canDelete: boolean; // supprimer les suivantes, arrêter la série
};
export const TaskPatch = z.object(taskFields).partial().strict().superRefine(oneAssigneeForm);
/** Attribution d'une tâche d'équipe : état, contre-proposition en cours, actions permises à moi (décidées par le serveur). */
export const ASSIGN_STATES = [
  { id: "proposee", label: "proposée" },
  { id: "acceptee", label: "acceptée" },
  { id: "en_attente", label: "en attente" },
] as const;
export type AssignState = (typeof ASSIGN_STATES)[number]["id"];
export type AssignAction = "accepter" | "attente" | "proposer" | "refuser";
/**
 * Attribution d'une tâche à UNE personne (une tâche en a 0..MAX_ASSIGNEES). L'état et la contre-proposition ne sont montrés
 * qu'aux parties (la personne attribuée, qui l'a attribuée), à l'auteur et à qui a « Modifier » : sinon state = null,
 * proposal = null (une personne attribuée ne voit pas la réponse d'une autre).
 */
export type Assignment = {
  assigneeId: number;
  assigneeName: string;
  byId: number | null;
  byName: string;
  assignedAt: string | null; // instant ISO de l'attribution (décidé par le serveur)
  stateAt: string | null; // instant ISO du dernier changement d'état (acceptée, en attente…), posé par la base
  state: AssignState | null;
  proposal: { date: string; startTime: string | null; endTime: string | null; byId: number | null; byName: string } | null;
  myTurn: boolean; // c'est à moi de répondre
  actions: AssignAction[];
};
const AssigneeRef = z.number().int().positive().optional();
export const AssignInput = z.discriminatedUnion("action", [
  // assigneeId : l'attribution visée (celle de cette personne). Facultatif pour la personne attribuée (la sienne)
  // et quand la tâche n'a qu'une attribution ; obligatoire sinon.
  z.object({ action: z.literal("accepter"), assigneeId: AssigneeRef }).strict(),
  z.object({ action: z.literal("attente"), assigneeId: AssigneeRef }).strict(),
  z.object({ action: z.literal("refuser"), assigneeId: AssigneeRef }).strict(),
  z.object({ action: z.literal("proposer"), assigneeId: AssigneeRef, date: CivilDate, startTime: WallTime.nullable().default(null), endTime: WallTime.nullable().default(null) }).strict(),
]);
export type AssignInput = z.input<typeof AssignInput>;
/** Bilan de la semaine en cours (7 jours depuis le premier jour de la semaine choisi), calculé par le serveur : repart de zéro chaque semaine. */
export type WeekSummary = {
  weekStart: string; weekEnd: string;
  todo: number; // à faire : prévues cette semaine + en retard, non faites, non annulées
  late: number; // dont en retard (prévues avant lundi)
  important: number;
  done: number; // faites cette semaine (horodatage serveur), quelle que soit leur date prévue
  pct: number;
};

export type Task = {
  id: number;
  title: string;
  /** Dans une liste : un extrait (descriptionComplete = false s'il est coupé) ; le texte complet : GET /api/tasks/:id. */
  description: string;
  descriptionComplete: boolean;
  status: z.infer<typeof TaskStatus>;
  important: boolean;
  date: string | null;
  /** Début du premier créneau (heure murale), null sans heure. */
  startTime: string | null;
  /** Fin du dernier créneau : avec plusieurs créneaux, startTime-endTime est l'enveloppe, pas une durée de travail. */
  endTime: string | null;
  /**
   * Créneaux sur `date`, triés (ADR-011) : [] sans heure, un seul pour une tâche classique, 2 à MAX_SLOTS sinon.
   * Toujours servi par le serveur ; facultatif dans le type pour les réponses d'avant les créneaux multiples (lire avec taskSlots()).
   */
  slots?: TimeSlot[];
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
  /** Peut changer les étiquettes : tâche d'équipe = droit « Modifier » ; tâche personnelle = son propriétaire seulement. */
  canLabel: boolean;
  cancelled: boolean;
  doneAt: string | null; // instant du passage à « fait » (horodaté par le serveur)
  archivedAt: string | null; // instant d'archivage (posé par le serveur), null = tâche active
  /** Liste de contrôle, dans l'ordre. */
  checklist: ChecklistItem[];
  /** Peut cocher les éléments de la liste (décidé par le serveur). */
  canCheck: boolean;
  /** Peut archiver la tâche maintenant (POST /api/tasks/:id/archiver, décidé par le serveur). */
  canArchive: boolean;
  /**
   * Peut annuler ou rétablir la tâche (cancelled). Tâche d'équipe : la sienne avec « Ajouter », celle d'un autre avec
   * « Supprimer, annuler » ; tâche personnelle : « Modifier ». Faux pour une tâche archivée.
   */
  canCancel: boolean;
  /**
   * Peut sortir la tâche des archives (POST /api/tasks/:id/restaurer) ; faux si elle n'est pas archivée. Vrai aussi pour
   * la personne qui l'a archivée (bouton « Archiver », ou passage à « fait »/« annulée » archivé aussitôt), tant qu'elle la voit.
   */
  canRestore: boolean;
  /** Personnes attribuées (ordre d'attribution), chacune avec son état. */
  assignees: Assignment[];
  /**
   * Compatibilité (onglets ouverts avant v0.16.0) : mon attribution si j'en ai une, sinon la première dont l'état m'est
   * montré ; null sinon (jamais d'état null ici : l'ancien onglet le suppose connu). L'interface actuelle lit `assignees`.
   */
  assignment: Assignment | null;
  /** Autres personnes concernées (auteur, personnes attribuées, qui les a attribuées), hors moi : pastilles. */
  people: Person[];
  mine: boolean; // dans ma charge : attribuée à moi, ou à moi sans attribution
  /** Occurrence d'une tâche récurrente : sa série (ADR-009), sinon null. */
  seriesId: number | null;
  /** Résumé de la règle de la série (« Toutes les semaines le mardi »), null hors série. */
  recurrenceSummary: string | null;
  /** Liste des tâches compactée (vue=liste) : cette ligne représente sa série ; absent ailleurs. */
  seriesGroup?: SeriesGroup | null;
  createdAt: string;
  updatedAt: string;
};
export type TaskInput = z.input<typeof TaskInput>;
/** Page des tâches archivées (la plus récemment archivée d'abord) ; `next` = curseur de la page suivante. */
export type ArchivePage = { items: Task[]; next: string | null };
export type TaskPatch = z.input<typeof TaskPatch>;
export const formatDuration = (m: number) => (m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}` : `${m / 60} h`);

// ── Profil ──────────────────────────────────────────────────────────
export const ProfileInput = z
  .object({
    firstName: SafeLine(60),
    lastName: SafeLine(60),
    email: z.union([z.literal(""), z.email().max(254)]).transform((e) => (e ? e.toLowerCase() : null)),
  })
  .strict();
/** Profil d'un compte qui n'est pas administrateur : pas de nom réservé (« Administrateur »…). */
export const UserProfileInput = ProfileInput.superRefine(notReserved);
export type Profile = { firstName: string; lastName: string; email: string | null; username: string };

// ── Support ─────────────────────────────────────────────────────────
export const TICKET_CATEGORIES = [
  { id: "question", label: "Question" },
  { id: "probleme", label: "Problème" },
  { id: "idee", label: "Idée d'amélioration" },
  { id: "compte", label: "Mon compte" },
] as const;
/** Message d'un ticket (ouverture ou réponse) : plusieurs lignes, sans caractère invisible ni de contrôle. */
export const TicketBody = SafeText(5000).trim().min(1);
export const TicketStatus = z.enum(["ouvert", "en_cours", "resolu"]);
export const TicketInput = z
  .object({
    subject: SafeLine(120, 3),
    category: z.enum(["question", "probleme", "idee", "compte"]),
    body: TicketBody,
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
  // Les tâches des autres : chacun supprime, annule, archive et restaure les siennes avec « Ajouter » (ADR-004).
  { bit: 16, id: "supprimer", label: "Supprimer, annuler (tâches des autres)" },
  { bit: 32, id: "gerer", label: "Gérer les membres" },
  { bit: 64, id: "etiquettes", label: "Gérer les étiquettes" },
  // Séparé de « Supprimer » le 2026-11-30 (migration 23 : qui avait « Supprimer » le garde et reçoit « Archiver »).
  { bit: 128, id: "archiver", label: "Archiver, restaurer (tâches des autres)" },
] as const;
export type TeamPermId = (typeof TEAM_PERMS)[number]["id"];
export const PERM = Object.fromEntries(TEAM_PERMS.map((p) => [p.id, p.bit])) as Record<TeamPermId, number>;
export const ALL_PERMS = 255;
/** Droits proposés par défaut à un membre invité : voir, ajouter, modifier (pas supprimer, annuler, archiver ni restaurer les tâches des autres). */
export const DEFAULT_MEMBER_PERMS = 1 | 2 | 4;
/** Normalise : tout droit ajoute « voir » ; un responsable a tout. */
export const normalizePerms = (perms: number, role: "responsable" | "membre") => (role === "responsable" ? ALL_PERMS : perms === 0 ? 0 : perms | PERM.voir);
export const hasPerm = (perms: number, id: TeamPermId) => (perms & PERM[id]) === PERM[id];
export const TeamRole = z.enum(["responsable", "membre"]);

// ── Partage de calendrier personnel (invitation, droits choisis) ──
/** Droits possibles sur un calendrier personnel partagé : pas d'ajout ni de gestion. */
export const SHARE_PERM_IDS = ["voir", "modifier", "replanifier", "supprimer"] as const;
export const SHARE_MASK = 1 | 4 | 8 | 16;
/** Libellés des droits d'un partage : « supprimer » n'y couvre que la suppression (annuler et archiver relèvent de « modifier »). */
export const SHARE_PERMS = TEAM_PERMS.filter((p) => (SHARE_PERM_IDS as readonly string[]).includes(p.id)).map((p) => (p.id === "supprimer" ? { ...p, label: "Supprimer" } : { ...p }));
export const ShareInput = z.object({ userId: z.number().int().positive(), perms: z.number().int().min(0).max(63) }).strict();
export const SharePatch = z.object({ perms: z.number().int().min(0).max(63) }).strict();
export type CalendarShare = { id: number; ownerId: number; ownerName: string; userId: number; userName: string; perms: number; accepted: boolean; createdAt: string };
export type Shares = { given: CalendarShare[]; received: CalendarShare[] };
export const TeamInput = z.object({ name: SafeLine(80), description: SafeText(500).trim().default("") }).strict();
export const TeamPatch = z.object({ name: SafeLine(80), description: SafeText(500).trim() }).partial().strict();
export const MemberInput = z.object({ role: TeamRole, perms: z.number().int().min(0).max(ALL_PERMS) }).strict();
export type TeamSummary = { id: number; name: string; description: string; members: number; managers: string[] };
export type TeamMember = { userId: number; username: string; displayName: string; role: "responsable" | "membre"; perms: number };
export type TeamDetail = TeamSummary & { list: TeamMember[] };
export type MyTeam = { id: number; name: string; role: "responsable" | "membre"; perms: number };
/** Invitation à rejoindre une équipe : la personne l'accepte ou la refuse (aucun ajout sans son accord). */
export const InvitationInput = z.object({ userId: z.number().int().positive(), role: TeamRole, perms: z.number().int().min(0).max(ALL_PERMS) }).strict();
export type InvitationInput = z.input<typeof InvitationInput>;
export type TeamInvitation = {
  id: number; teamId: number; teamName: string; userId: number; username: string; displayName: string;
  role: "responsable" | "membre"; perms: number; invitedBy: string; createdAt: string;
};

// ── Jours fériés ────────────────────────────────────────────────────
export const HolidayConfig = z
  .object({
    country: z.enum(["FR", "aucun"]),
    alsaceMoselle: z.boolean(),
    disabled: z.array(z.string().max(40)).max(20),
    custom: z.array(z.object({ date: CivilDate, label: SafeLine(80) }).strict()).max(200),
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
  /** Ajouté par l'application (jamais par l'updater) : fichiers d'installation à jour ou non (deploy/DEPLOY_VERSION). */
  deploy: z.object({ release: z.number().int().nullable(), installed: z.number().int().nullable(), rerunInstall: z.boolean() }).optional(),
});
export type UpdateStatus = z.infer<typeof UpdateStatus>;
export type DeployInfo = NonNullable<UpdateStatus["deploy"]>;

// ── Certificat TLS : dépôt depuis l'administration (ADR-008), demande à l'AD CS et mode local (ADR-010) ──
// L'état est écrit par le composant root ; l'application le relit, le filtre et le complète.
export type CertResume = { sujet: string; san: string[]; emetteur: string; debut: string; fin: string; empreinte: string; serie: string };
export type CertMode = "fichiers" | "internal" | "letsencrypt" | "inconnu";
/** Type de la dernière demande traitée par le composant root. */
export type CertTypeDemande = "installer" | "installer_ad" | "creer_demande_ad" | "annuler_demande_ad" | "interne" | "autorite";
export type CertEtatDemande =
  | "aucune" | "en_cours" | "installe" | "refuse" | "retour_arriere" | "echec_critique"
  | "demande_creee" | "demande_annulee" | "autorite_ajoutee" | "autorite_retiree";
export type CertActuel = {
  mode: CertMode;
  domaine: string;
  aliases: string[];
  certificat: CertResume | null;
  /** Empreinte SHA-256 de la clé publique du certificat en service (message « c'est l'ancien certificat »). */
  empreinteSpki: string | null;
  /** Mode local : autorité racine de Caddy (c'est elle qu'on installe sur les postes ; 10 ans). */
  autoriteLocale: CertResume | null;
  releve: string;
};
/** Demande à l'AD en attente : résumé public (la clé reste chez root, illisible par l'application). */
export type CertDemandeAd = { creee: string; expire: string; cn: string; san: string[]; algo: string; empreinteSpki: string; pem: string | null };
export type CertificatEtat = {
  /** Composant root installé (zone d'attente présente) ; faux en développement ou si install.sh n'a pas été relancé. */
  composant: boolean;
  /** Fonctions du composant root installé (etat.json) ; 2 s'il ne le dit pas (ADR-008 seul). */
  composantVersion: number;
  /** Demande à l'AD, mode local et autorités : composant root 3 au moins (relancer « sudo bash install.sh »). */
  adDisponible: boolean;
  /** Une demande attend sa prise en charge par le composant root (depuis moins de 10 minutes). */
  attente: boolean;
  attenteDepuis: string | null;
  /**
   * Traitement interrompu : « en_cours » sans nouvelle depuis plus de 10 minutes, ou demande jamais prise en charge
   * depuis plus de 10 minutes. Ne bloque plus un nouveau dépôt (affiché « interrompu : relancez »).
   */
  interrompu: boolean;
  domaine: string;
  etat: {
    etat: CertEtatDemande;
    type: CertTypeDemande;
    id: string | null;
    maj: string;
    raison: string | null;
    avertissements: string[];
    certificat: CertResume | null;
    actuel: CertActuel | null;
  } | null;
  demandeAd: CertDemandeAd | null;
  /** Autorités de l'entreprise enregistrées (certificats publics), avec leur empreinte à comparer hors bande. */
  autorites: CertResume[];
  /** Noms proposés pour une demande à l'AD : adresse officielle et autres adresses de l'installation. */
  nomsProposes: { cn: string; san: string[] };
};
/** Pré-validation par l'application (aide à l'affichage seulement : le composant root revalide tout). */
export type CertificatAnalyse = {
  ok: boolean;
  erreurs: string[];
  avertissements: string[];
  resume: CertResume | null;
  chaine: CertResume[];
  changementEmetteur: boolean;
  bascule: boolean;
};
/** Nature d'un fichier déposé, reconnue au contenu (jamais au nom). */
export type CertGenre = "chaine" | "certificat" | "autorite" | "demande" | "cle" | "pfx" | "inconnu";
export type CertificatAnalyseAd = CertificatAnalyse & {
  genre: CertGenre;
  format: "pem" | "der" | "pkcs7" | null;
  nbCertificats: number;
  /** La clé publique du certificat est celle de la demande en attente. */
  correspond: boolean;
  /** Chaîne vérifiée jusqu'à une autorité racine (fichier ou autorités enregistrées). */
  chaineComplete: boolean;
  /** Chaîne complétée par une autorité de l'entreprise enregistrée. */
  autoriteUtilisee: boolean;
  algoCle: string | null;
  autoritesDuFichier: (CertResume & { enregistree: boolean; erreurs: string[] })[];
};
/** Noms d'une demande à l'AD vérifiés par le serveur (forme normalisée, erreur bloquante, avertissements). */
export type CertNoms = { cn: string; san: string[]; erreur: string | null; avertissements: string[] };

export const AuditEntry = z.object({
  id: z.number().int(),
  at: z.string(),
  actor: z.string().nullable(),
  /** Nom affiché de l'auteur (calculé par le serveur), null si l'identifiant ne correspond à aucun compte. */
  actorName: z.string().nullable(),
  action: z.string(),
  ip: z.string().nullable(),
  detail: z.string(),
});
export type AuditEntry = z.infer<typeof AuditEntry>;

// ── Journal des requêtes (journal.db) ───────────────────────────────
export const JOURNAL_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
/** Une requête HTTP telle que journalisée : route paramétrée (jamais l'URL brute), aucun corps, cookie ni jeton. */
export type JournalRequest = {
  id: number; at: string; method: string; route: string; status: number; ms: number;
  userId: number | null; user: string | null; ip: string | null; size: number | null;
};
/** Événement de sécurité recopié dans journal.db (connexions, échecs, verrouillages, pertes du journal…). */
export type JournalEvent = { id: number; at: string; action: string; userId: number | null; actor: string | null; actorName: string | null; ip: string | null; detail: string };
/** Page de résultats : `next` = curseur à renvoyer dans `avant` pour la page suivante (plus ancienne), null à la fin. */
export type JournalPage<T> = { items: T[]; next: number | null };

// ── Temps réel (GET /api/events) ────────────────────────────────────
/** Événements poussés au navigateur : un simple signal, le client relit l'API (aucune donnée dans le flux). */
// tasks : tâches (listes, agenda, tableau de bord, archives) ; teams : membres, droits, étiquettes d'équipe, invitations ;
// absences ; shares : partages de calendrier ; calendrier : jours fériés et fuseau de l'instance ; support : tickets ;
// compte : son propre compte (rôle, profil, photo, préférences). Liste fermée : tout autre type est ignoré des deux côtés.
export const LIVE_TYPES = ["notifications", "invitations", "tasks", "teams", "absences", "shares", "calendrier", "support", "compte", "certificat"] as const;
export type LiveType = (typeof LIVE_TYPES)[number];
export type LiveEvent = { type: LiveType };

// ── Personnes (pastilles) ───────────────────────────────────────────
/** Une personne telle qu'affichée en pastille : photo (URL servie par le serveur) ou initiales sur sa couleur. */
export type Person = { id: number; name: string; initials: string; color: string; avatar: string | null };

/** OKLCH → hexadécimal sRGB (couleurs perceptuellement régulières). */
export function oklchHex(L: number, C: number, hue: number): string {
  const a = C * Math.cos((hue * Math.PI) / 180);
  const b = C * Math.sin((hue * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const ch = (x: number) => {
    const v = Math.min(1, Math.max(0, x));
    const g = v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
    return Math.round(g * 255).toString(16).padStart(2, "0");
  };
  return `#${ch(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s)}${ch(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s)}${ch(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)}`.toUpperCase();
}
/**
 * Couleur de la n-ième personne (rang attribué par le serveur, unique tant que la personne existe) : 12 teintes
 * espacées de 30° et trois niveaux de clarté (36 couleurs), décalées au-delà, chroma modéré (tons sourds, accordés au papier de l'application) ;
 * indépendante du thème choisi. Au moins 35 couleurs nettement distinctes.
 */
export const avatarColor = (i: number) => oklchHex([0.6, 0.47, 0.72][Math.floor(i / 12) % 3]!, 0.11, (((i * 5) % 12) * 30 + 25 + Math.floor(i / 36) * 15) % 360);
/** Couleur du texte sur la pastille : blanc ou encre, selon le meilleur contraste. */
export const avatarInk = (bg: string) => (contrastRatio(bg, WHITE) >= contrastRatio(bg, INK) ? WHITE : INK);
/** Initiales : prénom + nom, sinon les deux premières lettres de l'identifiant. */
export const initialsOf = (first: string, last: string, username: string) =>
  (first.trim() || last.trim() ? `${[...first.trim()][0] ?? ""}${[...last.trim()][0] ?? ""}` : [...username].slice(0, 2).join("")).toUpperCase();

// ── Notifications ───────────────────────────────────────────────────
export const NOTIF_KINDS = ["invitation", "partage", "attribution", "acceptee", "date_acceptee", "attente", "refusee", "proposition", "replanifiee", "droits", "archivee"] as const;
export type NotifKind = (typeof NOTIF_KINDS)[number];
/** Notification rédigée par le serveur (texte, lien) ; « lue » enregistrée par le serveur. */
export type AppNotification = { id: number; kind: NotifKind; text: string; link: string; taskId: number | null; createdAt: string; read: boolean };
export type NotificationList = { items: AppNotification[]; unread: number };

// ── Étiquettes proposées (compte, équipe) : neutres, valables en solo comme en équipe ──
export const DEFAULT_LABELS: LabelInput[] = [
  { name: "Urgent", icon: "triangle-alert", emoji: null, fill: "#B42318", outline: null, pattern: "aucun", patternColor: "#B42318", text: "auto" },
  { name: "Important", icon: "star", emoji: null, fill: "#F2C94C", outline: null, pattern: "aucun", patternColor: "#F2C94C", text: "auto" },
  { name: "Facultatif", icon: "bookmark", emoji: null, fill: "#EEEAE3", outline: "#8A8178", pattern: "aucun", patternColor: "#8A8178", text: "auto" },
  { name: "En attente", icon: "clock", emoji: null, fill: "#E8E1D5", outline: null, pattern: "hachures", patternColor: "#A39A8E", text: "auto" },
  { name: "Bloqué", icon: "lock", emoji: null, fill: "#F5D9D5", outline: "#B42318", pattern: "aucun", patternColor: "#B42318", text: "auto" },
  { name: "À relancer", icon: "phone", emoji: null, fill: "#CADBEF", outline: null, pattern: "aucun", patternColor: "#3368A0", text: "auto" },
  { name: "Réunion", icon: "users", emoji: null, fill: "#E3D7F0", outline: null, pattern: "aucun", patternColor: "#6B4C8F", text: "auto" },
  { name: "Rendez-vous", icon: "calendar", emoji: null, fill: "#D7E8D0", outline: null, pattern: "aucun", patternColor: "#4F7A43", text: "auto" },
  { name: "Idée", icon: "lightbulb", emoji: null, fill: "#EFE3C8", outline: null, pattern: "aucun", patternColor: "#8A6A2E", text: "auto" },
  { name: "Suivi", icon: "target", emoji: null, fill: "#D6E4E8", outline: null, pattern: "aucun", patternColor: "#2F6170", text: "auto" },
];

// ── Filtres enregistrés de la liste des tâches (task-list.ts) ────────
// teamId = environnement du filtre : null pour « Mes tâches », sinon l'équipe (absent à la création : celui de l'ancien
// critère « équipe », sinon « Mes tâches »). Ses étiquettes sont celles de cet environnement (vérifié par le serveur).
const FilterEnv = z.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable();
export const TaskFilterInput = z.object({ name: SafeLine(TASK_FILTER_NAME_MAX), teamId: FilterEnv.optional(), criteria: TaskFilterCriteria, isDefault: z.boolean().default(false) }).strict();
export type TaskFilterInput = z.input<typeof TaskFilterInput>;
export const TaskFilterPatch = z.object({ name: SafeLine(TASK_FILTER_NAME_MAX), teamId: FilterEnv, criteria: TaskFilterCriteria, isDefault: z.boolean() }).partial().strict();
export type TaskFilterPatch = z.input<typeof TaskFilterPatch>;
