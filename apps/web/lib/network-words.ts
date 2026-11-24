/**
 * Each network's words and its counter, as plain code with tests (network-words.test.ts).
 *
 * The rules:
 * - A network posts its own words (its version, in the glossary's sense) when it has them, else the shared words.
 * - One counter per chosen network, even with two accounts on it, counted that network's own way
 *   (`@builtiz/connectors/rules`), so the count a person sees is the count that is enforced.
 * - A version starts as a copy of the shared words and is the person's own from then on.
 * - Taking a version away asks first, and Undo puts back the exact words.
 */

import type { DraftVersions, SocialAccount, SocialNetwork } from '@builtiz/contracts';
import { countText, overLimit, RULES, type PostNetwork } from '@builtiz/connectors/rules';

type Words = { text: string; versions: DraftVersions };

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
}

/** One counter per network, from that network's own words. */
export function counters(networks: readonly PostNetwork[], draft: Words): Counter[] {
  return networks.map((network) => {
    const words = wordsFor(network, draft);
    return { network, used: countText(network, words), limit: RULES[network].text.max, over: overLimit(network, words), own: isSocial(network) && typeof draft.versions[network] === 'string' };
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
  return `Write a ${RULES[network].name} version`;
}

/** The mark on a network that has words of its own. */
export function ownWordsMark(network: PostNetwork): string {
  return `${RULES[network].name} has its own words`;
}

/** What a counter line shows: its words, the offer to write a version, and the mark of a network with its own words. */
export function counterLine(counter: Counter): { words: string; offer: string | null; mark: string | null } {
  return {
    words: counterWords(counter),
    offer: counter.over > 0 && !counter.own && isSocial(counter.network) ? writeVersionLabel(counter.network) : null,
    mark: counter.own ? ownWordsMark(counter.network) : null,
  };
}

/** "Write a Bluesky version": the versions with that network's words, a copy of the shared words. Words already written stay. */
export function writeVersion(network: SocialNetwork, draft: Words): DraftVersions {
  if (typeof draft.versions[network] === 'string') return draft.versions;
  return { ...draft.versions, [network]: draft.text };
}

/** The question before "Use the shared words again": the network's own words cannot come back once others are typed over them. */
export function useSharedQuestion(network: SocialNetwork): { title: string; body: string; confirm: string; keep: string } {
  const name = RULES[network].name;
  return { title: `Use the shared words on ${name}?`, body: `The words you wrote for ${name} will be lost.`, confirm: 'Use the shared words', keep: `Keep ${name}'s words` };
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

/** The message after "Use the shared words", with Undo. */
export function sharedAgainWords(network: SocialNetwork): string {
  return `${RULES[network].name} posts the shared words again.`;
}
