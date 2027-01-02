/**
 * Connecting a network that signs people in on its own page (LinkedIn): the words before leaving, the trip to
 * the network and back, and what the screen says when the person comes back. Plain code with tests
 * (network-sign-in.test.ts); the screens only show what it answers. Every sentence is whole (docs/ui-copy.md).
 */

import type { ConnectProblem, SocialAccount, SocialNetwork } from '@builtiz/contracts';
import { RULES, type PostNetwork } from '@builtiz/connectors/rules';
import { dayWords } from './schedule-times';
import { shownName } from './shown-name';
import { possessive } from './possessive';
import { cannotPostWords, SOCIAL_ACCOUNTS } from './social-accounts';

/** How long before a sign-in ends that Builtiz says so: on the row, in the banner and by email (decided 23 Nov). */
export const ENDS_SOON_DAYS = 7;
const DAY_MS = 86_400_000;

/**
 * True for a network whose sign-in is on its own page: LinkedIn's and X's for every connect, Mastodon's once the
 * person's address is known (its Connect asks the address first; its Reconnect goes straight there).
 */
export function signsInOnItsPage(network: PostNetwork): boolean {
  const signIn = RULES[network].signIn;
  return signIn === 'network-page' || signIn === 'network-page-by-address';
}

/**
 * Connect Discord's box, before the person goes to Discord's page: what that page asks, in its steps and own labels.
 * Discord lists only servers where the person has "Manage Server" (its authorize page says "This requires you to have
 * Manage Server permission in the server.", read 8 Dec 2026), so the box says who to ask when theirs is missing.
 */
export const DISCORD_BOX = {
  title: 'Connect Discord',
  lead: "On Discord's page:",
  steps: [
    'Choose your Discord server under "Add to server". Discord lists only the servers where you have "Manage Server". If yours is missing, ask the Discord server\'s owner.',
    'Pick the Discord channel under "Add a webhook to".',
    'Press "Authorize" at the end of Discord\'s page.',
  ],
  after: "Builtiz posts only what you schedule in that Discord channel, and can't read it.",
  button: 'Continue to Discord',
} as const;

/**
 * Said once under the networks to connect, for all of them: a network's own page may list more than Builtiz uses
 * (LinkedIn's lists deleting posts, X's uploading media), and what Builtiz does. Each network's own details are in
 * its form here (Bluesky, Telegram, Mastodon, Discord) or on its account's row once connected ("Signed in until").
 */
export const CONNECT_NOTE = "A network's page may list more than Builtiz uses. Builtiz posts only what you schedule, and reads at most your profile and newest posts.";

/**
 * Said under the networks to connect, for one that posts only privately until it approves Builtiz (TikTok before its
 * audit, `TIKTOK_AUDITED`): the API says which, so the words go away the day it does.
 */
export function privateOnlyNote(network: PostNetwork): string {
  const { name } = RULES[network];
  return `Until ${name} approves Builtiz, your ${name} account must be private, and your posts from Builtiz are visible only to you. You can make a post visible to others in the ${name} app.`;
}

/**
 * Said under the networks to connect while Instagram is among them: it posts only from a professional account, and
 * Meta's page asks for a business portfolio first, which surprises a person who has never had one.
 */
export const INSTAGRAM_NOTE = "Instagram posts only from business and creator accounts. Switching is free in the Instagram app, under Settings, then \"Account type and tools\". On Meta's page, pick your business portfolio, then your account.";

/** A network's connect button, by what it adds: the first account, another account, or another place (a Discord channel). */
export function connectButtonName(network: PostNetwork, hasOne: boolean): string {
  const { name, place } = RULES[network];
  return hasOne ? `Add another ${name} ${place ?? 'account'}` : place ? `Connect ${name} ${place}` : `Connect ${name}`;
}

/**
 * What Builtiz may do and when the person signs in again, said in a network's form before it leaves for the network's
 * page (Mastodon's, after its address).
 */
export function beforeLeaving(network: PostNetwork): string {
  const { name, beforeLeaving: broad, renewal, signInDays } = RULES[network];
  // A network that words its posting permission broadly for every app (LinkedIn) says so before its page does.
  const first = broad ? `${broad} ` : '';
  const again = renewal === 'person' ? ` ${name} asks you to sign in again every ${signInDays ?? 60} days.` : '';
  return `${first}Builtiz posts only what you schedule, and reads your name and picture.${again}`;
}

