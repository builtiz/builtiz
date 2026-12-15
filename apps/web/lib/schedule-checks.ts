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
/** Said wherever a post with images is counted among X's posts with links. */
const IMAGES_COUNT = 'A post with images counts as one with a link.';

/**
 * The chosen accounts on a network that counts, each with the words and the number of images it would post (X counts a
 * post with images as one with a link): what the screen shows, so a change to either asks again.
 */
export function placesToCheck(
  chosen: ReadonlyArray<{ id: string; network: SocialNetwork; state: string }>,
  counted: readonly SocialNetwork[],
  wordsOf: (network: SocialNetwork) => string,
  imagesOf: (network: SocialNetwork) => number = () => 0,
): Array<{ socialAccountId: string; text: string; imageCount: number }> {
  return chosen.filter((account) => account.state === 'connected' && counted.includes(account.network)).map((account) => ({ socialAccountId: account.id, text: wordsOf(account.network), imageCount: imagesOf(account.network) }));
}

/** Whether the person's plan left the account out (its posts, its posts with links, or no X on it), not the account's own count. */
export function leftOutByPlan(leftOut: PlaceCheck['leftOut']): boolean {
  return leftOut !== null && (leftOut.problem === 'plan_used' || leftOut.problem === 'needs_plan' || (leftOut.problem === 'allowance_used' && leftOut.planCount === true));
}

/**
 * Why an account is left out, as its row and the main button say it: the fact, naming the account, and the fix. With
 * the person's zone, it says when posts come back in their own time: X counts its days in UTC, and a month is the
 * person's own (from the sign-up or the plan), so "that day" or "this month" in their words could be the wrong one.
 */
export function leftOutSentence(
  network: SocialNetwork,
  leftOut: NonNullable<PlaceCheck['leftOut']>,
  account: string,
  now = false,
  when?: { zone: string; now: number },
  /** Another network is chosen too: the fix for used-up posts with links is a version of its own without the link. */
  withOthers = false,
  /** Another chosen account on this network still posts: a full plan month names this account, not the network. */
  partly = false,
): string {
  const name = RULES[network].name;
  const { fact, action } = said(network, leftOut, account, now, when, withOthers, partly);
  // A post with images counted among the posts with links: why, said with the fact, before what to do.
  if (leftOut.problem === 'allowance_used' && leftOut.images) return `${fact} ${IMAGES_COUNT} ${action}`;
  // A new account's smaller day count is the reason: said before what to do.
  const young = leftOut.problem === 'daily_cap' && leftOut.firstWeekPerDay ? ` In its first week on Builtiz, ${account} posts at most ${leftOut.firstWeekPerDay} times a day on ${name}.` : '';
  return `${fact}${young} ${action}`;
}

function said(
  network: SocialNetwork,
  leftOut: NonNullable<PlaceCheck['leftOut']>,
  account: string,
  now: boolean,
  when: { zone: string; now: number } | undefined,
  withOthers: boolean,
  partly: boolean,
): { fact: string; action: string } {
  const name = RULES[network].name;
  const resetAt = leftOut.until ? Date.parse(leftOut.until) : NaN;
  const monthly = leftOut.problem === 'plan_used' || leftOut.problem === 'allowance_used';
  // A day's count says "until" only while the reset is the next one: a full day next week leaves the days before it
  // free. A month's count is the person's own month (Register 11 Dec 2026, 8): its end is said however far ahead.
  const soon = when !== undefined && Number.isFinite(resetAt) && (monthly || resetAt - when.now <= DAY_MS);
  const until = soon ? dayWords(resetAt, when) : null;
  // A full month that starts later than now: said with its start, so the days before it are plainly free.
  const fromAt = leftOut.from ? Date.parse(leftOut.from) : NaN;
  const from = until && when && Number.isFinite(fromAt) && fromAt > when.now ? dayWords(fromAt, when) : null;
  // The person's plan (billing on): Free has no X; a plan's posts for the month are used.
  if (leftOut.problem === 'needs_plan') return { fact: `${name} needs a plan, so this will not post there.`, action: 'Post it on your other networks.' };
  if (leftOut.problem === 'plan_used') {
    const what = network === 'x' ? `${name} posts` : 'posts';
    const outcome = partly ? `${account} will not post this on ${name}` : `this will not post on ${name}`;
    if (from) return { fact: `Your plan does not cover more ${what} from ${from} to ${until}, so ${outcome}.`, action: 'Choose an earlier or later time.' };
    if (until) return { fact: `Your plan does not cover more ${what} until ${until}, so ${outcome}.`, action: 'Choose a later time.' };
    return { fact: `Your plan does not cover more ${what} in this post's month, so ${outcome}.`, action: 'Choose a later time.' };
  }
  if (leftOut.problem === 'allowance_used') {
    // Counted for its images alone (X counts a post with images as one with a link): the fix is posting it without them.
    const without = leftOut.images === 'alone' ? `Post it on ${name} without images` : leftOut.images === 'and_link' ? `Remove the link and post it on ${name} without images` : withOthers ? `Write ${article(name)} ${name} version without the link` : 'Remove the link';
    if (leftOut.planCount) {
      const outcome = partly ? `${account} will not post this on ${name}` : `this will not post on ${name}`;
      if (from) return { fact: `Your plan does not cover more ${name} posts with links from ${from} to ${until}, so ${outcome}.`, action: `${without}, or choose an earlier or later time.` };
      if (until) return { fact: `Your plan does not cover more ${name} posts with links until ${until}, so ${outcome}.`, action: `${without}, or choose a later time.` };
      return { fact: `Your plan does not cover more ${name} posts with links in this post's month, so ${outcome}.`, action: `${without}, or choose a later time.` };
    }
    if (from) return { fact: `${account} has no ${name} posts with links left from ${from} to ${until}, so this will not post there.`, action: `${without}, or choose an earlier or later time.` };
    if (until) return { fact: `${account} has no ${name} posts with links left until ${until}, so this will not post there.`, action: `${without}, or choose a later time.` };
    return { fact: `${account} used all its ${name} posts with links for this post's month, so this will not post there.`, action: `${without}, or choose a later time.` };
  }
  // Post now chose no day: the count is today's.
  if (now) return until ? { fact: `${account} has no ${name} posts left until ${until}, so this did not post there.`, action: 'Schedule it for later.' } : { fact: `${account} has no ${name} posts left today, so this did not post there.`, action: 'Schedule it for another day.' };
  if (until) return { fact: `${account} has no ${name} posts left until ${until}, so this will not post there.`, action: 'Choose a later time.' };
  return { fact: `${account} has no ${name} posts left for that day, so this will not post there.`, action: 'Choose another day.' };
}

