/**
 * The rail beside the words ("Posting to"): one mark per connected network, the one count of what will post, and
 * what is left out, as plain code with tests (network-rail.test.ts). The rail only shows what this answers.
 *
 * The rules:
 * - The network is the unit. A mark turns a whole network on (the accounts it had last on this post, else all of
 *   them) or off. Its accounts are one press away, under the marks.
 * - An account with a post of this draft that waits or went out stays pressed: a network turned off, All or None
 *   never takes it off (its own chip does, with Undo).
 * - One count everywhere, of what will post: "N accounts on M networks". A chosen network whose words cannot go
 *   (too long, an empty version) is left out, said on a second line, "K left out", with the fixes. Why a network is
 *   left out is the same sentence the main button reads (`whatFits` in schedule-actions.ts).
 * - Red is only for what the person can fix: words too long, an empty version, an account to reconnect. An account
 *   to reconnect is not left out: its post waits on hold until the person reconnects.
 * - The rail's width is the person's: 360 px at first, from 320 to 560, and the words never under 480.
 */

import { SOCIAL_NETWORKS, type DraftVersions, type Post, type SocialAccount, type SocialNetwork } from '@builtiz/contracts';
import { overLimit, RULES, type ImageProblem } from '@builtiz/connectors/rules';
import { imageFixesFor, imageFixWords, imageTag, type ImageFix } from './draft-images';
import { article, counters, formattedFor, limitsOf, wordsFor } from './network-words';
import type { ChipState } from './post-targets';
import { whatFits, WRITE_FIRST, type FitDraft, type TargetAccount } from './schedule-actions';
import { shownName } from './shown-name';

type Words = FitDraft;
type RailAccount = TargetAccount & Pick<SocialAccount, 'state'>;
type RailPost = Pick<Post, 'state' | 'socialAccount'>;

/** Why a chosen network will not take the post as it is: `over` and `empty` leave it out; `reconnect` waits on hold. */
export interface NetworkProblem {
  /** `counted`: the network's own count of the account's posts leaves it out (X's allowance or daily cap). */
  /** `images`: the network's image rules leave it out (`image` says which). */
  /** `details`: the network's own choices are still to make (TikTok's who can see it, YouTube's title), in its tab. */
  kind: 'over' | 'empty' | 'reconnect' | 'counted' | 'images' | 'details';
  /** For `images`: the rule that stops it, which decides the fixes. */
  image?: ImageProblem;
  /** Characters over, for `over`. */
  by: number;
  /** For `counted`: the posts with links are used up, not the day's posts, so words without the link would go. */
  links?: boolean;
  /** For `counted`: the posts with links are used up and this one has images, which count as a link: it goes without them (and without its link, with `links`). */
  withImages?: boolean;
  /** On X, posts with images draw from the same allowance as posts with links. */
  imagesShareLinkLimit?: true;
  /** `counted` by the person's plan, not by the account's own count: said in the plan's words. */
  plan?: boolean;
  /** True when the post will not go there (the count leaves it out). */
  leftOut: boolean;
  /** The whole sentence, as the main button and the left-out list say it. */
  sentence: string;
  /**
   * The accounts left out (ids). All of the network's chosen accounts, or only some when a limit is the account's
   * own (a Mastodon server's text limit, X's count per account): the others still get the post.
   */
  accounts: string[];
}

export interface RailNetwork<T extends RailAccount = RailAccount> {
  network: SocialNetwork;
  /** Its accounts' chips, in the list's order. */
  accounts: ChipState<T>[];
  /** Accounts pressed (chosen, or holding a post of this draft). */
  on: number;
  total: number;
  /** For the mark as a checkbox: on, off, or some of its accounts. */
  checked: 'true' | 'false' | 'mixed';
  /** Only for a network that is on. */
  problem: NetworkProblem | null;
  /** The short reason shown in Preview and in the rail unless the tile needs a shorter label. */
  tag: string | null;
  /** True when the network has words of its own. */
  own: boolean;
  /** Characters left on its words (negative when over). */
  left: number;
  /** Its state in words, after its name: for screen readers and the hint line under the marks. */
  state: string;
  /** What the post uses of an allowance there, as a sentence ("This is post 1 of your 25 X posts with links or images. The count starts again …"). */
  uses: string | null;
}