/** What the button says while the browser is on its way to the network. */
export function leavingWords(network: PostNetwork): string {
  return `Opening ${RULES[network].name}…`;
}

/** The page to come back to: where the person is now, without the parts this trip itself adds. */
export function returnPathOf(location: { pathname: string; search: string }): string {
  const params = new URLSearchParams(location.search);
  const returned = location.pathname === SOCIAL_ACCOUNTS ? readReturn(location.search) : null;
  if (returned) {
    params.delete('connect');
    params.delete('reconnect');
    params.delete('access');
  }
  for (const name of RETURN_NAMES) params.delete(name);
  const search = params.toString();
  return `${location.pathname}${search ? `?${search}` : ''}`;
}

/**
 * The page to come back to from a network's own sign-in page, read once the open draft is saved: a new post's first
 * save gives the address its id (lib/use-draft-saver.ts), so the person comes back to their post with their words.
 * A save that fails still leaves: the words stay kept in this browser and are sent when the draft opens again.
 */
export async function comeBackPlace(flush: () => Promise<void>, where: () => { pathname: string; search: string }, openId: () => string | null = () => null): Promise<string> {
  try {
    await flush();
  } catch {
    // Kept in the browser: see above.
  }
  return namingDraft(returnPathOf(where()), openId());
}

/**
 * A new post's address, made to name the draft once it has an id. The Calendar's panel changes its address through the
 * router, after the save, so the address read at once can still say new.
 */
function namingDraft(path: string, id: string | null): string {
  if (!id) return path;
  const [pathname, search = ''] = path.split('?');
  if (pathname === '/drafts/new') return `/drafts/${id}${search ? `?${search}` : ''}`;
  const query = new URLSearchParams(search);
  if (pathname !== '/calendar' || !query.has('new') || query.has('post')) return path;
  query.delete('new');
  query.set('post', id);
  return `/calendar?${query.toString()}`;
}

/** The parts of the address the API adds when it sends the person back. */
export const RETURN_NAMES = ['connected', 'again', 'held', 'network', 'problem', 'repairAccount', 'newConnect'] as const;

type ChangedReturnProblem = 'not_offered' | 'connection_changed';
type ReturnProblem = ConnectProblem | ChangedReturnProblem | 'other';

/** A connection or its availability changed while the person was signing in. Start from Social accounts. */
export function connectionChangedDuringSignIn(problem: string): problem is ChangedReturnProblem {
  return problem === 'not_offered' || problem === 'connection_changed';
}

export type Returned =
  | { kind: 'connected'; network: SocialNetwork; accountId: string; scheduledAgain: number; stillOnHold: number }
  | { kind: 'refused'; network: SocialNetwork; problem: ReturnProblem; repairAccount?: string | null; newConnect?: boolean };

type RefusedReturn = Extract<Returned, { kind: 'refused' }>;
const ACCOUNT_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** What the address says happened, when the person just came back from a network's sign-in page. */
export function readReturn(search: string): Returned | null {
  const params = new URLSearchParams(search);
  const count = (name: string) => {
    const value = Number(params.get(name) ?? 0);
    return Number.isInteger(value) && value >= 0 ? value : 0;
  };
  const network = params.get('network');
  const connected = params.get('connected');
  const known = network && Object.hasOwn(RULES, network) && network !== 'test' ? (network as SocialNetwork) : null;
  if (connected && known && ACCOUNT_ID.test(connected)) return { kind: 'connected', network: known, accountId: connected, scheduledAgain: count('again'), stillOnHold: count('held') };
  const problem = params.get('problem');
  if (known && problem) {
    // When the connection or its availability changes, old return hints cannot restart the sign-in.
    if (connectionChangedDuringSignIn(problem)) return { kind: 'refused', network: known, problem };
    const problems: ConnectProblem[] = ['canceled', 'took_too_long', 'posting_not_allowed', 'other_account', 'account_cannot_post', 'limited', 'network_unreachable', 'needs_plan', 'plan_accounts_used', 'no_professional_account', 'several_accounts', 'already_connected'];
    const repair = params.getAll('repairAccount');
    const fresh = params.getAll('newConnect');
    return {
      kind: 'refused', network: known, problem: (problems as string[]).includes(problem) ? (problem as ConnectProblem) : 'other',
      // A malformed repair link is still a reconnect hint. Never treat it as a request to connect a new account.
      ...(repair.length ? { repairAccount: repair.length === 1 && ACCOUNT_ID.test(repair[0]!) ? repair[0]!.toLowerCase() : null } : {}),
      ...(fresh.length ? { newConnect: fresh.length === 1 && fresh[0] === '1' } : {}),
    };
  }
  return null;
}

