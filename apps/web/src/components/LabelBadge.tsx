import { type Label, labelTextColor } from "@vaeom/shared";
import {
  Book, Bookmark, Briefcase, Building2, Calculator, Calendar, Camera, Car, CircleCheck, Clock, Code, Coffee, Euro, FileText, Flag, Flame, Folder, Gift, Globe,
  GraduationCap, Handshake, Heart, House, Landmark, Leaf, Lightbulb, Lock, type LucideIcon, Mail, MapPin, Megaphone, MessageCircle, Music, Phone, Plane,
  Printer, Rocket, Scale, Shield, ShoppingCart, Star, Stethoscope, Sun, Tag, Target, TriangleAlert, Trophy, Truck, Users, Wrench, Zap,
} from "lucide-react";
import type { CSSProperties } from "react";

export const ICONS: Record<Label["icon"], LucideIcon> = {
  tag: Tag, star: Star, flag: Flag, briefcase: Briefcase, phone: Phone, mail: Mail, users: Users, "file-text": FileText, scale: Scale,
  landmark: Landmark, calculator: Calculator, code: Code, wrench: Wrench, truck: Truck, heart: Heart, "graduation-cap": GraduationCap,
  plane: Plane, coffee: Coffee, bookmark: Bookmark, zap: Zap, house: House, calendar: Calendar, clock: Clock, "triangle-alert": TriangleAlert,
  "circle-check": CircleCheck, shield: Shield, lock: Lock, book: Book, camera: Camera, music: Music, gift: Gift, "shopping-cart": ShoppingCart,
  "map-pin": MapPin, globe: Globe, lightbulb: Lightbulb, target: Target, trophy: Trophy, rocket: Rocket, leaf: Leaf, sun: Sun, flame: Flame,
  euro: Euro, printer: Printer, folder: Folder, "message-circle": MessageCircle, car: Car, stethoscope: Stethoscope, "building-2": Building2,
  handshake: Handshake, megaphone: Megaphone,
};

export type LabelLook = Pick<Label, "name" | "icon" | "emoji" | "fill" | "outline" | "pattern" | "patternColor" | "text">;
export const rgba = (hex: string, a: number) => `rgb(${parseInt(hex.slice(1, 3), 16)} ${parseInt(hex.slice(3, 5), 16)} ${parseInt(hex.slice(5, 7), 16)} / ${a})`;
export const mainColor = (l: Pick<Label, "fill" | "outline" | "patternColor">) => l.fill ?? l.outline ?? l.patternColor;

/** Forme posée sur le fond : traits fins et très transparents, pour rester discrète. */
export function patternImage(pattern: Label["pattern"], color: string): CSSProperties {
  const c = rgba(color, 0.15);
  const z = rgba(color, 0);
  const lines = (deg: number) => `repeating-linear-gradient(${deg}deg, ${c} 0px, ${z} 2px, transparent 2px, transparent 7px)`;
  switch (pattern) {
    case "hachures":
      return { backgroundImage: lines(135) };
    case "croisillons":
      return { backgroundImage: `${lines(135)}, ${lines(45)}` };
    case "rayures":
      return { backgroundImage: lines(0) };
    case "points":
      return { backgroundImage: `radial-gradient(circle, ${rgba(color, 0.3)} 0.9px, transparent 1.3px)`, backgroundSize: "6px 6px" };
    case "quadrillage":
      return { backgroundImage: `linear-gradient(${c} 1px, transparent 1px), linear-gradient(90deg, ${c} 1px, transparent 1px)`, backgroundSize: "8px 8px" };
    default:
      return {};
  }
}

/** Apparence complète : fond plein, forme, contour, et texte noir ou blanc (choisi ou automatique). */
export function labelStyle(l: Pick<Label, "fill" | "outline" | "pattern" | "patternColor" | "text">): CSSProperties {
  return {
    backgroundColor: l.fill ?? "transparent",
    ...patternImage(l.pattern, l.patternColor),
    boxShadow: l.outline ? `inset 0 0 0 1.5px ${l.outline}` : undefined,
    color: labelTextColor(l),
  };
}

export function LabelIcon({ label, className = "" }: { label: Pick<Label, "icon" | "emoji">; className?: string }) {
  if (label.emoji) return <span aria-hidden className={`grid place-items-center leading-none ${className}`}>{label.emoji}</span>;
  const Icon = ICONS[label.icon] ?? Tag;
  return <Icon aria-hidden className={className} strokeWidth={1.75} />;
}

export function LabelBadge({ label, size = "sm" }: { label: LabelLook; size?: "sm" | "md" }) {
  return (
    <span className={`inline-flex max-w-full items-center gap-1.5 rounded-md ${size === "md" ? "px-2.5 py-1 text-sm" : "px-1.5 py-0.5 text-xs"}`} style={labelStyle(label)}>
      <LabelIcon label={label} className={size === "md" ? "size-4 text-sm" : "size-3.5 text-xs"} />
      <span className="truncate">{label.name}</span>
    </span>
  );
}

/** Bloc de tâche dans l'agenda : l'apparence de la 1re étiquette, sinon rien. */
/** Surface d'une tâche dans l'agenda ; --glow = halo du texte (clair sous un texte sombre, sombre sous un texte blanc). */
export const taskSurface = (labels: Label[]): CSSProperties => {
  if (!labels[0]) return {};
  const st = labelStyle(labels[0]);
  return { ...st, "--glow": String(st.color).toUpperCase() === "#FFFFFF" ? "rgb(31 26 21 / 0.55)" : "rgb(255 252 245 / 0.95)" } as CSSProperties;
};
/** Carte de tâche (liste, tableau de bord) : léger dégradé sur toute la carte dans la couleur de la 1re étiquette. */
export const cardGradient = (labels: Label[]): CSSProperties =>
  labels[0] ? { backgroundImage: `linear-gradient(125deg, ${rgba(mainColor(labels[0]), 0.2)} 0%, ${rgba(mainColor(labels[0]), 0.06)} 45%, transparent 85%)` } : {};