const number = (value: number) => value.toLocaleString('en-US');
const accountsWords = (count: number) => (count === 1 ? '1 account' : `${number(count)} accounts`);
const networksWords = (count: number) => (count === 1 ? '1 network' : `${number(count)} networks`);
const order = (network: SocialNetwork) => SOCIAL_NETWORKS.indexOf(network);

/** A post that waits for its time or went out: its account stays on this post whatever the rail does. */
const livePost = (post: RailPost) => post.state !== 'failed' && post.state !== 'on_hold';

export function problemOf<T extends RailAccount>(network: SocialNetwork, pressed: readonly ChipState<T>[], draft: Words, posts: readonly RailPost[]): NetworkProblem | null {
  const free = pressed.filter((chip) => !chip.locked).map((chip) => chip.account);
  if (free.length === 0) return null;
  // The same answer the main button reads, so the rail and the button never disagree.
  const left = whatFits(free, draft, posts).left.filter((row) => row.reason !== WRITE_FIRST);
  const first = left[0];
  if (first) {
    const accounts = left.map((row) => row.account.id);
    const own = typeof draft.versions[network] === 'string';
    // The tag is of the first account left out, the same one the first sentence is about.
    const by = overLimit(network, wordsFor(network, draft), first.account.textMax, formattedFor(network, draft));
    // Each account left out for a reason of its own says it: one sentence per reason.
    const sentence = [...new Set(left.map((row) => row.reason))].join(' ');
    // The words fit and the images do not: the fixes are about the images.
    if (first.image) return { kind: 'images', image: first.image, by: first.image.kind === 'text_too_long' ? first.image.length - first.image.max : 0, leftOut: true, sentence, accounts };
    if (first.details) return { kind: 'details', by: 0, leftOut: true, sentence, accounts };
    // Left out by the network's own count of the account's posts (X's allowance or daily cap), not by the words.
    if (by <= 0 && first.account.leftOut) {
      const links = first.account.leftOutLinks;
      const withImages = network === 'x' && first.account.leftOutImages;
      return {
        kind: 'counted', by: 0, leftOut: true, sentence, accounts,
        ...(links ? { links: true } : {}),
        ...(withImages ? { withImages: true } : {}),
        ...(network === 'x' && (links || withImages) ? { imagesShareLinkLimit: true } : {}),
        ...(first.account.leftOutPlan ? { plan: true } : {}),
      };
    }
    return { kind: own && wordsFor(network, draft).trim() === '' ? 'empty' : 'over', by: Math.max(by, 0), leftOut: true, sentence, accounts };
  }
  if (free.some((account) => account.state === 'needs_reconnecting')) {
    return { kind: 'reconnect', by: 0, leftOut: false, sentence: `${RULES[network].name} needs reconnecting, so its post will wait on hold until you reconnect.`, accounts: [] };
  }
  return null;
}

const TAG: Record<NetworkProblem['kind'], (problem: NetworkProblem) => string> = {
  over: (problem) => `${number(problem.by)} over`,
  empty: () => 'No words',
  reconnect: () => 'Reconnect',
  // The plan's words are one wording everywhere (docs/ui-copy.md): never a count of posts left.
  counted: (problem) => {
    if (problem.plan) return 'Not covered by your plan';
    if (problem.imagesShareLinkLimit) return 'Link or image limit';
    return problem.links ? 'Link limit' : 'No posts left';
  },
  images: (problem) => imageTag(problem.image!),
  details: () => 'Choose',
};

/** The few words of a problem itself ("129 over"), whoever it leaves out. */
export const problemTag = (problem: NetworkProblem) => TAG[problem.kind](problem);

/** The tile has room for a shorter label. Preview and confirmation use the descriptive tag. */
export function railTileTag({ on, problem, tag }: Pick<RailNetwork, 'on' | 'problem' | 'tag'>): string | null {
  if (problem?.kind === 'counted' && problem.accounts.length === on) {
    if (problem.plan) return 'Plan';
    if (problem.links || problem.withImages) return 'Limit';
  }
  return tag;
}