/** The message after coming back connected: who, until when, and what happened to posts on hold. */
export function connectedBackWords(account: Pick<SocialAccount, 'network' | 'handle' | 'name' | 'signInEndsAt'>, returned: { scheduledAgain: number; stillOnHold: number }, zone: string, now: number): { words: string; newTimes: boolean } {
  const network = RULES[account.network].name;
  const { place } = RULES[account.network];
  const sentences = [
    // A place the network does not name (a Discord channel) is named next, in Builtiz.
    place && !account.name && !account.handle
      ? `${network} ${place} connected.`
      : account.signInEndsAt
      ? `${network} connected as ${shownName(account)} until ${dayWords(Date.parse(account.signInEndsAt), zone, now)}.`
      : `${network} connected as ${shownName(account)}.`,
  ];
  // Threads sets no end at connect: a private profile's 90 days are said here, since the row can't say them yet.
  if (account.network === 'threads' && !account.signInEndsAt) sentences.push(`If your profile is private, Threads asks you to sign in again every ${RULES.threads.signInDays} days.`);
  if (returned.scheduledAgain === 1) sentences.push('1 post is scheduled again.');
  else if (returned.scheduledAgain > 1) sentences.push(`${returned.scheduledAgain} posts are scheduled again.`);
  if (returned.stillOnHold === 1) sentences.push('1 post needs a new time.');
  else if (returned.stillOnHold > 1) sentences.push(`${returned.stillOnHold} posts need a new time.`);
  return { words: sentences.join(' '), newTimes: returned.stillOnHold > 0 };
}

/**
 * The message after coming back without a connection, and whether "Try again" is worth offering. Not after a
 * reconnect as someone else: a plain Try again would connect that other person as a new account.
 */
export function refusedBackWords(network: PostNetwork, problem: ReturnProblem, reconnect = false): { words: string; tryAgain: boolean } {
  const name = RULES[network].name;
  switch (problem) {
    case 'not_offered':
      return { words: `${name} connections are unavailable for this workspace. Nothing was connected.`, tryAgain: false };
    case 'connection_changed':
      return { words: `This ${name} sign-in is no longer current. Nothing was connected.`, tryAgain: false };
    case 'canceled':
      return { words: `You canceled on ${possessive(name)} page. Nothing was connected.`, tryAgain: false };
    case 'took_too_long':
      return { words: `That sign-in ran out of time, or was already used. Nothing was connected.`, tryAgain: false };
    case 'posting_not_allowed':
      return reconnect
        ? { words: `${name} didn't give Builtiz permission to post. Nothing was connected. Review your account permissions before reconnecting.`, tryAgain: false }
        : { words: `${name} didn't give Builtiz permission to post, so nothing was connected. Try again, and allow Builtiz on ${possessive(name)} page.`, tryAgain: true };
    case 'other_account':
      if (RULES[network].place) {
        const place = RULES[network].place;
        return { words: `You picked another ${name} ${place} on ${possessive(name)} page, not the one you asked to reconnect. Nothing was connected. Press Reconnect again, and pick the same ${name} ${place}.`, tryAgain: false };
      }
      return { words: `You signed in to ${name} as someone else, not the account you asked to reconnect. Nothing was connected. Sign out of ${name}, then press Reconnect again.`, tryAgain: false };
    case 'account_cannot_post': {
      const blocked = cannotPostWords(network);
      return { words: `${blocked.what} Nothing was connected. ${blocked.next}`, tryAgain: false };
    }
    case 'limited':
      return { words: `${name} asked Builtiz to wait. Nothing was connected. Try again in ${RULES[network].signInWaitMinutes ?? 10} minutes.`, tryAgain: false };
    case 'no_professional_account':
      return { words: `${name} didn't share a business or creator account, so nothing was connected. Builtiz posts only to those. In ${possessive(name)} settings, choose \"Account type and tools\" to switch, then try again.`, tryAgain: true };
    case 'several_accounts':
      if (network === 'youtube') return { words: 'We found more than one YouTube channel. Nothing was connected. Try again and choose one.', tryAgain: true };
      return { words: `You shared more than one ${name} account, so nothing was connected. Try again, and pick one account. Each account is connected on its own.`, tryAgain: true };
    case 'already_connected':
      return reconnect
        ? { words: `The ${name} account you shared is already connected. Nothing was changed. Check which account needs reconnecting.`, tryAgain: false }
        : { words: `The ${name} account you shared is connected already, so nothing changed. To connect another, pick it on Meta's page.`, tryAgain: true };
    case 'needs_plan':
      return { words: `${name} needs a plan. Nothing was connected.`, tryAgain: false };
    case 'plan_accounts_used':
      return { words: `Your plan's ${name} accounts are all connected. Nothing was connected. Disconnect one to connect another.`, tryAgain: false };
    default:
      return { words: `Builtiz couldn't reach ${name}. Nothing was connected. Try again in 1 minute.`, tryAgain: true };
  }
}

