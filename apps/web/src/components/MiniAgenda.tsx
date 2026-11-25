import { ISO_DAYS } from "@vaeom/shared";

export type MiniAgendaProps = {
  nonWorkingDays: readonly number[];
  firstDayOfWeek: number;
  workdaysOnly: boolean;
  workHoursOnly: boolean;
  dayStart: string;
  dayEnd: string;
};

/** Jours ISO dans l'ordre d'affichage : à partir du premier jour de la semaine ; sans les jours non travaillés si demandé. */
export function weekColumns(p: Pick<MiniAgendaProps, "nonWorkingDays" | "firstDayOfWeek" | "workdaysOnly">) {
  const order = Array.from({ length: 7 }, (_, i) => ((p.firstDayOfWeek - 1 + i) % 7) + 1);
  return order.filter((d) => !(p.workdaysOnly && p.nonWorkingDays.includes(d)));
}

const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** Plage horaire affichée (heures entières) : la journée habituelle, ou 6 h – 22 h pour l'aperçu complet. */
export function hourRange(p: Pick<MiniAgendaProps, "workHoursOnly" | "dayStart" | "dayEnd">) {
  if (!p.workHoursOnly) return { from: Math.min(6, Math.floor(minutes(p.dayStart) / 60)), to: Math.max(22, Math.ceil(minutes(p.dayEnd) / 60)) };
  return { from: Math.floor(minutes(p.dayStart) / 60), to: Math.max(Math.floor(minutes(p.dayStart) / 60) + 1, Math.ceil(minutes(p.dayEnd) / 60)) };
}

/**
 * Aperçu d'une semaine, mis à jour en direct pendant le réglage : ordre des jours, jours non travaillés grisés (ou absents
 * en « jours ouvrables seulement »), plage horaire affichée et journée habituelle surlignée. Purement décoratif : le texte
 * qui l'accompagne (aria-label) dit l'essentiel.
 */
export function MiniAgenda(p: MiniAgendaProps) {
  const cols = weekColumns(p);
  const { from, to } = hourRange(p);
  const span = (to - from) * 60;
  const top = (m: number) => `${Math.max(0, Math.min(100, ((m - from * 60) / span) * 100))}%`;
  const band = { top: top(minutes(p.dayStart)), bottom: `calc(100% - ${top(minutes(p.dayEnd))})` };
  const ticks = Array.from({ length: to - from + 1 }, (_, i) => from + i).filter((h) => (h - from) % (to - from > 10 ? 4 : 2) === 0 || h === to);
  const label = `Aperçu : ${cols.length} jour${cols.length > 1 ? "s" : ""} affiché${cols.length > 1 ? "s" : ""}, de ${ISO_DAYS[cols[0]! - 1]!.label.toLowerCase()} à ${ISO_DAYS[cols.at(-1)! - 1]!.label.toLowerCase()}, de ${from} h à ${to} h.`;
  return (
    <figure className="space-y-1.5" aria-label={label}>
      <div className="grid gap-px rounded-lg border hairline bg-surface-2 p-1.5 text-[0.6875rem]" style={{ gridTemplateColumns: `2rem repeat(${cols.length}, minmax(0, 1fr))` }} aria-hidden>
        <span />
        {cols.map((d) => {
          const off = p.nonWorkingDays.includes(d);
          return <span key={d} className={`truncate pb-1 text-center font-medium ${off ? "text-ink-3" : "text-ink-2"}`}>{ISO_DAYS[d - 1]!.short}</span>;
        })}
        <div className="relative h-40">
          {ticks.map((h) => (
            <span key={h} className="absolute right-1 -translate-y-1/2 text-ink-3 tabular-nums" style={{ top: top(h * 60) }}>{h} h</span>
          ))}
        </div>
        {cols.map((d) => {
          const off = p.nonWorkingDays.includes(d);
          return (
            <div key={d} className={`relative h-40 overflow-hidden rounded-sm transition-colors duration-200 ${off ? "bg-[repeating-linear-gradient(135deg,transparent_0_4px,var(--color-surface-2)_4px_6px)] bg-surface opacity-70" : "bg-surface"}`}>
              {!off && <div className="absolute inset-x-0 bg-accent-soft/70 transition-all duration-200" style={band} />}
            </div>
          );
        })}
      </div>
      <figcaption className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-ink-3">
        <span className="flex items-center gap-1"><span aria-hidden className="inline-block size-2.5 rounded-sm bg-accent-soft" />journée habituelle</span>
        {!p.workdaysOnly && <span className="flex items-center gap-1"><span aria-hidden className="inline-block size-2.5 rounded-sm border hairline bg-surface opacity-70" />jour non travaillé (grisé)</span>}
        {p.workdaysOnly && <span>jours non travaillés masqués</span>}
      </figcaption>
    </figure>
  );
}
