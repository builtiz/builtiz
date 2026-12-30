import { RULES } from '@builtiz/connectors/rules';
import { accounts, authUsers, inTransaction, memberships, posts, socialAccounts, type Database, type SignInReminder } from '@builtiz/db';
import { and, eq, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { cityName, knownZone } from '../city-time.js';
import { mayPublish } from '../deletion-hold.js';
import { button, say, writeEmail } from '../email-template.js';
import { privateMailResult, type Email, type Mailer } from '../sign-in/mailer.js';
import { sameYear } from './email-name.js';
import { nameForEmail } from './email-name.js';

/**
 * Reminders before a sign-in ends, for a network that gives no way to renew one (LinkedIn: every 60 days), or a
 * renewed one whose end does not move (a private Threads profile: 90 days).
 * Decided 23 Nov 2026: one email 7 days before; a second 1 day before only when posts are scheduled after the
 * end. Each is sent once per sign-in (signing in again clears it), between 9:00 and 21:00 in the account's
 * time zone, so it never arrives in the night.
 */
const DAY_MS = 86_400_000;

export function signInEndsEmail(input: {
  to: string;
  network: keyof typeof RULES;
  handle: string;
  name: string;
  endsAt: Date;
  timeZone: string | null;
  /** Scheduled posts due after the end. */
  after: number;
  link: string;
}): Email {
  const network = RULES[input.network].name;
  const zone = knownZone(input.timeZone) ?? 'UTC';
  const day = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(sameYear(input.endsAt, zone) ? {} : { year: 'numeric' }), timeZone: zone }).format(input.endsAt);
  const time = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone }).format(input.endsAt);
  const city = cityName(input.timeZone);
  const days = RULES[input.network].signInDays ?? 60;
  const who = input.handle ? `@${input.handle}` : (nameForEmail(input.name) ?? `your ${network} account`);
  const waiting =
    input.after === 0
      ? []
      : [say(`${input.after === 1 ? '1 scheduled post is' : `${input.after} scheduled posts are`} due after that. If you don't reconnect, ${input.after === 1 ? 'it waits' : 'they wait'} on hold, and nothing is posted.`)];
  return writeEmail({
    to: input.to,
    subject: `Reconnect ${network} by ${day}`,
    preview: 'Sign in again before then. It takes about 1 minute.',
    blocks: [
      say(`${network} asks you to sign in again every ${days} days. Builtiz can post as ${who} until ${day}, ${time} (${city}).`),
      ...waiting,
      say(`Reconnect now and the ${days} days start again. It takes about 1 minute:`),
      button(`Reconnect ${network}`, input.link),
    ],
  });
}

/**
 * Sends the reminders that are due. Answers how many emails went out. A failure is logged and never thrown. The
 * time is the database's clock (apps/api/CLAUDE.md: a time a person is promised never comes from a server's own
 * clock, which can drift); a test may name it.
 */
export async function remindSignInsEnding(db: Database, mailer: Mailer, appUrl: string, at?: Date): Promise<number> {
  let sent = 0;
  return privateMailResult('signInReminder', () => sent, async () => {
    const now = at ?? (await db.execute<{ now: string }>(sql`select now() as now`)).rows[0]?.now;
    if (!now) return 0;
    await remind(db, mailer, appUrl, new Date(now), (n) => (sent += n));
    return sent;
  });
}

/** The work of one sweep at `now`. `counted` hears each email sent, so a failure part way keeps the count. */
async function remind(db: Database, mailer: Mailer, appUrl: string, now: Date, counted: (n: number) => void): Promise<number> {
  let sent = 0;
  const soon = await db
    .select({ row: socialAccounts, timeZone: accounts.timeZone })
    .from(socialAccounts)
    .innerJoin(accounts, eq(accounts.id, socialAccounts.accountId))
    .where(
      and(
        eq(socialAccounts.status, 'connected'),
        isNull(accounts.deletionRequestedAt),
        isNotNull(socialAccounts.signInEndsAt),
        sql`${socialAccounts.signInEndsAt} > ${now.toISOString()}::timestamptz`,
        sql`${socialAccounts.signInEndsAt} <= ${new Date(now.getTime() + 7 * DAY_MS).toISOString()}::timestamptz`,
        sql`${socialAccounts.signInReminder} is distinct from 'day'`,
      ),
    )
    .limit(200);
  for (const { row, timeZone } of soon) {
    const hour = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: knownZone(timeZone) ?? 'UTC' }).format(now));
    if (hour < 9 || hour >= 21) continue;
    const endsAt = row.signInEndsAt!;
    const [after] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(posts)
      .where(and(eq(posts.socialAccountId, row.id), eq(posts.status, 'scheduled'), gte(posts.publishAt, endsAt)));
    const lastDay = endsAt.getTime() - now.getTime() <= DAY_MS;
    let due: SignInReminder | undefined;
    if (lastDay && (after?.total ?? 0) > 0) due = 'day';
    else if (!lastDay && row.signInReminder === null) due = 'week';
    if (!due) continue;
    // Claimed before it is sent, by a conditional update: two sweeps can never both send it.
    const claimed = await inTransaction(db, async ({ db: tx }) => {
      // Deletion may have been confirmed since the sweep read this account. Lock it before claiming the email.
      if (!(await mayPublish(tx, row.accountId))) return false;
      const [reminder] = await tx
        .update(socialAccounts)
        .set({ signInReminder: due })
        .where(and(eq(socialAccounts.id, row.id), eq(socialAccounts.status, 'connected'), eq(socialAccounts.signInEndsAt, endsAt), sql`${socialAccounts.signInReminder} is distinct from ${due}`))
        .returning({ id: socialAccounts.id });
      return Boolean(reminder);
    });
    if (!claimed) continue;
    const owners = await db
      .select({ email: authUsers.email })
      .from(memberships)
      .innerJoin(authUsers, eq(authUsers.id, memberships.userId))
      .innerJoin(accounts, eq(accounts.id, memberships.accountId))
      .where(and(eq(memberships.accountId, row.accountId), isNull(accounts.deletionRequestedAt), inArray(memberships.role, ['owner'])));
    // Each owner on their own: one address that fails never stops the others. Sent to nobody: the reminder is
    // given back, so the next sweep tries again. Sent to someone: it stays claimed, so no one gets it twice.
    let sentHere = 0;
    for (const owner of owners) {
      const delivered = await privateMailResult('signInReminder', () => false, async () => {
        await mailer.send(
          signInEndsEmail({
            to: owner.email,
            network: row.network,
            handle: row.handle,
            name: row.name,
            endsAt,
            timeZone,
            after: after?.total ?? 0,
            link: `${appUrl}/social-accounts?reconnect=${row.id}`,
          }),
        );
        return true;
      });
      if (delivered) {
        sent += 1;
        sentHere += 1;
        counted(1);
      }
    }
    if (sentHere === 0 && owners.length > 0) {
      await db
        .update(socialAccounts)
        .set({ signInReminder: row.signInReminder })
        .where(and(eq(socialAccounts.id, row.id), eq(socialAccounts.signInReminder, due)))
        .catch(() => undefined);
    }
  }
  return sent;
}
