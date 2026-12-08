/**
 * The check before Schedule, for a network that counts an account's posts (X: posts with links a month, posts a day):
 * which chosen accounts the API is asked about, and what the rail says of each answer. Plain code with tests
 * (schedule-checks.test.ts); the composer asks once typing has stopped (lib/use-schedule-checks.ts).
 */
import type { PlaceCheck, SocialNetwork } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import { article } from './network-words';
import { rowWords } from './schedule-times';

const DAY_MS = 86_400_000;

/** The chosen accounts on a network that counts, each with the words it would post. */
export function placesToCheck(
  chosen: ReadonlyArray<{ id: string; network: SocialNetwork; state: string }>,
  counted: readonly SocialNetwork[],
  wordsOf: (network: SocialNetwork) => string,
): Array<{ socialAccountId: string; text: string }> {
  return chosen.filter((account) => account.state === 'connected' && counted.includes(account.network)).map((account) => ({ socialAccountId: account.id, text: wordsOf(account.network) }));
}

/**
 * Why an account is left out, as its row and the main button say it: the fact, naming the account, and the fix. With
 * the person's zone, it says when posts come back in their own time: X counts days and months in UTC, so "that day"
 * or "this month" in their words could be the wrong one.
 */
export function leftOutSentence(
  network: SocialNetwork,
  leftOut: NonNullable<PlaceCheck['leftOut']>,
  account: string,
  now = false,
  when?: { zone: string; now: number },
  /** Another network is chosen too: the fix for used-up posts with links is a version of its own without the link. */
  withOthers = false,
): string {
  const name = RULES[network].name;
  const { fact, action } = said(network, leftOut, account, now, when, withOthers);
  // A new account's smaller day count is the reason: said before what to do.
  const young = leftOut.problem === 'daily_cap' && leftOut.firstWeekPerDay ? ` In its first week on Builtiz, ${account} posts at most ${leftOut.firstWeekPerDay} times a day on ${name}.` : '';
  return `${fact}${young} ${action}`;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** The month a plan's count is used up for, and the month it starts again, from the reset instant (a UTC month's start). */
export function planMonths(resetAt: number): { used: string; next: string } | null {
  if (!Number.isFinite(resetAt)) return null;
  return { used: MONTHS[new Date(resetAt - 1).getUTCMonth()]!, next: MONTHS[new Date(resetAt).getUTCMonth()]! };
}

function said(
  network: SocialNetwork,
  leftOut: NonNullable<PlaceCheck['leftOut']>,
  account: string,
  now: boolean,
  when: { zone: string; now: number } | undefined,
  withOthers: boolean,
): { fact: string; action: string } {
  const name = RULES[network].name;
  // Only while the reset is the next one: a full day next week leaves the days before it free, so "until" would mislead.
  const resetAt = leftOut.until ? Date.parse(leftOut.until) : NaN;
  const soon = when !== undefined && resetAt - when.now <= (leftOut.problem === 'daily_cap' ? DAY_MS : 31 * DAY_MS);
  const until = soon ? rowWords(resetAt, when.zone, when.now).replace(/^(Today|Tomorrow)/, (day) => day.toLowerCase()) : null;
  // The person's plan (billing on): Free has no X; a plan's posts for the month are used.
  if (leftOut.problem === 'needs_plan') return { fact: `${name} needs a plan, so this will not post there.`, action: 'Post it on your other networks.' };
  if (leftOut.problem === 'plan_used') {
    const what = network === 'x' ? `${name} posts` : 'posts';
    if (until) return { fact: `Your plan has no ${what} left until ${until}, so this will not post on ${name}.`, action: 'Choose a later time.' };
    // The month by name: counts follow the month in universal time, so "this month" could be the wrong one (a post
    // months ahead, a person far from universal time).
    const months = planMonths(resetAt);
    if (months) return { fact: `Your plan's ${what} for ${months.used} (in universal time) are used, so this will not post on ${name}.`, action: `Schedule it for ${months.next} or later.` };
    return { fact: `Your plan's ${what} for this month are used, so this will not post on ${name}.`, action: 'Schedule it for next month.' };
  }
  if (leftOut.problem === 'allowance_used') {
    const without = withOthers ? `Write ${article(name)} ${name} version without the link` : 'Remove the link';
    if (until) return { fact: `${account} has no ${name} posts with links left until ${until}, so this will not post there.`, action: `${without}, or choose a later time.` };
    return { fact: `${account} used all its ${name} posts with links for this month, so this will not post there.`, action: `${without}, or schedule it for next month.` };
  }
  // Post now chose no day: the count is today's.
  if (now) return until ? { fact: `${account} has no ${name} posts left until ${until}, so this did not post there.`, action: 'Schedule it for later.' } : { fact: `${account} has no ${name} posts left today, so this did not post there.`, action: 'Schedule it for another day.' };
  if (until) return { fact: `${account} has no ${name} posts left until ${until}, so this will not post there.`, action: 'Choose a later time.' };
  return { fact: `${account} has no ${name} posts left for that day, so this will not post there.`, action: 'Choose another day.' };
}

/** What a post uses of an allowance, shown where it is spent: "This is post 1 of your 25 X posts with links this month." */
export function usesWords(network: SocialNetwork, uses: NonNullable<PlaceCheck['uses']>): string {
  return `This is post ${uses.used} of your ${uses.of} ${RULES[network].name} posts with links this month.`;
}

/**
 * What a post uses, shown where it is spent: the allowance alone ("This is post 1 of your 25 X posts with links this
 * month."), or with billing on the plan's month beside it ("Post 12 of your 150 X posts this month, 3 of your 25 with
 * links."; on Free elsewhere, "Post 4 of your 15 posts this month."). Null when it uses nothing counted.
 */
export function spendWords(network: SocialNetwork, check: Pick<PlaceCheck, 'uses' | 'planUses'>): string | null {
  const plan = check.planUses ?? null;
  if (!plan) return check.uses ? usesWords(network, check.uses) : null;
  const what = network === 'x' ? `${RULES[network].name} posts` : 'posts';
  const links = check.uses ? `, ${check.uses.used} of your ${check.uses.of} with links` : '';
  return `Post ${plan.used} of your ${plan.of} ${what} this month${links}.`;
}

/**
 * At the press the accounts are read again from the API, which knows nothing of the check's answers. Schedule keeps
 * each account's answer, so one the check left out is not sent (the API would leave it out too, and say so as news).
 * Only answers about exactly this press: the same words and accounts (`exactAt` is set)
 * and the same minute. Otherwise (Post now, a time just changed, words still being asked about) the API decides.
 */
export function keepCheckAnswers<T extends { id: string }>(current: readonly T[], shown: ReadonlyArray<{ id: string; leftOut?: string | null }>, at: number | 'now', exactAt: number | null): Array<T & { leftOut?: string | null }> {
  if (at === 'now' || exactAt === null || Math.floor(at / 60_000) !== Math.floor(exactAt / 60_000)) return [...current];
  return current.map((account) => {
    const leftOut = shown.find((one) => one.id === account.id)?.leftOut;
    return leftOut ? { ...account, leftOut } : account;
  });
}

/**
 * What one ask is about: the draft, the places with their words, and the minute the bar shows. A change to any asks
 * again (once typing stops); the same ask is never sent twice in a row. Null when there is nothing to ask.
 */
export function checkKey(draftId: string | null, places: ReadonlyArray<{ socialAccountId: string; text: string }>, publishAt: number): string | null {
  if (!draftId || places.length === 0) return null;
  return JSON.stringify([draftId, places, Math.floor(publishAt / 60_000)]);
}
