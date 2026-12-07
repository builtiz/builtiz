/**
 * The landing page's demo, as plain rules with tests (site-demo.test.ts): a visitor types a post and sees it as
 * each network shows it, with one note per network. It runs in the browser only, from the same rules the composer
 * uses (`@builtiz/connectors/rules`, lib/network-words.ts), so the demo says what Builtiz itself would say.
 * Nothing typed is sent or kept.
 */

import { NETWORKS, overLimit, RULES, countText, type Network } from '@builtiz/connectors/rules';
import { countNoteOf, LINKEDIN_FOLD, previewOf } from './network-words';
import { markedParts } from './posted-text';
import { HOSTED_NETWORKS } from './site-claims';

/**
 * The sample post the demo starts with. A sample product (Paperkite, at a reserved address no one owns), labelled
 * as a sample under the cards. 303 characters: Bluesky cuts the last 3, LinkedIn folds it after about 210.
 */
export const SAMPLE_POST = `Paperkite 2.4 is out. You can now export any board as a PDF with every layer kept, and big boards open twice as fast. Dark mode covers every screen, menus too.

Thank you to everyone who sent me broken files to test with. You made this release.

What changed and why: https://paperkite.example/notes/2-4`;

/** The sample account each card shows the post from, as that network names it: Bluesky by @name, LinkedIn by name. */
export const SAMPLE_ACCOUNTS: Partial<Record<Network, { name: string; handle: string; avatarUrl: null }>> = {
  bluesky: { name: 'Paperkite', handle: 'paperkite.example', avatarUrl: null },
  linkedin: { name: 'Paperkite', handle: '', avatarUrl: null },
  mastodon: { name: 'Paperkite', handle: 'paperkite@social.example', avatarUrl: null },
  // By name only: any made-up @name could be someone's real X account.
  x: { name: 'Paperkite', handle: '', avatarUrl: null },
  threads: { name: 'Paperkite', handle: 'paperkite', avatarUrl: null },
};

/** The longest text the demo takes: LinkedIn's limit and a little more, so the over note can show. */
export const DEMO_TEXT_MAX = 3500;

/** A network in the demo: every network Builtiz has rules for. `soon` when it is not open on the hosted copy yet. */
export interface DemoNetwork {
  network: Network;
  name: string;
  soon: boolean;
}

/**
 * The networks built and tried (against a stand-in or the real network) but not open on the hosted copy yet: the demo
 * shows them marked soon, and the page says they are built. Every network in the registry is built since #46 (X) and
 * #44 (Threads). Add a network here, with its sample account, once its pull request is merged.
 */
export const BUILT_NOT_OPEN: ReadonlySet<Network> = new Set<Network>(['threads']); // LinkedIn went live on 26 Nov 2026, Mastodon on 28 Nov, X on 29 Nov; Threads built in #44.

/** The networks the demo shows, in the registry's order: the ones open on the hosted copy first, then the built ones. */
export function demoNetworks(): DemoNetwork[] {
  const all = NETWORKS.filter((network) => HOSTED_NETWORKS[network] === 'live' || BUILT_NOT_OPEN.has(network)).map((network) => ({ network, name: RULES[network].name, soon: HOSTED_NETWORKS[network] !== 'live' }));
  return [...all.filter((one) => !one.soon), ...all.filter((one) => one.soon)];
}

export type NoteTone = 'fits' | 'folds' | 'over';

/** The note beside a network's card: what that network does with the words. */
export interface DemoNote {
  words: string;
  /** The words after the network's name: "3 characters over". */
  detail: string;
  tone: NoteTone;
  /** Why the count drops faster than the typing (an emoji on Threads), said under the card. */
  note?: string;
}

const number = (value: number) => value.toLocaleString('en-US');

const characters = (count: number) => `${number(count)} ${count === 1 ? 'character' : 'characters'}`;

/**
 * "Bluesky · 88 characters left", "Bluesky · 3 characters over", "LinkedIn · folds after about 210 characters". With
 * the unit, unlike the composer's short counter: a visitor has not met the app yet.
 */
export function demoNote(network: Network, text: string): DemoNote {
  const name = RULES[network].name;
  const over = overLimit(network, text);
  const why = countNoteOf(network, text);
  const reason = why ? { note: why } : {};
  if (over > 0) return { words: `${name} · ${characters(over)} over`, detail: `${characters(over)} over`, tone: 'over', ...reason };
  if (previewOf(network, text).folded) return { words: `${name} · folds after about ${characters(LINKEDIN_FOLD)}`, detail: `folds after about ${characters(LINKEDIN_FOLD)}`, tone: 'folds', ...reason };
  const left = characters(RULES[network].text.max - countText(network, text));
  return { words: `${name} · ${left} left`, detail: `${left} left`, tone: 'fits', ...reason };
}

/** How far past a network's limit a card draws the words: enough to show the cut, never a page of struck text. */
export const SHOWN_PAST_LIMIT = 120;

/**
 * The words a card draws: all of them, or the network's limit and a little more, ending with "…" when more was
 * typed. The note above the card still counts every character.
 */
