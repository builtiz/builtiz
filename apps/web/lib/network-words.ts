/**
 * Each network's words and its counter, as plain code with tests (network-words.test.ts).
 *
 * The rules:
 * - A network posts its own words (its version, in the glossary's sense) when it has them, else the shared words.
 * - One counter per chosen network, even with two accounts on it, counted that network's own way
 *   (`@builtiz/connectors/rules`), so the count a person sees is the count that is enforced.
 * - A version starts as a copy of the shared words and is the person's own from then on.
 * - Taking a version away happens at once (it can be undone), and Undo puts back the exact words.
 */

import type { DraftVersions, SocialAccount, SocialNetwork } from '@builtiz/contracts';
import { countText, overLimit, readMarks, RULES, type PostNetwork } from '@builtiz/connectors/rules';
import { imagesOn, type Pictured } from './draft-images';
import { fittingLength, textCount } from './social-accounts';
import { shownName } from './shown-name';

/** `formattedWords`: the words the person used Bold or Italic in (`lib/draft-saver.ts`), counted as their networks count them. */
type Words = { text: string; versions: DraftVersions; formattedWords?: ReadonlyArray<string> };

/** Whether the words a network posts are formatted: its own words' flag, else the shared words'. */
export function formattedFor(network: PostNetwork, draft: Words): boolean {
  const key = isSocial(network) && typeof draft.versions[network] === 'string' ? network : 'shared';
  return draft.formattedWords?.includes(key) ?? false;
}

/** The place in the words as typed where `place` characters of the words without marks end (Telegram's limit). */
function placeWithMarks(raw: string, place: number): number {
  const marks = readMarks(raw).marks;
  let seen = 0;
  for (let at = 0; at < raw.length; at += 1) {
    if (marks.some((mark) => at >= mark.start && at < mark.end)) continue;
    if (seen === place) return at;
    seen += 1;
  }
  return raw.length + 1;
}

const isSocial = (network: PostNetwork): network is SocialNetwork => network !== 'test';

/** The words a network posts: its own version, else the shared words. */
export function wordsFor(network: PostNetwork, draft: Words): string {
  const own = isSocial(network) ? draft.versions[network] : undefined;
  return typeof own === 'string' ? own : draft.text;
}

/** The networks of the chosen accounts, once each, in the order first chosen. */
export function chosenNetworks(accounts: readonly Pick<SocialAccount, 'network'>[]): SocialNetwork[] {
  return [...new Set(accounts.map((account) => account.network))];
}

export interface Counter {
  network: PostNetwork;
  used: number;
  limit: number;
  /** How many characters to cut; 0 when the words fit (at least 1 when only the bytes are over). */
  over: number;
  /** True when the network has words of its own. */
  own: boolean;
  /** Why the count drops faster than the typing (an emoji on Threads), while it does. */
  note?: string;
}

/** The network's own note on its count, while the words hold what it is about (`RULES[…].text.countNote`). */
export function countNoteOf(network: PostNetwork, words: string): string | undefined {
  const note = RULES[network].text.countNote;
  return note && note.when(words) ? note.words : undefined;
}

/** A network's limits as the chosen accounts set them: an account's own limit where it has one (a Mastodon server's). */
export type Limits = Partial<Record<PostNetwork, number>>;

/**
 * The limit each network counts to: the shortest of its chosen accounts' own limits, else the network's. Two
 * Mastodon accounts on two servers count to the shorter, so the words fit both. With `pictured`, a network that posts
 * images of the draft counts to its shorter limit with images where it has one (Telegram's 1,024-character caption).
 */
export function limitsOf(accounts: ReadonlyArray<{ network: PostNetwork; textMax?: number | null }>, pictured?: Pictured): Limits {
  const limits: Limits = {};
  for (const { network, textMax } of accounts) {
    const max = textMax ?? RULES[network].text.max;
    limits[network] = Math.min(limits[network] ?? max, max);
  }
  if (pictured) {
    for (const network of Object.keys(limits) as PostNetwork[]) {
      const withImages = RULES[network].images?.textMaxWithImages;
      if (withImages !== undefined && imagesOn(network, pictured).length > 0) limits[network] = Math.min(limits[network]!, withImages);
    }
  }
  return limits;
}

/**
 * Where chosen accounts of one network have different limits (two Mastodon servers), the account whose limit is
 * counted to, by name: the count line then says it of that account, not the whole network.
 */
