import { accounts, socialAccounts, type Database } from '@builtiz/db';
import { and, eq, inArray } from 'drizzle-orm';

/**
 * What an AI assistant is told about the person's clock, so it never guesses an offset (`docs/architecture.md`, "AI
 * assistants"): the account's time zone, the offset it has now, and each post's time in it. A time zone not set yet
 * (a person who has only used an assistant) is said as such, never read as universal time.
 */

/** The account's time zone, or null when none is set or it is not one this server knows. */
export async function zoneOf(db: Pick<Database, 'select'>, accountId: string): Promise<string | null> {
  const [row] = await db.select({ timeZone: accounts.timeZone }).from(accounts).where(eq(accounts.id, accountId));
  const zone = row?.timeZone ?? null;
  if (!zone) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return zone;
  } catch {
    return null;
  }
}

/** The zone's offset from universal time at a moment, like `+05:30` or `-08:00`. */
export function offsetAt(zone: string, at: Date): string {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' }).formatToParts(at).find((part) => part.type === 'timeZoneName')?.value ?? 'GMT';
  const found = /GMT([+-]\d{2}):?(\d{2})?/.exec(name);
  return found ? `${found[1]}:${found[2] ?? '00'}` : '+00:00';
}

/** A moment as the person's clock shows it, with its offset: `2026-12-20T09:00:00+05:30`. */
export function localTime(iso: string, zone: string): string {
  const at = new Date(iso);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
      .formatToParts(at)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offsetAt(zone, at)}`;
}

/** The sentence with the zone, or the one that asks the assistant to ask, never to guess. */
export function zoneSentence(zone: string | null, now: Date): string {
  if (!zone) return 'The person has not set a time zone in Builtiz. Ask them which time zone they mean before you choose a time.';
  // The offset can change with the date (a clock change), so the example's is the one its own date has.
  const example = '2027-01-12T09:05:00';
  return `The person's time zone is ${zone} (UTC${offsetAt(zone, now)} now). Send each time with the offset ${zone} has on that date, like ${example}${offsetAt(zone, new Date(`${example}Z`))}. It can differ after a clock change.`;
}

/**
 * TikTok asks the person to agree to its terms on the post itself, so only the person schedules a TikTok post, in
 * Builtiz (posts.ts, `TIKTOK_ELSEWHERE`). Said to an assistant only where a TikTok account is in play: TikTok is not
 * named on the public pages yet, and tools anyone can call (preview_post) do not name it.
 */
export const TIKTOK_PERSON_ONLY = "Only the person can schedule this draft's TikTok post, in Builtiz, where TikTok asks them to agree to its terms. Don't say you will schedule it.";

/** True when any of these social accounts of the account is on TikTok. */
export async function anyTikTok(db: Pick<Database, 'select'>, accountId: string, ids: readonly string[]): Promise<boolean> {
  if (ids.length === 0) return false;
  const rows = await db.select({ network: socialAccounts.network }).from(socialAccounts).where(and(eq(socialAccounts.accountId, accountId), inArray(socialAccounts.id, [...ids])));
  return rows.some((row) => row.network === 'tiktok');
}
