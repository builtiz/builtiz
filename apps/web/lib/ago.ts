/** "2 hours ago", from a time. Needs no time zone, and reads the same everywhere. */
export function ago(time: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - new Date(time).getTime()) / 60_000));
  if (minutes < 2) return 'less than 1 minute ago';
  if (minutes < 60) return `${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? '1 day ago' : `${days} days ago`;
}