/** One entry per connected network, in one fixed order, from the chips (lib/post-targets.ts `chipStates`). */
export function railNetworks<T extends RailAccount>(chips: readonly ChipState<T>[], draft: Words, posts: readonly RailPost[] = []): RailNetwork<T>[] {
  const networks = [...new Set(chips.map((chip) => chip.account.network))].sort((a, b) => order(a) - order(b));
  return networks.map((network) => {
    const accounts = chips.filter((chip) => chip.account.network === network);
    const pressed = accounts.filter((chip) => chip.pressed);
    const on = pressed.length;
    const total = accounts.length;
    const problem = on > 0 ? problemOf(network, pressed, draft, posts) : null;
    const own = typeof draft.versions[network] === 'string';
    // Counted to the shortest limit of the pressed accounts that get the post (each Mastodon server sets its own), else the network's.
    const goes = pressed.filter((chip) => !problem?.accounts.includes(chip.account.id)).map((chip) => chip.account);
    const [count] = counters([network], draft, limitsOf(goes.length > 0 ? goes : pressed.map((chip) => chip.account), draft));
    const left = count!.over > 0 ? -count!.over : count!.limit - count!.used;
    // What the post uses of an allowance there, said where it is spent (X's posts with links).
    const uses = goes.map((account) => account.uses).find(Boolean) ?? null;
    const some = !!problem?.leftOut && problem.accounts.length < on;
    const tag = !problem ? null : some ? `${number(problem.accounts.length)} left out` : problemTag(problem);
    const state =
      on === 0
        ? `Off · ${accountsWords(total)}`
        : (some ? `${number(left)} left · ${accountsWords(problem!.accounts.length)} left out` : stateWords(problem, left, own)) + (on < total ? (RULES[network].onePerPost && on === 1 ? ` · as ${shownName(goes[0] ?? pressed[0]!.account)}` : ` · ${on} of ${total} accounts`) : '') + (uses && !problem?.leftOut ? ` · ${uses.replace(/\.$/, '')}` : '');
    return { network, accounts, on, total, checked: on === 0 ? 'false' : on < total ? 'mixed' : 'true', problem, tag, own, left, state, uses };
  });
}

function stateWords(problem: NetworkProblem | null, left: number, own: boolean): string {
  if (problem?.kind === 'images') return imageTag(problem.image!).toLowerCase();
  if (problem?.kind === 'details') return 'choices to make';
  if (problem?.kind === 'counted') {
    if (problem.links || problem.withImages) {
      const limit = problem.imagesShareLinkLimit
        ? 'monthly limit reached for posts with links or images'
        : 'monthly limit reached for posts with links';
      return problem.plan ? `not covered by your plan · ${limit}` : limit;
    }
    return problem.plan ? 'not covered by your plan' : 'no posts left';
  }
  if (problem) return problem.kind === 'over' ? `${number(problem.by)} over` : problem.kind === 'empty' ? 'its version is empty' : 'needs reconnecting';
  return `${number(left)} left${own ? ' · own words' : ''}`;
}

/** The accounts that will get the post: pressed, and not left out. */
const goingAccounts = <T extends RailAccount>(one: RailNetwork<T>) => one.accounts.filter((chip) => chip.pressed && !(one.problem?.leftOut && one.problem.accounts.includes(chip.account.id))).map((chip) => chip.account);

/** The chosen networks with an account the post will not go to, with why. */
export function leftOutOf<T extends RailAccount>(rail: readonly RailNetwork<T>[]): RailNetwork<T>[] {
  return rail.filter((one) => one.on > 0 && one.problem?.leftOut);
}

/**
 * The count, once for the whole screen: what will post. `line` is the first line ("2 accounts on 2 networks",
 * "@name on Bluesky", "Nowhere yet"); `leftOut` is how many chosen accounts will not get it (the second line).
 */
export function countLine<T extends RailAccount>(rail: readonly RailNetwork<T>[]): { line: string; leftOut: number } {
  if (rail.length === 0) return { line: 'No social account yet', leftOut: 0 };
  const nets = rail.filter((one) => goingAccounts(one).length > 0);
  const accounts = nets.flatMap(goingAccounts);
  const leftOut = leftOutAccounts(rail);
  if (accounts.length === 0) return { line: 'Nowhere yet', leftOut };
  if (accounts.length === 1) return { line: `${shownName(accounts[0]!)} on ${RULES[accounts[0]!.network].name}`, leftOut };
  return { line: `${accountsWords(accounts.length)} on ${nets.length === 1 ? RULES[nets[0]!.network].name : networksWords(nets.length)}`, leftOut };
}

