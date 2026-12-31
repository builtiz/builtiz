/**
 * The landing page's demo, as plain rules with tests (site-demo.test.ts): a visitor types a post and sees it as
 * each network shows it, with one note per network. It runs in the browser only, from the same rules the composer
 * uses (`@builtiz/connectors/rules`, lib/network-words.ts), so the demo says what Builtiz itself would say.
 * Nothing typed is sent or kept.
 */

import { linksOver, overLimit, RULES, countText, type Network } from '@builtiz/connectors/rules';
import { countNoteOf, LINKEDIN_FOLD, previewOf } from './network-words';
import { markedParts } from './posted-text';
import type { DemoVenueChange } from './site-demo-venue';
import { HOSTED_NETWORKS, SITE_NETWORK_ORDER } from './site-claims';

export const WORKSHOP_TIME = '2:30 pm';
export const PHOTO_WALK_TIME = '10 am';
export const PHOTO_WALK_SETUP_TIME = '9:30 am';

/** The first sample fits on every network in the editor. */
export const SAMPLE_POST = `Free photo walk this Saturday at the library steps. Meet at ${PHOTO_WALK_TIME} and bring your phone.`;

/** The longer example lets visitors see character limits and the LinkedIn fold. */
export const LIMITS_SAMPLE_POST = `Builtiz now posts to Telegram channels and Discord channels. Write a post once, and see how it looks on each network. Compare both versions before you schedule them for your community.

Which network should Builtiz post to next? Reply here.

How it works on Discord: https://builtiz.com/networks/discord`;

/** The sample account each card shows the post from, as that network names it: Bluesky by @name, LinkedIn by name. */
export const SAMPLE_ACCOUNTS: Partial<Record<Network, { name: string; handle: string; avatarUrl: null }>> = {
  // Builtiz's own accounts, by the names they have on each network.
  bluesky: { name: 'Builtiz', handle: 'builtiz.bsky.social', avatarUrl: null },
  linkedin: { name: 'Builtiz', handle: '', avatarUrl: null },
  mastodon: { name: 'Builtiz', handle: 'builtiz@mastodon.social', avatarUrl: null },
  x: { name: 'Builtiz', handle: 'builtiz', avatarUrl: null },
  threads: { name: 'Builtiz', handle: 'builtiz.app', avatarUrl: null },
  // A channel shows by its name.
  telegram: { name: 'Builtiz', handle: '', avatarUrl: null },
  // The name a person gives the channel in Builtiz: Discord names none.
  discord: { name: '#releases', handle: '', avatarUrl: null },
};

/** Textareas count UTF-16 units. Leave room for LinkedIn's full post plus 500 code points, at two units each. */
export const DEMO_TEXT_MAX = (RULES.linkedin.text.max + 500) * 2;

/** A network in the demo. The `soon` flag means "Preview only" and makes no timing promise. */
export interface DemoNetwork {
  network: Network;
  name: string;
  soon: boolean;
}

/**
 * The networks built and tried (against a stand-in or the real network) but not open on the hosted copy yet, which
 * the demo marks "Preview only". Threads (#44) is the only one today: Telegram (#92) left
 * the list by itself when it went live on 8 Dec 2026. YouTube, Instagram and TikTok are built too and are not here:
 * a network that is not live is in the demo only when this list names it (docs/site-guide.md, "A new network").
 * Add a network here, with its sample account, only when the demo may show it before it opens.
 */
// A network leaves this list by itself when `HOSTED_NETWORKS` marks it live, so opening one is one line there.
export const BUILT_NOT_OPEN: ReadonlySet<Network> = new Set<Network>((['threads', 'telegram'] as const).filter((network) => HOSTED_NETWORKS[network] !== 'live'));

/**
 * Built and connectable on the hosted copy once its app's keys are set, so the privacy policy and the deletion page
 * cover it, but kept out of the demo and every other public page until its live check passes (decided 8 Dec 2026).
 * Empty: Discord was here from #96 until it went live on 8 Dec 2026. Add a network here when one is built ahead of
 * its live check, and take it out in the change that marks it live in `HOSTED_NETWORKS`.
 */