export function shortestNamed(accounts: ReadonlyArray<{ network: PostNetwork; textMax?: number | null; handle: string; name?: string }>): Partial<Record<PostNetwork, string>> {
  const named: Partial<Record<PostNetwork, string>> = {};
  for (const network of new Set(accounts.map((account) => account.network))) {
    const mine = accounts.filter((account) => account.network === network);
    const limits = mine.map((account) => account.textMax ?? RULES[network].text.max);
    if (new Set(limits).size < 2) continue;
    const shortest = Math.min(...limits);
    // Two accounts share the shortest limit: said of the network, since both are as far over.
    if (limits.filter((limit) => limit === shortest).length > 1) continue;
    named[network] = shownName(mine[limits.indexOf(shortest)]!);
  }
  return named;
}

/** "a" or "an" before a network's name, as it is said: "an X version", "a LinkedIn version". */
export const article = (name: string) => (/^[AEIOU]/.test(name) || /^[FHLMNRSX]$/.test(name) ? 'an' : 'a');

/** One counter per network, from that network's own words. `limits`: the chosen accounts' own, where they have one. */
export function counters(networks: readonly PostNetwork[], draft: Words, limits: Limits = {}): Counter[] {
  return networks.map((network) => {
    const words = wordsFor(network, draft);
    const limit = limits[network] ?? RULES[network].text.max;
    const note = countNoteOf(network, words);
    const formatted = formattedFor(network, draft);
    return { network, used: countText(network, words, formatted), limit, over: overLimit(network, words, limit, formatted), own: isSocial(network) && typeof draft.versions[network] === 'string', ...(note ? { note } : {}) };
  });
}

const number = (value: number) => value.toLocaleString('en-US');

/** "LinkedIn 2,788 left", "Bluesky 12 over". */
export function counterWords(counter: Counter): string {
  const name = RULES[counter.network].name;
  return counter.over > 0 ? `${name} ${number(counter.over)} over` : `${name} ${number(counter.limit - counter.used)} left`;
}

/** The button on the counter line of a network that is over and has no words of its own. */
export function writeVersionLabel(network: PostNetwork): string {
  return `Write ${article(RULES[network].name)} ${RULES[network].name} version`;
}

/** The mark on a network that has words of its own. */
export function ownWordsMark(network: PostNetwork): string {
  return `${RULES[network].name} has its own words`;
}

/** One line under the words: what it says, whether it is over (and said in the over colour), and the offer to write a version. */
export interface CounterLine {
  network: PostNetwork;
  words: string;
  over: boolean;
  offer: string | null;
}

/**
 * The lines under the words. In a network's tab, only its own counter: those are the words on screen. On the shared
 * words, a counter for each network that posts them, and for a network with its own words that mark instead (the
 * shared words are not what it posts). "Write a Bluesky version" is offered for each network that shares the words
 * with another network once there are words (quietly while it fits); one network alone has nobody to differ from, so the person cuts.
 */
export function counterLines(list: readonly Counter[], tab: WordsTab): CounterLine[] {
  const sharing = list.filter((counter) => !counter.own).length;
  if (tab !== 'shared') return list.filter((counter) => counter.network === tab).map((counter) => ({ network: counter.network, words: counterWords(counter), over: counter.over > 0, offer: null }));
  return list.map((counter) =>
    counter.own
      ? { network: counter.network, words: ownWordsMark(counter.network), over: false, offer: null }
      : { network: counter.network, words: counterWords(counter), over: counter.over > 0, offer: sharing > 1 && counter.used > 0 && isSocial(counter.network) ? writeVersionLabel(counter.network) : null },
  );
}

/** "Write a Bluesky version": the versions with that network's words, a copy of the shared words. Words already written stay. */
export function writeVersion(network: SocialNetwork, draft: Words): DraftVersions {
  if (typeof draft.versions[network] === 'string') return draft.versions;
  return { ...draft.versions, [network]: draft.text };
}

/** The versions without that network's words, and the exact words taken away (for Undo), or null when it had none. */
export function withoutVersion(network: SocialNetwork, versions: DraftVersions): { versions: DraftVersions; removed: string | null } {
  const removed = versions[network];
  if (typeof removed !== 'string') return { versions, removed: null };
  const rest = { ...versions };
  delete rest[network];
  return { versions: rest, removed };
}