/** "2 left out", and its name for screen readers, which says what a press does. */
export function leftOutWords(count: number, open: boolean): { words: string; label: string } {
  return { words: `${number(count)} left out`, label: `${number(count)} left out. ${open ? 'Hide' : 'Show'} why` };
}

/** What fixes a left-out network, one press each. `write` is offered only when another chosen network shares the words. */
export type Fix = 'write' | 'edit' | 'shared' | ImageFix;

export function fixesFor<T extends RailAccount>(one: RailNetwork<T>, chosenNetworks: number): Fix[] {
  if (!one.problem?.leftOut) return [];
  // A full day is fixed by another time, said in the sentence. Used-up link posts are fixed by words without the
  // link: with another network chosen, an X version drops it there alone.
  // Images count as a link on X: going without them fixes it, with the link gone too when it has one.
  if (one.problem.kind === 'counted') {
    const words: Fix[] = one.problem.links && chosenNetworks > 1 ? [one.own ? 'edit' : 'write'] : [];
    return one.problem.withImages ? ['no_images', ...words] : words;
  }
  if (one.problem.kind === 'images') {
    const fixes: Fix[] = imageFixesFor(one.problem.image!);
    // Words too long only with images (Telegram's caption): its own shorter words fix it too.
    return one.problem.image!.kind === 'text_too_long' ? [one.own ? 'edit' : 'write', ...fixes] : fixes;
  }
  if (one.problem.kind === 'empty') return ['shared'];
  // Made in the network's own tab.
  if (one.problem.kind === 'details') return ['choose'];
  if (one.own) return ['edit'];
  return chosenNetworks > 1 ? ['write'] : [];
}

/** The words of a fix's button. */
export function fixWords(fix: Fix, network: SocialNetwork): string {
  const name = RULES[network].name;
  if (fix === 'write') return `Write ${article(name)} ${name} version`;
  if (fix === 'edit') return `Edit the ${name} version`;
  if (fix === 'no_images' || fix === 'no_video' || fix === 'shorten' || fix === 'choose') return imageFixWords(fix, network);
  return 'Use the shared words again';
}

/** Over the left-out list. */
export function leftOutHeading(count: number): { title: string; line: string; button: string } {
  return {
    title: `Left out · ${accountsWords(count)}`,
    line: count === 1 ? 'This account is chosen, but this post will not go to it.' : 'These accounts are chosen, but this post will not go to them.',
    button: count === 1 ? 'Post without it' : 'Post without them',
  };
}

/** How many chosen accounts are left out, over the whole rail. */
export function leftOutAccounts<T extends RailAccount>(rail: readonly RailNetwork<T>[]): number {
  return leftOutOf(rail).reduce((sum, one) => sum + (one.problem?.accounts.length ?? 0), 0);
}

// ---------------------------------------------------------------------------------------------------------
// Choosing: each answers the whole set of chosen ids, so one Undo puts back the set before
// ---------------------------------------------------------------------------------------------------------

/** The accounts of a network last on this post, kept while the post is open, so turning it on again restores them. */
export type LastOn = Partial<Record<SocialNetwork, string[]>>;

const choosable = <T extends RailAccount>(one: RailNetwork<T>) => one.accounts.filter((chip) => chip.account.state !== 'disconnected' && !chip.locked).map((chip) => chip.account.id);
const chosenOf = <T extends RailAccount>(one: RailNetwork<T>, chosen: readonly string[]) => one.accounts.map((chip) => chip.account.id).filter((id) => chosen.includes(id));
/** Its accounts on for this post: chosen, or holding a post of this draft. A network that takes one per post (X) counts these. */
const onOf = <T extends RailAccount>(one: RailNetwork<T>, chosen: readonly string[]) => one.accounts.filter((chip) => chip.locked || chosen.includes(chip.account.id)).map((chip) => chip.account.id);

function networkOn<T extends RailAccount>(chosen: readonly string[], one: RailNetwork<T>, last: LastOn): string[] {
  const can = choosable(one);
  const back = (last[one.network] ?? []).filter((id) => can.includes(id));
  const add = (back.length > 0 ? back : can).filter((id) => !chosen.includes(id));
  // A network that takes one account per post (X) turns on with one: the one it had last, else its first.
  if (RULES[one.network].onePerPost) return onOf(one, chosen).length > 0 ? [...chosen] : [...chosen, ...add.slice(0, 1)];
  return [...chosen, ...add];
}

