// Charge d'une journée : temps prévu rapporté à la journée habituelle (préférence dayStart → dayEnd).
// Échelle : vert (léger) → jaune → orange → rouge → bordeaux (au-delà de 90 %). Toujours doublée d'un texte.

export const OVERLOAD_MINUTES = 8 * 60;

const LEVELS = [
  { max: 0.4, color: "#4E8A4A", label: "léger" },
  { max: 0.6, color: "#C9A227", label: "modéré" },
  { max: 0.75, color: "#DD7A26", label: "soutenu" },
  { max: 0.9, color: "#C63D2F", label: "chargé" },
  { max: Infinity, color: "#7A1F2E", label: "très chargé" },
] as const;

export function loadLevel(planned: number, dayLength: number) {
  const ratio = dayLength > 0 ? planned / dayLength : 0;
  const level = LEVELS.find((l) => ratio <= l.max)!;
  return {
    ratio,
    pct: Math.round(ratio * 100),
    color: level.color,
    label: level.label,
    // Journée surchargée : plus de 8 h prévues, ou au-delà de 90 % de la journée habituelle.
    overloaded: planned > OVERLOAD_MINUTES || ratio > 0.9,
  };
}
