import { useMemo } from "react";

type Shape = "vague" | "disque" | "coin";

// Densité 0..1 en chaque point (x, y ∈ [0, 1]) : la taille du point suit la densité, comme une trame d'imprimerie.
const SHAPES: Record<Shape, (x: number, y: number) => number> = {
  // Bande diagonale ondulée (bas-gauche → haut-droite), libre en haut (marque) et en bas (accroche).
  vague: (x, y) => {
    const centre = 0.74 - 0.5 * x + 0.05 * Math.sin(x * Math.PI * 2.4);
    const bande = Math.exp(-(((y - centre) / 0.13) ** 2));
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    return bande * clamp((y - 0.1) / 0.12) * clamp((0.8 - y) / 0.1) * clamp(x * 2.5 + 0.2);
  },
  disque: (x, y) => Math.max(0, 1 - Math.hypot(x - 0.5, y - 0.5) / 0.5) ** 0.8,
  coin: (x, y) => Math.max(0, 1 - Math.hypot(x - 1, y) / 1.15) ** 1.6,
};

/** Trame décorative en SVG (aria-hidden). Couleur = currentColor. Grille décalée d'une demi-maille (trame à 45°). */
export function Halftone({ shape, cols, rows, className }: { shape: Shape; cols: number; rows: number; className?: string }) {
  const dots = useMemo(() => {
    const f = SHAPES[shape];
    const out: { x: number; y: number; r: number }[] = [];
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const x = i + (j % 2 ? 0.5 : 0) + 0.5;
        const y = j + 0.5;
        const r = 0.5 * f(x / cols, y / rows);
        if (r > 0.04) out.push({ x, y, r: Math.min(r, 0.5) });
      }
    }
    return out;
  }, [shape, cols, rows]);
  return (
    <svg aria-hidden="true" focusable="false" viewBox={`0 0 ${cols + 0.5} ${rows}`} preserveAspectRatio="xMidYMid slice" className={className} fill="currentColor">
      {dots.map((d) => (
        <circle key={`${d.x}-${d.y}`} cx={d.x} cy={d.y} r={d.r} />
      ))}
    </svg>
  );
}

/** Marque du produit : nom en Newsreader + petit disque tramé. */
export function Brand({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <Halftone shape="disque" cols={9} rows={9} className="size-6 text-accent" />
      <span className="font-display text-lg font-medium whitespace-nowrap text-ink">Vaeom Task Manager</span>
    </span>
  );
}
