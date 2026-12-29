import { PLACE_MOVED } from './social-accounts.js';
import { RULES } from '@builtiz/connectors/rules';
import { accounts, authUsers, memberships, posts, socialAccounts, type Database } from '@builtiz/db';
import { and, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { button, say, writeEmail } from '../email-template.js';
import { privateMailResult, type Email, type Mailer } from '../sign-in/mailer.js';
import { sameYear } from './email-name.js';
import { nameForEmail, placeNameForEmail } from './email-name.js';

/**
 * What the email asks for Telegram, where there is no sign-in page and no app password. Said in Builtiz's words, since
 * an email is not the Telegram form (docs/ui-copy.md): the form, once open, names the bot and its token.
 */
export const TELEGRAM_RECONNECT_STEP = 'Check on Telegram that Builtiz may still post where it posts. Then reconnect it in Builtiz, and follow the steps it shows:';

/**
 * The email an account's owner gets, once, when a social account stops accepting Builtiz's sign-in. The app
 * shows the same on every screen; this is for the person who is not looking at it. Words follow docs/ui-copy.md:
 * the fact, whether anything was posted, the time with its city, and what to do. No handle in the subject.
 */
export function needsReconnectingEmail(input: {
  to: string;
  network: keyof typeof RULES;
  handle: string;
  /** The name the person shows on the network: it stands for the account where there is no @name (LinkedIn). */
  name?: string;
  cannotPost: boolean;
  /** The account's link now posts where the person did not choose (a Discord webhook moved to another channel). */
  moved?: boolean;
  onHold: number;
  at: Date;
  timeZone: string | null;
  link: string;
}): Email {
  const name = RULES[input.network].name;
  // A network with no @name (LinkedIn) is named by the person's name there.
  const place = RULES[input.network].place;
  // A place the person named (a Discord channel) by its name, quoted, when it is safe to write in an email.
  const given = place ? placeNameForEmail(input.name) : undefined;
  const who = input.handle ? `@${input.handle}` : place ? (given ? `the ${name} ${place} "${given}"` : `your ${name} ${place}`) : (nameForEmail(input.name) ?? `your ${name} account`);
  const zone = input.timeZone ?? 'UTC';
  const when = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(sameYear(input.at, zone) ? {} : { year: 'numeric' }), hour: 'numeric', minute: '2-digit', timeZone: zone }).format(input.at);
  const city = input.timeZone ? `${input.timeZone.split('/').pop()!.replaceAll('_', ' ')} time` : 'universal time';
  // The first sentence: the fact, that nothing was posted since, and the time with its city.
  const fact = input.moved && place
    ? `Someone moved Builtiz's link in your ${name} server to another ${place}. Builtiz stopped posting to ${who} after ${when} (${city}).`
    : input.cannotPost
    ? place
      ? `${name} won't take posts from Builtiz in ${who}, so nothing was posted there after ${when} (${city}).`
      : `${name} says ${who} can't post right now, so nothing was posted there after ${when} (${city}).`
    : `${name} no longer accepts Builtiz's sign-in for ${who}, so nothing was posted there after ${when} (${city}).`;
  const held =
    input.onHold === 0
      ? 'No post is waiting.'
      : input.onHold === 1
        ? '1 post is on hold. It posts at its time once you reconnect. If its time passes first, it waits for you.'
        : `${input.onHold} posts are on hold. Each posts at its time once you reconnect. A post whose time passes first waits for you.`;
  const next = input.cannotPost
    ? place
      ? `Builtiz posts only to ${name} text and announcement ${place}s where it may send messages. Check the ${place}'s settings on ${name}, then reconnect it in Builtiz:`
      : `Check your account on ${name}, then reconnect it in Builtiz:`
    : input.network === 'telegram'
      ? TELEGRAM_RECONNECT_STEP
      : place
        ? `Reconnect it in Builtiz. You pick the same ${place} on ${name}'s page, and it takes about 1 minute:`
        : RULES[input.network].signIn !== 'app-password'
      ? `Reconnect it in Builtiz. You sign in on ${name} again, and it takes about 1 minute:`
      : `Reconnect it in Builtiz. You need a new app password from ${name}, under "App passwords" in its settings:`;
  return writeEmail({
    to: input.to,
    subject: `${name} needs reconnecting`,
    preview: input.onHold === 0 ? 'Builtiz can post there again once you reconnect.' : input.onHold === 1 ? '1 post waits on hold until you reconnect.' : 'Posts wait on hold until you reconnect.',
    blocks: [say(fact), say(held), say(next), button(`Reconnect ${name}`, input.link)],
  });
}

/** Sends that email to every owner of the social account's account. A failure is logged and never thrown. */
export async function emailNeedsReconnecting(db: Database, mailer: Mailer, appUrl: string, socialAccountId: string, now = new Date()): Promise<number> {
  return privateMailResult('reconnect', () => 0, async () => {
    const [account] = await db
      .select({ row: socialAccounts, timeZone: accounts.timeZone })
      .from(socialAccounts)
      .innerJoin(accounts, eq(accounts.id, socialAccounts.accountId))
      .where(eq(socialAccounts.id, socialAccountId));
    if (!account || account.row.status !== 'needs_reconnecting') return 0;
    const [held] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(posts)
      // The post whose send found the refusal is still being recorded at this moment: it counts too.
      // A post held for a plan is not about this account: a reconnect does not send it.
      .where(and(eq(posts.socialAccountId, socialAccountId), inArray(posts.status, ['on_hold', 'publishing']), or(isNull(posts.problem), and(ne(posts.problem, 'needs_plan'), ne(posts.problem, 'posting_paused')))));
    const owners = await db
      .select({ email: authUsers.email })
      .from(memberships)
      .innerJoin(authUsers, eq(authUsers.id, memberships.userId))
      .where(and(eq(memberships.accountId, account.row.accountId), eq(memberships.role, 'owner')));
    for (const owner of owners) {
      await mailer.send(
        needsReconnectingEmail({
          to: owner.email,
          network: account.row.network,
          handle: account.row.handle,
          name: account.row.name,
          cannotPost: account.row.problem === 'account_cannot_post',
          moved: account.row.problem === PLACE_MOVED,
          onHold: held?.total ?? 0,
          at: now,
          timeZone: account.timeZone,
          link: `${appUrl}/social-accounts?reconnect=${socialAccountId}`,
        }),
      );
    }
    return owners.length;
  });
}