export function demoWords(network: Network, text: string): string {
  const most = RULES[network].text.max + SHOWN_PAST_LIMIT;
  if (countText(network, text) <= most) return text;
  // Counted the network's way, one character at a time as people see them (an emoji weighs 4 on Threads), so the
  // struck run is never longer than the limit and a little more.
  const parts = Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text), (part) => part.segment);
  let used = 0;
  let shown = 0;
  for (; shown < parts.length; shown += 1) {
    const weight = countText(network, parts[shown]!);
    if (used + weight > most) break;
    used += weight;
  }
  return `${parts.slice(0, shown).join('')}…`;
}

/**
 * The box's own text when the page's code arrives. A visitor can type before it loads, and React then puts the
 * server's text back into the box; the text read before that wins. Null when there is nothing of the visitor's.
 */
export function typedEarly(live: string | null | undefined, server: string): string | null {
  return typeof live === 'string' && live !== server ? live : null;
}

/** One sentence under an over card: what to do about it in Builtiz. */
export function overAdvice(network: Network): string {
  return `In Builtiz you can give ${RULES[network].name} its own, shorter words.`;
}

/**
 * The line under the demo's text: "303 characters · 1 link". Characters as people see them. At the box's limit (in
 * the browser's own units, as `maxLength` counts) it says why typing stops.
 */
export function demoCountLine(text: string): string {
  if (text.length >= DEMO_TEXT_MAX) return `${characters(countText('bluesky', text))}, the most this demo takes`;
  // Links as X finds them (with or without https://), the network whose count they change most.
  const xCount = RULES.x.text.count;
  const links = typeof xCount === 'function' ? (xCount.links?.(text).length ?? 0) : markedParts(text).filter((part) => part.mark === 'link').length;
  const count = characters(countText('bluesky', text));
  if (links === 0) return count;
  return `${count} · ${links} ${links === 1 ? 'link' : 'links'}`;
}

/**
 * Said to screen readers when typing stops: the demo's sentence, then the notes of the networks the words are too
 * long for (the first 3, as the pills show them), then why a count drops faster than the typing. Short at any number
 * of networks.
 */
export function demoSummary(text: string): string {
  const states = demoStates(text);
  const overview = demoOverview(states);
  const shown = overview.over.slice(0, DEMO_PILLS).map((one) => one.note.words.replace(' · ', ': '));
  const rest = overview.over.length - shown.length;
  const whys = [...new Set(states.flatMap((one) => (one.note.note ? [one.note.note] : [])))];
  const notes = shown.length > 0 ? [`${shown.join('. ')}${rest > 0 ? `, and ${rest} more` : ''}.`] : [];
  return [overview.line, ...notes, ...whys].join(' ');
}

/** A network as the demo shows it for the words in the box: its name, whether it is open yet, and its note. */
export interface DemoState extends DemoNetwork {
  note: DemoNote;
}

/** Each network's note for the words in the box, in the demo's order. */
export function demoStates(text: string, networks: DemoNetwork[] = demoNetworks()): DemoState[] {
  return networks.map((one) => ({ ...one, note: demoNote(one.network, text) }));
}

/** How many networks that are too long get their own pill before "{n} more". */
export const DEMO_PILLS = 3;

/** Past this many networks, the list of all of them opens with a field to find one. */
export const DEMO_SEARCH_FROM = 12;

const TONE_ORDER: Record<NoteTone, number> = { over: 0, folds: 1, fits: 2 };

/** What the demo says above its cards, for any number of networks (picked 7 Dec 2026, "A3"). */
export interface DemoOverview {
  /** One sentence, in the app's words: how many networks the words are too long for. */
  line: string;
  /** The networks the words are too long for, open or not, in the demo's order. */
  over: DemoState[];
  /** Every network: too long first, then the ones that fold, then the ones that fit; within each, the ones not open yet last. */
  all: DemoState[];
  /** How many the words fit on, a fold included: with `over`, every network once. */
  fits: number;
  /** The network whose card shows first: the first that needs a change, else the first. */
  first: Network;
}

export function demoOverview(states: DemoState[]): DemoOverview {
  const total = states.length;
  const over = states.filter((one) => one.note.tone === 'over');
  const all = states
    .map((one, index) => ({ one, index }))
    .sort((a, b) => TONE_ORDER[a.one.note.tone] - TONE_ORDER[b.one.note.tone] || Number(a.one.soon) - Number(b.one.soon) || a.index - b.index)
    .map(({ one }) => one);
  const line =
    over.length === 0 ? (total === 1 ? 'Fits on the 1 network.' : `Fits on all ${total} networks.`) : `Too long for ${over.length} of ${networksCount(total)}.`;
  return {
    line,
    over,
    all,
    fits: total - over.length,
    first: (over[0] ?? states[0])!.network,
  };
}

/** "1 network", "5 networks". */
export function networksCount(count: number): string {
  return `${count} ${count === 1 ? 'network' : 'networks'}`;
}

/** The words beside "See all {n} networks": how many the post fits on. */
export function demoFoldLine(overview: DemoOverview): string {
  return `Fits on ${overview.fits}`;
}

/** The networks a search in the list finds: a name that starts a word with what was typed, any case. */
export function findNetworks(states: DemoState[], query: string): DemoState[] {
  const wanted = query.trim().toLowerCase();
  if (!wanted) return states;
  return states.filter((one) => one.name.toLowerCase().split(/\s+/).some((word) => word.startsWith(wanted)) || one.name.toLowerCase().startsWith(wanted));
}