/** True when an account of the network holds a post of this draft that waits or went out: the mark cannot take it off. */
export function heldByPost<T extends RailAccount>(one: RailNetwork<T>): boolean {
  return one.accounts.some((chip) => chip.locked);
}

/** Its chosen accounts leave the set, except those holding a post (they stay on whatever the rail does). */
function networkOff<T extends RailAccount>(chosen: readonly string[], one: RailNetwork<T>, last: LastOn): { chosen: string[]; last: LastOn } {
  const held = one.accounts.filter((chip) => chip.locked).map((chip) => chip.account.id);
  const mine = chosenOf(one, chosen).filter((id) => !held.includes(id));
  return { chosen: chosen.filter((id) => !mine.includes(id)), last: mine.length > 0 ? { ...last, [one.network]: mine } : last };
}

/**
 * A press on a network's mark: off when any of its accounts is on, else on with the accounts it had last. A network
 * with a post on any of its accounts changes account by account: the press changes nothing and answers `held`, so
 * the screen opens its accounts, where each post can be taken off with Undo.
 */
export function pressNetwork<T extends RailAccount>(chosen: readonly string[], rail: readonly RailNetwork<T>[], network: SocialNetwork, last: LastOn): { chosen: string[]; last: LastOn; on: boolean; held: boolean } {
  const one = rail.find((entry) => entry.network === network);
  if (!one) return { chosen: [...chosen], last, on: false, held: false };
  if (one.on > 0 && heldByPost(one)) return { chosen: [...chosen], last, on: true, held: true };
  if (one.on > 0) return { ...networkOff(chosen, one, last), on: false, held: false };
  return { chosen: networkOn(chosen, one, last), last, on: true, held: false };
}

/** Shift and a press: every network from the one pressed before to this one takes the state that one has now. */
export function pressRange<T extends RailAccount>(chosen: readonly string[], rail: readonly RailNetwork<T>[], from: SocialNetwork, to: SocialNetwork, last: LastOn): { chosen: string[]; last: LastOn } {
  const a = rail.findIndex((one) => one.network === from);
  const b = rail.findIndex((one) => one.network === to);
  if (a < 0 || b < 0) return { chosen: [...chosen], last };
  const on = rail[a]!.on > 0;
  let next = { chosen: [...chosen], last };
  for (const one of rail.slice(Math.min(a, b), Math.max(a, b) + 1)) {
    if (on && one.on === 0) next = { chosen: networkOn(next.chosen, one, next.last), last: next.last };
    if (!on && one.on > 0 && !heldByPost(one)) next = networkOff(next.chosen, one, next.last);
  }
  return next;
}

/**
 * A drag across the marks: every network crossed takes the state the first one did not have (a drag that starts on
 * a network that is off turns them on). `changed` names the networks that changed, for the one message.
 */
export function paintNetworks<T extends RailAccount>(
  chosen: readonly string[],
  rail: readonly RailNetwork<T>[],
  networks: readonly SocialNetwork[],
  on: boolean,
  last: LastOn,
): { chosen: string[]; last: LastOn; changed: SocialNetwork[] } {
  let next = { chosen: [...chosen], last };
  const changed: SocialNetwork[] = [];
  for (const one of rail) {
    if (!networks.includes(one.network)) continue;
    if (on && one.on === 0) next = { chosen: networkOn(next.chosen, one, next.last), last: next.last };
    else if (!on && one.on > 0 && !heldByPost(one)) next = networkOff(next.chosen, one, next.last);
    else continue;
    changed.push(one.network);
  }
  return { ...next, changed };
}

/** The marks a drag crossed from one to the next: in one row or one column, every mark between them too. */
export function marksBetween(count: number, from: number, to: number, columns: number): number[] {
  if (from < 0 || to < 0 || from >= count || to >= count) return to >= 0 && to < count ? [to] : [];
  const step = Math.floor(from / columns) === Math.floor(to / columns) ? 1 : from % columns === to % columns ? columns : 0;
  if (step === 0) return [to];
  const out: number[] = [];
  for (let at = Math.min(from, to); at <= Math.max(from, to); at += step) out.push(at);
  return out;
}

/** What "All" adds of a network: every account that can be chosen, or one on a network that takes one per post (X). */
const allOf = <T extends RailAccount>(one: RailNetwork<T>, chosen: readonly string[]) => {
  const add = choosable(one).filter((id) => !chosen.includes(id));
  if (!RULES[one.network].onePerPost) return add;
  return onOf(one, chosen).length > 0 ? [] : add.slice(0, 1);
};

