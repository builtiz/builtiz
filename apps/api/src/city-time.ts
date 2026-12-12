/** How the API names a time to a person (assistant answers, limit refusals): one formatter for all of them. */

/** A time as the person reads it, in the account's zone with its city: "Tue, Dec 8, 9:03 AM (Los Angeles time)". */
export function cityTime(at: Date, timeZone: string | null, now = new Date()): string {
  const zone = timeZone ?? 'UTC';
  const year = (d: Date) => new Intl.DateTimeFormat('en-US', { year: 'numeric', timeZone: zone }).format(d);
  const when = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(year(at) === year(now) ? {} : { year: 'numeric' }), hour: 'numeric', minute: '2-digit', timeZone: zone }).format(at);
  const city = timeZone ? `${timeZone.split('/').pop()!.replaceAll('_', ' ')} time` : 'universal time';
  return `${when} (${city})`;
}