/** A time inside a sentence, in the person's zone: "today, 4:05 PM", "tomorrow, 9:00 AM", "Thu, Jan 14, 9:00 AM". */
function dayWords(instant: number, when: { zone: string; now: number }): string {
  return rowWords(instant, when.zone, when.now).replace(/^(Today|Tomorrow|Yesterday)/, (day) => day.toLowerCase());
}

/**
 * When a month's count starts again, as its own sentence: " The count starts again Thu, Jan 14, 9:00 AM." when the
 * answer gives the month's end and the zone is known (the person's own month, Register 11 Dec 2026, 8), else nothing:
 * "this month" could name the wrong month for a post far ahead.
 */
function againWords(monthUntil: string | undefined, when: { zone: string; now: number } | undefined): string {
  const at = monthUntil ? Date.parse(monthUntil) : NaN;
  return when && Number.isFinite(at) ? ` The count starts again ${dayWords(at, when)}.` : '';
}

/** What a post uses of an allowance, shown where it is spent: "This is post 1 of your 25 X posts with links. The count starts again Thu, Jan 14, 9:00 AM." */
export function usesWords(network: SocialNetwork, uses: NonNullable<PlaceCheck['uses']>, monthUntil?: string, when?: { zone: string; now: number }): string {
  return `This is post ${uses.used} of your ${uses.of} ${RULES[network].name} posts with links.${uses.images ? ` ${IMAGES_COUNT}` : ''}${againWords(monthUntil, when)}`;
}

/**
 * What a post uses, shown where it is spent: the allowance alone ("This is post 1 of your 25 X posts with links. The
 * count starts again Thu, Jan 14, 9:00 AM."), or with billing on the plan's month beside it ("Post 12 of your 150 X
 * posts, 3 of your 25 with links. The count starts again …"; on Free elsewhere, "Post 4 of your 15 posts. …"). Null
 * when it uses nothing counted.
 */
export function spendWords(network: SocialNetwork, check: Pick<PlaceCheck, 'uses' | 'planUses' | 'monthUntil'>, when?: { zone: string; now: number }): string | null {
  const plan = check.planUses ?? null;
  if (!plan) return check.uses ? usesWords(network, check.uses, check.monthUntil, when) : null;
  const what = network === 'x' ? `${RULES[network].name} posts` : 'posts';
  const links = check.uses ? `, ${check.uses.used} of your ${check.uses.of} with links` : '';
  const pictured = check.uses?.images ? ` ${IMAGES_COUNT}` : '';
  return `Post ${plan.used} of your ${plan.of} ${what}${links}.${pictured}${againWords(check.monthUntil, when)}`;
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
export function checkKey(draftId: string | null, places: ReadonlyArray<{ socialAccountId: string; text: string; imageCount?: number }>, publishAt: number): string | null {
  if (!draftId || places.length === 0) return null;
  return JSON.stringify([draftId, places, Math.floor(publishAt / 60_000)]);
}