/** "All": every account that can be chosen (one per post where a network takes one). */
export function chooseAll<T extends RailAccount>(chosen: readonly string[], rail: readonly RailNetwork<T>[]): string[] {
  return [...chosen, ...rail.flatMap((one) => allOf(one, chosen))];
}

/** "None": nothing chosen, except accounts holding a post of this draft (they stay on, and stay in the set). */
export function chooseNone<T extends RailAccount>(chosen: readonly string[], rail: readonly RailNetwork<T>[], last: LastOn): { chosen: string[]; last: LastOn } {
  let next = { chosen: [...chosen], last };
  for (const one of rail) if (one.on > 0) next = networkOff(next.chosen, one, next.last);
  // What is left is held by its posts: it stays chosen, so the line and the message say where the post still goes.
  return next;
}

/** "Only Bluesky": that network alone, with the accounts it has on (else the ones it had last, else all). */
export function chooseOnly<T extends RailAccount>(chosen: readonly string[], rail: readonly RailNetwork<T>[], network: SocialNetwork, last: LastOn): { chosen: string[]; last: LastOn } {
  let next = { chosen: [...chosen], last };
  for (const one of rail) if (one.network !== network && one.on > 0) next = networkOff(next.chosen, one, next.last);
  const one = rail.find((entry) => entry.network === network);
  if (one && onOf(one, next.chosen).length === 0) next = { chosen: networkOn(next.chosen, one, next.last), last: next.last };
  return next;
}

/** "Post without them": the left-out networks are no longer chosen. */
export function withoutLeftOut<T extends RailAccount>(chosen: readonly string[], rail: readonly RailNetwork<T>[], last: LastOn): { chosen: string[]; last: LastOn } {
  let next = { chosen: [...chosen], last };
  for (const one of leftOutOf(rail)) {
    // Only some of its accounts are left out: those leave, and the network keeps the rest.
    if (one.problem!.accounts.length < one.on) next = { ...next, chosen: next.chosen.filter((id) => !one.problem!.accounts.includes(id)) };
    else next = networkOff(next.chosen, one, next.last);
  }
  return next;
}

/** Whether "All" and "None" are offered: All while some account is not chosen; None while something is and there is more than one account. */
export function allNone<T extends RailAccount>(chosen: readonly string[], rail: readonly RailNetwork<T>[]): { all: boolean; none: boolean } {
  return { all: rail.some((one) => allOf(one, chosen).length > 0), none: chosen.length > 0 && rail.reduce((sum, one) => sum + one.total, 0) > 1 };
}

/**
 * "All 2 networks": the button says where the post goes once pressed (networks with an account it can choose, or one
 * that holds this post and stays on); with one network, its accounts. A network does not drop out of the count when
 * its post goes out (seen on the first live TikTok post: "All 8 networks", then "All 7 networks").
 */
export function allWords<T extends RailAccount>(rail: readonly RailNetwork<T>[]): string {
  const networks = rail.filter((one) => choosable(one).length > 0 || heldByPost(one)).length;
  return networks <= 1 ? 'All accounts' : `All ${networksWords(networks)}`;
}

// ---------------------------------------------------------------------------------------------------------
// The messages after a change, each with Undo
// ---------------------------------------------------------------------------------------------------------

/** After All, Only, a range, or a network turned on with a message: where the post goes now. */
export function nowGoesTo(line: string): string {
  return `This post now goes to ${line}.`;
}

export function onlyWords(network: SocialNetwork): string {
  return `This post now goes to ${RULES[network].name} only.`;
}

export const GOES_NOWHERE = 'This post goes nowhere yet.';

/** After a drag turned networks on. */
export function addedWords(count: number, line: string): string {
  return `${networksWords(count)} added. This post now goes to ${line}.`;
}

/** After a network was turned off, or "Post without them". */
export function notGoingWords(networks: readonly SocialNetwork[]): string {
  return networks.length === 1 ? `This post will not go to ${RULES[networks[0]!].name}.` : `This post will not go to ${networksWords(networks.length)}.`;
}

/**
 * Said after "Post without it": the networks left out whole, by name; an account left out by its own limit while its
 * network still posts, by its name.
 */
