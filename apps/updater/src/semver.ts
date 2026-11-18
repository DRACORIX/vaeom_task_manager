export type SemVer = [number, number, number];

export function parse(v: string): SemVer | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

export function compare(a: SemVer, b: SemVer): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

// Cible = plus haute version stable publiée : on saute les intermédiaires (1.2 -> 1.4).
export function latestAbove(tags: string[], current: string): string | null {
  const cur = parse(current) ?? [0, 0, 0];
  let best: { tag: string; v: SemVer } | null = null;
  for (const tag of tags) {
    const v = parse(tag);
    if (v && compare(v, cur) > 0 && (!best || compare(v, best.v) > 0)) best = { tag, v };
  }
  return best?.tag ?? null;
}