/** Undo: the versions with those exact words back. Saved like typing. */
export function withVersion(network: SocialNetwork, versions: DraftVersions, words: string): DraftVersions {
  return { ...versions, [network]: words };
}

/** The message after "Use the shared words again", with Undo: nothing is asked first, since Undo puts the exact words back. */
export function sharedAgainWords(network: SocialNetwork): string {
  return `${RULES[network].name} uses the shared words again.`;
}

/** Where LinkedIn folds a long post behind "…see more" in the feed: about 210 characters (its rules' `preview.fold`). */
export const LINKEDIN_FOLD = RULES.linkedin.preview?.fold ?? 210;

/** The characters of a text, counted the network's way: graphemes where it counts what people see, else code points. */
function charactersOf(network: PostNetwork, text: string): string[] {
  // A network that counts in its own way (X's weights) is shown cut by what people see.
  if (RULES[network].text.count === 'code-points') return Array.from(text);
  return Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text), (part) => part.segment);
}

export interface Preview {
  /** The words the network shows at first. */
  shown: string;
  /** True when the network folds the rest behind "…see more" (LinkedIn). */
  folded: boolean;
  /** Words past the network's limit, which it never shows; null when everything fits. */
  cut: string | null;
}

/**
 * A network's words as it shows them in a feed, for the preview beside the words: Bluesky shows at most 300 of what
 * people see as characters, LinkedIn folds after about 210 behind "…see more" (at a space, when one is near) and
 * takes at most 3,000.
 */
export function previewOf(network: PostNetwork, words: string, textMax?: number | null): Preview {
  const characters = charactersOf(network, words);
  const max = textMax ?? RULES[network].text.max;
  const fold = RULES[network].preview?.fold;
  const { count } = RULES[network].text;
  // A count of the network's own (X's weights): cut where the longest start that fits ends.
  const fits = typeof count === 'function' ? (count(words) <= max ? words.length : fittingLength(words, max, count)) : null;
  const kept = fits === null ? characters.slice(0, max) : charactersOf(network, words.slice(0, fits));
  const cut = fits === null ? (characters.length > max ? characters.slice(max).join('') : null) : fits < words.length ? words.slice(fits) : null;
  if (fold === undefined || kept.length <= fold) return { shown: kept.join(''), folded: false, cut };
  let at = fold;
  // Fold at the last space before the mark, when one is close, so no word is split.
  for (let back = fold; back > fold - 30; back -= 1) {
    if (/\s/.test(kept[back] ?? '')) {
      at = back;
      break;
    }
  }
  return { shown: kept.slice(0, at).join('').trimEnd(), folded: true, cut };
}

/** Which words the editor shows: the shared words, or one network's own. */
export type WordsTab = 'shared' | SocialNetwork;

/** Preview the words being edited. With no shared destination, show the actual versions together. */
export function previewForWords(tab: WordsTab, networks: readonly PostNetwork[], draft: Words): SocialNetwork | 'all' | null {
  if (tab !== 'shared' && networks.includes(tab)) return tab;
  const selected = networks.filter(isSocial);
  if (!selected.some(network => typeof draft.versions[network] === 'string')) return null;
  return selected.find(network => typeof draft.versions[network] !== 'string') ?? 'all';
}

/**
 * Where the editor starts marking text past a limit, in the editor's own units: on a network's tab, that network's
 * limit; on the shared words, the smallest limit of the networks that post them (the test network when none is
 * chosen). Words no chosen network posts are not marked. `limits`: the chosen accounts' own limits (`limitsOf`).
 */
export function markFrom(tab: WordsTab, networks: readonly PostNetwork[], draft: Words, limits: Limits = {}): number {
  // Formatted words sent without their marks (Telegram) are marked from where the words without marks pass the limit.
  const from = (network: PostNetwork, words: string) => {
    const mark = textCount(network, words, limits[network]).markFrom;
    return formattedFor(network, draft) && RULES[network].marks === 'entities' ? placeWithMarks(words, mark) : mark;
  };
  if (tab !== 'shared') return from(tab, wordsFor(tab, draft));
  const sharing = networks.length === 0 ? (['test'] as PostNetwork[]) : networks.filter((network) => !isSocial(network) || typeof draft.versions[network] !== 'string');
  if (sharing.length === 0) return Number.MAX_SAFE_INTEGER;
  return Math.min(...sharing.map((network) => from(network, draft.text)));
}