export function withoutWords<T extends RailAccount>(rail: readonly RailNetwork<T>[]): string {
  const left = leftOutOf(rail);
  const some = left.filter((one) => one.problem!.accounts.length < one.on);
  if (some.length === 0) return notGoingWords(left.map((one) => one.network));
  const names = left.flatMap((one) => (one.problem!.accounts.length < one.on ? one.accounts.filter((chip) => one.problem!.accounts.includes(chip.account.id)).map((chip) => shownName(chip.account)) : [RULES[one.network].name]));
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  return `This post will not go to ${list}.`;
}

/** Told to screen readers when a network is turned on: no message is shown, the mark shows it. */
export function onWords(network: SocialNetwork, line: string): string {
  return `${RULES[network].name} is on this post. Posting to ${line}.`;
}

/**
 * The hint under the marks while nothing is under the pointer. `drag`: a mouse or pen can drag across the marks.
 * Nothing chosen is not said here: the count right above says "Nowhere yet" and the main button asks for a choice.
 */
export function hintWords(networks: number, drag = false): string {
  return networks > 3 ? (drag ? 'Drag or Shift-click for several.' : 'Shift-click for several.') : '';
}

// ---------------------------------------------------------------------------------------------------------
// The rail's width
// ---------------------------------------------------------------------------------------------------------

export const RAIL_DEFAULT = 360;
export const RAIL_MIN = 320;
export const RAIL_MAX = 560;
/** The words never get narrower than this. */
export const WORDS_MIN = 480;
/** A press of ← or → moves the line this far. */
export const RAIL_STEP = 16;

/** The rail's width for a wish, in the room the words and the rail share. */
export function railWidth(asked: number, room: number): number {
  const most = Math.max(RAIL_MIN, Math.min(RAIL_MAX, room - WORDS_MIN));
  return Math.round(Math.max(RAIL_MIN, Math.min(most, Number.isFinite(asked) ? asked : RAIL_DEFAULT)));
}

/** A width kept in the browser, or the default when there is none or it cannot be used. */
export function keptRailWidth(kept: string | null): number {
  const value = Number(kept);
  return kept !== null && Number.isFinite(value) && value >= RAIL_MIN && value <= RAIL_MAX ? Math.round(value) : RAIL_DEFAULT;
}

/** Where the rail's width is kept: per account, holding only a number. */
export const railWidthKey = (account: string) => `builtiz:rail-width:${account}`;

/** The line's name for screen readers, with the two widths. */
export function dividerWords(words: number, rail: number): string {
  return `Words ${number(words)} pixels wide, Posting to ${number(rail)}`;
}

export const RAIL_RESET = 'Posting to is back to its usual width.';

// ---------------------------------------------------------------------------------------------------------
// The phone layout
// ---------------------------------------------------------------------------------------------------------

/**
 * The composer's own width (not the window's) from which the words and the rail sit side by side: the words at
 * least 480, the rail at least 320, and the line between with its room (`--container-compose-split`). Narrower, the
 * rail folds to one line over the words and opens as a sheet; so does the Calendar's panel, whatever the window.
 */
export const SPLIT_FROM = 832;
export const foldsRail = (pane: number) => pane < SPLIT_FROM;

/** The marks the folded line shows: the chosen networks, 3 at most, and how many more. */
export function lineMarks(rail: readonly Pick<RailNetwork, 'network' | 'on'>[]): { marks: SocialNetwork[]; more: number } {
  const on = rail.filter((one) => one.on > 0).map((one) => one.network);
  return { marks: on.slice(0, 3), more: Math.max(0, on.length - 3) };
}

/** The folded rail, one line over the words: "Posting to · 2 left out", then the one count. */
export function postingLine<T extends RailAccount>(rail: readonly RailNetwork<T>[], posted = false): { top: string; leftOut: number; line: string; marks: SocialNetwork[]; more: number } {
  if (rail.length === 0) return { top: 'No social account yet', leftOut: 0, line: 'Connect one to post', marks: [], more: 0 };
  const { line, leftOut } = countLine(rail);
  // `posted`: the post went out and cannot change, so the line says where it went.
  if (posted) return { top: 'Posted to', leftOut: 0, line, ...lineMarks(rail) };
  return { top: leftOut > 0 ? `Posting to · ${leftOutWords(leftOut, false).words}` : 'Posting to', leftOut, line, ...lineMarks(rail) };
}
