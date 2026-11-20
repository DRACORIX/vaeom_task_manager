/** Squelettes de chargement : la forme de la page apparaît tout de suite, sans saut quand les données arrivent. */
export function Skeleton({ variant }: { variant: "grille" | "mois" | "page" }) {
  if (variant === "page")
    return (
      <div aria-busy="true" aria-label="Chargement" className="space-y-5">
        <div className="skel h-9 w-72" />
        <div className="grid gap-4 lg:grid-cols-[5fr_6fr]">
          <div className="grid grid-cols-2 gap-3">{[0, 1, 2, 3].map((i) => <div key={i} className="skel h-32" />)}</div>
          <div className="skel h-[268px]" />
        </div>
        <div className="skel h-44" />
      </div>
    );
  if (variant === "mois")
    return (
      <div aria-busy="true" aria-label="Chargement de l'agenda" className="card grid grid-cols-7 gap-px overflow-hidden p-0">
        {Array.from({ length: 35 }, (_, i) => <div key={i} className="h-24 bg-surface p-2"><div className="skel h-3 w-6" />{i % 3 === 0 && <div className="skel mt-3 h-4" />}</div>)}
      </div>
    );
  return (
    <div aria-busy="true" aria-label="Chargement de l'agenda" className="card overflow-hidden p-0">
      <div className="flex border-b hairline"><div className="w-14 shrink-0" />{[0, 1, 2, 3, 4].map((i) => <div key={i} className="flex-1 p-3"><div className="skel h-4 w-16" /></div>)}</div>
      <div className="flex h-[480px]">
        <div className="w-14 shrink-0" />
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="relative flex-1 border-l hairline">
            {i % 2 === 0 && <div className="skel absolute inset-x-1.5" style={{ top: 40 + i * 30, height: 70 }} />}
            {i === 1 && <div className="skel absolute inset-x-1.5" style={{ top: 200, height: 110 }} />}
          </div>
        ))}
      </div>
    </div>
  );
}
