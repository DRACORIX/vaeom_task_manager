import type { Label } from "@vaeom/shared";
import {
  Bookmark, Briefcase, Calculator, Code, Coffee, FileText, Flag, GraduationCap, Heart, Landmark, type LucideIcon, Mail, Phone, Plane, Scale, Star,
  Tag, Truck, Users, Wrench, Zap,
} from "lucide-react";
import type { CSSProperties } from "react";

export const ICONS: Record<Label["icon"], LucideIcon> = {
  tag: Tag, star: Star, flag: Flag, briefcase: Briefcase, phone: Phone, mail: Mail, users: Users, "file-text": FileText, scale: Scale,
  landmark: Landmark, calculator: Calculator, code: Code, wrench: Wrench, truck: Truck, heart: Heart, "graduation-cap": GraduationCap,
  plane: Plane, coffee: Coffee, bookmark: Bookmark, zap: Zap,
};

const rgba = (hex: string, a: number) => `rgb(${parseInt(hex.slice(1, 3), 16)} ${parseInt(hex.slice(3, 5), 16)} ${parseInt(hex.slice(5, 7), 16)} / ${a})`;

/**
 * Fond d'une étiquette : teinte très claire + motif dans la couleur choisie.
 * Le texte reste à l'encre (contraste garanti quelle que soit la couleur) ; la couleur ne porte que le décor.
 */
export function patternStyle(color: string, pattern: Label["pattern"], strength = 1): CSSProperties {
  const tint = rgba(color, 0.12 * strength);
  const ink = rgba(color, 0.42 * strength);
  const base: CSSProperties = { backgroundColor: tint };
  switch (pattern) {
    case "hachures":
      return { ...base, backgroundImage: `repeating-linear-gradient(135deg, ${ink} 0 2px, transparent 2px 7px)` };
    case "points":
      return { ...base, backgroundImage: `radial-gradient(circle, ${ink} 1px, transparent 1.4px)`, backgroundSize: "6px 6px" };
    case "quadrillage":
      return { ...base, backgroundImage: `linear-gradient(${ink} 1px, transparent 1px), linear-gradient(90deg, ${ink} 1px, transparent 1px)`, backgroundSize: "8px 8px" };
    case "rayures":
      return { ...base, backgroundImage: `repeating-linear-gradient(0deg, ${ink} 0 1.5px, transparent 1.5px 6px)` };
    case "contour":
      return { backgroundColor: "transparent", boxShadow: `inset 0 0 0 1.5px ${rgba(color, 0.75)}` };
    default:
      return { backgroundColor: rgba(color, 0.22 * strength) };
  }
}

/** Pastille : icône dans la couleur (décor) + nom à l'encre. */
export function LabelBadge({ label, size = "sm" }: { label: Pick<Label, "name" | "color" | "icon" | "pattern">; size?: "sm" | "md" }) {
  const Icon = ICONS[label.icon] ?? Tag;
  return (
    <span className={`inline-flex max-w-full items-center gap-1.5 rounded-md text-ink ${size === "md" ? "px-2.5 py-1 text-sm" : "px-1.5 py-0.5 text-xs"}`}
      style={patternStyle(label.color, label.pattern)}>
      <Icon aria-hidden className={size === "md" ? "size-4" : "size-3.5"} strokeWidth={1.75} style={{ color: label.color }} />
      <span className="truncate">{label.name}</span>
    </span>
  );
}

/** Pour un bloc de tâche : le motif de la première étiquette, sinon rien (pas de liseré coloré). */
export const taskSurface = (labels: Label[]): CSSProperties => (labels[0] ? patternStyle(labels[0].color, labels[0].pattern, 0.8) : {});
