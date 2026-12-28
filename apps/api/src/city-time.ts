/** How the API names a time to a person (assistant answers, limit refusals): one formatter for all of them. */

/** The account's zone, or null when it has none or one this runtime does not know: a person still gets their answer or email, in universal time. */
export function knownZone(timeZone: string | null): string | null {
  if (!timeZone) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return timeZone;
  } catch {
    return null;
  }
}

/** The zone as a person reads it: "Los Angeles time", or "universal time" while the account has none. */
export function cityName(timeZone: string | null): string {
  const zone = knownZone(timeZone);
  return zone ? `${zone.split('/').pop()!.replaceAll('_', ' ')} time` : 'universal time';
}

/** A day and time in the zone, without naming it: "Tue, Dec 8, 9:03 AM"; the year only when it is not this year's. */
export function dayTime(at: Date, timeZone: string | null, now = new Date()): string {
  const zone = knownZone(timeZone) ?? 'UTC';
  const year = (d: Date) => new Intl.DateTimeFormat('en-US', { year: 'numeric', timeZone: zone }).format(d);
  return new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(year(at) === year(now) ? {} : { year: 'numeric' }), hour: 'numeric', minute: '2-digit', timeZone: zone }).format(at);
}

/** A time as the person reads it, in the account's zone with its city: "Tue, Dec 8, 9:03 AM (Los Angeles time)". */
export function cityTime(at: Date, timeZone: string | null, now = new Date()): string {
  return `${dayTime(at, timeZone, now)} (${cityName(timeZone)})`;
}