/** Choose recovery before offering an action that could start a new connection. */
export function refusedReturnAction(returned: RefusedReturn): 'none' | 'account' | 'accounts' | 'retry' {
  if (returned.problem === 'canceled') return 'none';
  if (connectionChangedDuringSignIn(returned.problem)) return 'accounts';
  if (returned.repairAccount && returned.newConnect === undefined) return 'account';
  if (returned.repairAccount !== undefined || returned.newConnect !== true || returned.problem === 'took_too_long' || returned.problem === 'other_account') return 'accounts';
  if (!refusedBackWords(returned.network, returned.problem).tryAgain) return 'none';
  return RULES[returned.network].signIn === 'network-page' ? 'retry' : 'accounts';
}

/** The repair hint can only identify an account on the current owner's list and the network that returned. */
export function returnRepairAccount(returned: RefusedReturn, accounts: readonly SocialAccount[]): SocialAccount | undefined {
  return accounts.find(account =>
    account.id === returned.repairAccount && account.network === returned.network && account.state !== 'disconnected',
  );
}

/** True from 7 days before a connected account's sign-in ends. */
export function endsSoon(account: Pick<SocialAccount, 'state' | 'signInEndsAt'>, now: number): boolean {
  if (account.state !== 'connected' || !account.signInEndsAt) return false;
  return Date.parse(account.signInEndsAt) - now <= ENDS_SOON_DAYS * DAY_MS;
}

/** The line under a connected account whose sign-in has an end: until when, and from 7 days before, what to do. */
export function untilWords(account: Pick<SocialAccount, 'state' | 'network' | 'signInEndsAt'>, zone: string, now: number): string | null {
  if (account.state !== 'connected' || !account.signInEndsAt) return null;
  const when = dayWords(Date.parse(account.signInEndsAt), zone, now);
  if (endsSoon(account, now)) return `${RULES[account.network].name} asks you to sign in again by ${when}.`;
  return `Signed in until ${when}.`;
}

/** The banner's words for the account whose sign-in ends soonest, when no account needs reconnecting. */
export function endsSoonBanner(accounts: readonly SocialAccount[], zone: string, now: number): { words: string; accountId: string } | null {
  const soonest = accounts.filter((account) => endsSoon(account, now)).sort((a, b) => Date.parse(a.signInEndsAt!) - Date.parse(b.signInEndsAt!))[0];
  if (!soonest) return null;
  const name = RULES[soonest.network].name;
  return {
    words: `${name} asks you to sign in again by ${dayWords(Date.parse(soonest.signInEndsAt!), zone, now)}, so Builtiz can keep posting as ${shownName(soonest)}.`,
    accountId: soonest.id,
  };
}