export const BUILT_NOT_SHOWN: ReadonlySet<Network> = new Set<Network>();

/** A network people can connect on the hosted copy before the public pages open it: built, in the demo or not. */
export function connectableBeforeOpen(network: Network): boolean {
  return BUILT_NOT_OPEN.has(network) || BUILT_NOT_SHOWN.has(network);
}

/** The networks the demo shows, in the site's order (`SITE_NETWORK_ORDER`): the ones open on the hosted copy first, then the built ones. */
export function demoNetworks(): DemoNetwork[] {
  const all = SITE_NETWORK_ORDER.filter((network) => HOSTED_NETWORKS[network] === 'live' || BUILT_NOT_OPEN.has(network)).map((network) => ({ network, name: RULES[network].name, soon: HOSTED_NETWORKS[network] !== 'live' }));
  return [...all.filter((one) => !one.soon), ...all.filter((one) => one.soon)];
}

/** A tool or network guide may open a preview in the editor via its fragment. */
export function demoNetworkFromHash(hash: string): Network | null {
  return demoNetworks().find(({ network }) => hash === `#write-${network}`)?.network ?? null;
}

export type NoteTone = 'fits' | 'folds' | 'over';

/** The note beside a network's card: what that network does with the words. */
export interface DemoNote {
  words: string;
  /** The words after the network's name: "3 characters over". */
  detail: string;
  tone: NoteTone;
  linksOver?: number;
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
  const extraLinks = linksOver(network, text);
  const why = countNoteOf(network, text);
  const reason = why ? { note: why } : {};
  if (extraLinks > 0) {
    const linkCount = `${number(extraLinks)} ${extraLinks === 1 ? 'link' : 'links'}`;
    const detail = over > 0 ? `${linkCount} over, ${characters(over)} over` : `${linkCount} over`;
    return { words: `${name} · ${detail}`, detail, tone: 'over', linksOver: extraLinks, ...reason };
  }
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
export function overAdvice(network: Network, note?: DemoNote): string {
  if (note?.linksOver) {
    const count = note.linksOver;
    return `Remove ${count} ${count === 1 ? 'link' : 'links'} from the ${RULES[network].name} version.`;
  }
  return `In Builtiz you can give ${RULES[network].name} its own, shorter words.`;
}

/** Explain why typing stops at the browser's limit, using the count people see. */
export function demoTextLimitNotice(text: string): string {
  // With one UTF-16 unit left, the browser can already refuse an emoji.
  if (text.length === DEMO_TEXT_MAX - 1) return `${characters(countText('bluesky', text))}, almost at the demo limit`;
  return text.length >= DEMO_TEXT_MAX ? `${characters(countText('bluesky', text))}, the most this demo takes` : '';
}

/** The line under the demo's text: "303 characters · 1 link", or why typing has stopped. */
export function demoCountLine(text: string): string {
  const limitNotice = demoTextLimitNotice(text);
  if (limitNotice) return limitNotice;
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
 * of networks. `states` are the notes for `text` (`demoStates`); a test passes made-up ones to try 40 networks.
 */
export function demoSummary(text: string, states: DemoState[] = demoStates(text)): string {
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
export function demoStates(text: string, networks: DemoNetwork[] = demoNetworks(), versions: Pick<DemoState, 'network' | 'note'>[] = []): DemoState[] {
  return networks.map((one) => ({ ...one, note: versions.find((version) => version.network === one.network)?.note ?? demoNote(one.network, text) }));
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
    over.length === 0 ? (total === 1 ? 'Fits the preview.' : `Fits all ${total} previews.`) : `${over.some((one) => one.note.linksOver) ? 'Over a limit on' : 'Too long for'} ${over.length} of ${networksCount(total)}.`;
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

/** An example a visitor can choose in the demo editor. */
export interface DemoMoment {
  id: 'event' | 'release' | 'fix' | 'launch' | 'milestone' | 'workshop' | 'map' | 'newsletter';
  pair?: readonly [Network, Network];
  label: string;
  text: string;
}

/** The editor opens with an event post. Other samples show product announcements and what happens at a network’s limit. */
export const DEMO_MOMENTS: readonly DemoMoment[] = [
  { id: 'event', label: 'Photo walk', text: SAMPLE_POST, pair: ['linkedin', 'discord'] },
  { id: 'release', label: 'Test limits', text: LIMITS_SAMPLE_POST },
  {
    id: 'fix',
    label: 'A fix',
    // #124, 9 Dec 2026.
    text: `Fixed: connecting an AI assistant to Builtiz could ask you to allow it twice before it scheduled a post. Now one Allow is enough.

Builtiz also shows an assistant as connected only once it really is. A sign-in the assistant never finishes shows nowhere in Settings, and is gone in 15 minutes.`,
  },
  {
    id: 'launch',
    label: 'Launch day',
    pair: ['linkedin', 'discord'],
    // The free tool, out since 9 Dec 2026 (lib/site-tools.ts): a launch that happened, since Builtiz is not open yet.
    text: `Out today: a free tool that shows how many characters a Mastodon post can have on your account. Type your Mastodon address, like @name@mastodon.social, and see the limit there.

You don't need a Builtiz account. It is Builtiz's first free tool for builders who post.`,
  },
  {
    id: 'milestone',
    label: 'A milestone',
    text: `Builtiz now posts to 6 networks: Bluesky, Mastodon, Discord, LinkedIn, Telegram and X.

Write a post once, and see how it looks on each of them.`,
  },
  {
    id: 'workshop',
    label: 'Workshop change',
    pair: ['telegram', 'discord'],
    text: `Our Saturday printmaking workshop now starts at ${WORKSHOP_TIME}. Please arrive ten minutes early.`,
  },
  {
    id: 'newsletter',
    label: 'Newsletter',
    pair: ['linkedin', 'x'],
    text: 'This week’s newsletter covers three ways to make project handoffs clearer. End each handoff with the next decision, who owns it and when it is needed. Read the examples: https://example.com/tips',
  },
  {
    id: 'map',
    label: 'Map release',
    pair: ['bluesky', 'linkedin'],
    text: 'We released a new transit map with late buses, accessible stops and walking routes. Send us corrections.',
  },
];

/** True when the box holds one of the samples, not the visitor's own words. */
export function isSampleText(text: string): boolean {
  return DEMO_MOMENTS.some((moment) => moment.text === text);
}

// A venue correction travels with the sample. A visitor edit records the main words they last reviewed.
export type DemoVersion = string | { venue: DemoVenueChange } | { custom: string; basedOn: string };
/** A reset follows the shared words while keeping the previous version available to undo. */
export type DemoVersions = Partial<Record<Network, DemoVersion | { previous: DemoVersion }>>;
export const NO_VERSIONS: DemoVersions = {};

interface DemoDraft {
  origin?: DemoMoment['id'];
  pair?: readonly [Network, Network];
  text: string;
  versions: DemoVersions;
}

/** The shared box and its network versions travel together when a visitor switches drafts. */
export interface DemoBox extends DemoDraft {
  /** Replaced drafts, oldest first. Each versioned draft has its own snapshot, even with identical shared words. */
  kept: readonly DemoDraft[];
  /** A sample's network edits return when that sample is chosen again. */
  sampleVersions: Partial<Record<DemoMoment['id'], DemoVersions>>;
  /** The sample last put in the box: "Put the sample back" restores this one. */
  moment: DemoMoment['id'];
}

export type DemoBoxAction = { type: 'typed'; text: string } | { type: 'moment'; moment: DemoMoment } | { type: 'putSampleBack' } | { type: 'putWordsBack' };

export const DEMO_BOX_START: DemoBox = { text: SAMPLE_POST, versions: NO_VERSIONS, kept: [], sampleVersions: {}, moment: 'event' };

/** True when the box holds the visitor's own words: not a sample as written, and not empty. */
export function isOwnText(text: string): boolean {
  return !isSampleText(text) && text.trim() !== '';
}

function hasVersions(draft: DemoDraft): boolean {
  return Object.keys(draft.versions).length > 0;
}

function isOwnDraft(draft: DemoDraft): boolean {
  return isOwnText(draft.text) || (!isSampleText(draft.text) && hasVersions(draft));
}

/** Text alone can match a held draft only when neither draft has network edits. */
function sameWords(first: DemoDraft, second: DemoDraft): boolean {
  return first.text === second.text && !hasVersions(first) && !hasVersions(second);
}

function holdDraft(box: DemoBox, kept: readonly DemoDraft[], newest: boolean): readonly DemoDraft[] {
  if (!isOwnDraft(box) || kept.some((draft) => sameWords(box, draft))) return kept;
  const draft = { origin: box.moment, text: box.text, versions: box.versions, ...(box.pair && { pair: box.pair }) };
  return newest ? [...kept, draft] : [draft, ...kept];
}

function sampleEdits(box: DemoBox): DemoBox['sampleVersions'] {
  const sample = DEMO_MOMENTS.find((moment) => moment.text === box.text);
  return sample ? { ...box.sampleVersions, [sample.id]: box.versions } : box.sampleVersions;
}

function chooseSample(box: DemoBox, sample: DemoMoment, kept: readonly DemoDraft[]): DemoBox {
  const sampleVersions = sampleEdits(box);
  return { text: sample.text, versions: sampleVersions[sample.id] ?? NO_VERSIONS, kept, sampleVersions, moment: sample.id };
}

export function demoBox(box: DemoBox, action: DemoBoxAction): DemoBox {
  switch (action.type) {
    case 'typed': {
      if (action.text === box.text) return box;
      const sample = DEMO_MOMENTS.find((moment) => moment.text === action.text);
      if (sample) {
        // Typing over the shared words does not erase edits made in the separate network fields.
        const kept = hasVersions(box) ? holdDraft(box, box.kept, true) : box.kept;
        return { ...chooseSample(box, sample, kept), moment: box.moment };
      }
      if (isSampleText(box.text)) {
        // Keep manually edited versions for review when the source changes. The prewritten sample stays in history.
        const versions = Object.fromEntries(Object.entries(box.versions).filter(([, edit]) =>
          typeof edit === 'object' && 'custom' in edit,
        ));
        return { ...box, text: action.text, versions, sampleVersions: sampleEdits(box) };
      }
      // Typing changes the current draft without taking a snapshot out of the history.
      return { ...box, text: action.text };
    }
    case 'moment':
      return chooseSample(box, action.moment, holdDraft(box, box.kept, true));
    case 'putSampleBack': {
      const moment = DEMO_MOMENTS.find((one) => one.id === box.moment) ?? DEMO_MOMENTS[0]!;
      return chooseSample(box, moment, holdDraft(box, box.kept, true));
    }
    case 'putWordsBack': {
      const at = box.kept.findLastIndex((draft) => !sameWords(box, draft));
      if (at === -1) return box;
      const back = box.kept[at]!;
      const rest = box.kept.filter((_, index) => index !== at);
      // Put the current draft at the start so the next press can reach an older draft.
      return { ...box, ...back, moment: back.origin ?? box.moment, kept: holdDraft(box, rest, false), sampleVersions: sampleEdits(box) };
    }
  }
}

/** The link under the shared box. */
export function demoBoxLink(box: DemoBox): 'putWordsBack' | 'putOtherWordsBack' | 'putSampleBack' | null {
  if (box.kept.some((draft) => !sameWords(box, draft))) return isOwnDraft(box) ? 'putOtherWordsBack' : 'putWordsBack';
  const moment = DEMO_MOMENTS.find((one) => one.id === box.moment);
  return moment && box.text === moment.text ? null : 'putSampleBack';
}

/** The box after a reload: a sample a browser put back is not typing. */
export function demoBoxFromEarly(typed: string): DemoBox {
  const moment = DEMO_MOMENTS.find((one) => one.text === typed);
  return { ...DEMO_BOX_START, text: typed, moment: moment?.id ?? DEMO_BOX_START.moment };
}
