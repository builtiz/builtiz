const activityDates = new Map<string, Intl.DateTimeFormat>();

/** The full local time identifies each saved draft and delivery, even when two arrive in the same minute. */
export function activityDate(timestamp: string | number, zone: string): string | null {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return null;
  let format = activityDates.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, month: 'short', day: 'numeric', year: 'numeric',
      hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short',
    });
    activityDates.set(zone, format);
  }
  return format.format(date).replace(/[  ]/g, ' ');
}

/** A calendar card can group several confirmed deliveries whose scheduled times match. */
export function latestConfirmation(rows: readonly { state: string; postedAt: string | null }[]): string | null {
  let latest: string | null = null;
  for (const row of rows) {
    if (row.state === 'posted' && row.postedAt && Number.isFinite(Date.parse(row.postedAt)) &&
      (!latest || Date.parse(row.postedAt) > Date.parse(latest))) latest = row.postedAt;
  }
  return latest;
}