/** The tabs over the words: "Shared words", then each chosen network that has words of its own. */
export function wordsTabs(networks: readonly PostNetwork[], draft: Words): WordsTab[] {
  return ['shared', ...networks.filter((network): network is SocialNetwork => isSocial(network) && typeof draft.versions[network] === 'string')];
}

/** Said to screen readers once when the words come back under every limit. */
export const FIT_AGAIN = 'The words fit every network now.';

/** Said to screen readers once, when the words pass a chosen network's limit; null while every network fits. */
export function overNotice(list: readonly Counter[]): string | null {
  const over = list.filter((counter) => counter.over > 0).map((counter) => RULES[counter.network].name);
  if (over.length === 0) return null;
  const names = over.length === 1 ? over[0] : `${over.slice(0, -1).join(', ')} and ${over.at(-1)}`;
  return `The words are too long for ${names}.`;
}

/**
 * The one quiet line under the words: how much room is left, and only the problems the words cause. On the shared
 * words: the networks over their limit first ("12 over on Bluesky", "Too long for 2 networks"), each fixed from the
 * left-out list ("See the fixes"); then the room left on the shortest network that posts them ("33 left · Bluesky
 * is the shortest", or "33 left on Bluesky" when one network posts them). On a network's own tab, that network
 * alone. With nothing chosen, a line that says how to see it.
 */
export interface LimitLine {
  /** Said in the over colour, with "See the fixes" after it. */
  over: string | null;
  /** The room left, quiet. */
  fit: string | null;
  /** A plain line when nothing is counted. */
  quiet: string | null;
  /** Why a network's count drops faster than the typing (an emoji on Threads), quiet, under the line. */
  note?: string;
}

/**
 * Nothing chosen: every place that asks for a choice starts with the main button's words (the state itself is
 * "Nowhere yet"). Each sentence is written whole (docs/ui-copy.md); a test keeps them starting alike.
 */
export const CHOOSE_WHERE = 'Choose where this posts';
export const CHOOSE_TO_COUNT = 'Choose where this posts to see how much room is left.';
export const CHOOSE_TO_PREVIEW = 'Choose where this posts to see how it looks there.';
export const CHOOSE_NOTHING_SCHEDULED = 'Choose where this posts. Nothing was scheduled.';
export const CHOOSE_NOTHING_POSTED = 'Choose where this posts. Nothing was posted.';

export function limitLine(list: readonly Counter[], tab: WordsTab, named: Partial<Record<PostNetwork, string>> = {}): LimitLine {
  const where = (network: PostNetwork) => (named[network] ? `for ${named[network]}` : `on ${RULES[network].name}`);
  if (list.length === 0) return { over: null, fit: null, quiet: CHOOSE_TO_COUNT };
  const mine = tab === 'shared' ? null : list.find((counter) => counter.network === tab);
  if (mine) {
    const why = mine.note ? { note: mine.note } : {};
    return mine.over > 0 ? { over: `${number(mine.over)} over ${where(mine.network)}`, fit: null, quiet: null, ...why } : { over: null, fit: `${number(mine.limit - mine.used)} left ${where(mine.network)}`, quiet: null, ...why };
  }
  const overs = list.filter((counter) => counter.over > 0);
  const over = overs.length === 0 ? null : overs.length === 1 ? `${number(overs[0]!.over)} over ${where(overs[0]!.network)}` : `Too long for ${overs.length} networks`;
  const fits = list.filter((counter) => !counter.own && counter.over === 0).sort((a, b) => a.limit - a.used - (b.limit - b.used));
  const first = fits[0];
  const fit = first ? `${number(first.limit - first.used)} left${fits.length > 1 ? ` · ${named[first.network] ?? RULES[first.network].name} is the shortest` : ` ${where(first.network)}`}` : null;
  // The note only under a count that is that network's: the one over, or the one whose room the line names.
  const onLine = [overs.length === 1 ? overs[0] : undefined, first].filter((counter) => counter !== undefined);
  const note = onLine.find((counter) => counter.note)?.note;
  return { over, fit, quiet: null, ...(note ? { note } : {}) };
}

/** The limit line in one sentence for screen readers: the editor's description. */
export function limitWords(line: LimitLine): string {
  return [line.over, line.fit, line.quiet, line.note].filter(Boolean).join('. ');
}
