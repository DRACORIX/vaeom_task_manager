// ADR-005 : instants en UTC, affichage et saisie dans le fuseau de l'instance (Temporal natif, Node 26).

export const isValidZone = (tz: string) => Intl.supportedValuesOf("timeZone").includes(tz) || tz === "UTC";

/** Date civile + heure murale dans le fuseau → instant UTC ISO. Heure inexistante (changement d'heure) : décalée vers l'avant. */
export function toInstant(date: string, time: string, tz: string): string {
  return Temporal.PlainDateTime.from(`${date}T${time}`).toZonedDateTime(tz, { disambiguation: "compatible" }).toInstant().toString();
}

/** Instant UTC → { date civile, heure murale } dans le fuseau. */
export function toLocal(instant: string, tz: string): { date: string; time: string } {
  const z = Temporal.Instant.from(instant).toZonedDateTimeISO(tz);
  return { date: z.toPlainDate().toString(), time: z.toPlainTime().toString({ smallestUnit: "minute" }) };
}

export const todayIn = (tz: string) => Temporal.Now.plainDateISO(tz).toString();

/** Occurrence suivante d'un rappel répété (date + heure murale), en jours, semaines ou mois civils. */
export function nextOccurrence(at: string, every: "jour" | "semaine" | "mois"): string {
  const d = Temporal.PlainDateTime.from(at);
  const n = every === "jour" ? d.add({ days: 1 }) : every === "semaine" ? d.add({ weeks: 1 }) : d.add({ months: 1 });
  return n.toString().slice(0, 16);
}
