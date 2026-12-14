import { readMarks, RULES, searchesNames, wordsWithoutMarks, type PostNetwork } from '@builtiz/connectors/rules';
import type { DraftVersions, SocialNetwork } from '@builtiz/contracts';
import type { FormattedWords } from './draft-saver';
import { writeVersionLabel } from './network-words';

/**
 * Where the words' rich parts apply (Register 13 Dec, 51): Bold and Italic only where every network the words go to
 * shows them (Telegram, Discord); the marks shown where they are read; @names marked and searched by the networks the
 * words go to. Plain code with tests; the composer only shows what this says.
 */

/** The words open in the editor: the shared words, or one network's own. */
export type OpenWords = 'shared' | SocialNetwork;

/** The networks the open words go to: every chosen one for the shared words, else that network alone. */
export function goesTo(open: OpenWords, networks: readonly SocialNetwork[], versions: DraftVersions): SocialNetwork[] {
  if (open !== 'shared') return [open];
  // A network with words of its own does not post the shared words.
  return networks.filter((network) => typeof versions[network] !== 'string');
}

/** True where Bold and Italic are offered: every network these words go to shows bold and italic. */
export function marksOffered(open: OpenWords, networks: readonly SocialNetwork[], versions: DraftVersions): boolean {
  if (open !== 'shared') return RULES[open].marks !== undefined && typeof versions[open] === 'string';
  const going = goesTo(open, networks, versions);
  return going.length > 0 && going.every((network) => RULES[network].marks !== undefined);
}

/** True where the marks in these words are read: the person formatted them, or they go only to networks that read marks themselves (Discord). */
export function marksShown(open: OpenWords, networks: readonly SocialNetwork[], versions: DraftVersions, formatted: FormattedWords): boolean {
  if (formatted.includes(open)) return true;
  const going = goesTo(open, networks, versions);
  return going.length > 0 && going.every((network) => RULES[network].marks === 'kept');
}

/**
 * The chosen networks that would show the shared words' marks as stars: the words are formatted and hold marks, and
 * the network takes none and has no words of its own. Each gets "X would show the stars around your bold or italic words." and a fix.
 */
export function strayMarks(networks: readonly SocialNetwork[], words: { text: string; versions: DraftVersions; formattedWords: FormattedWords }): SocialNetwork[] {
  if (!words.formattedWords.includes('shared') || readMarks(words.text).marks.length === 0) return [];
  return goesTo('shared', networks, words.versions).filter((network) => RULES[network].marks === undefined);
}

/** "X would show the stars around your bold or italic words." */
export const strayMarksWords = (network: SocialNetwork) => `${RULES[network].name} would show the stars around your bold or italic words.`;
/** The fix: that network's own words, written without the marks (the sentence before it says why). */
export const withoutMarksLabel = writeVersionLabel;
export const withoutMarks = (text: string) => wordsWithoutMarks(text, true);

/** The networks an @name is marked for in the open words. */
export function mentionNetworks(open: OpenWords, networks: readonly SocialNetwork[], versions: DraftVersions): PostNetwork[] {
  return goesTo(open, networks, versions);
}

/** The chosen accounts whose networks are searched for people in the open words. */
export function nameAccounts<T extends { id: string; network: SocialNetwork; state?: string }>(open: OpenWords, chosen: readonly T[], versions: DraftVersions): T[] {
  const going = new Set(goesTo(open, [...new Set(chosen.map((account) => account.network))], versions));
  // An account that needs reconnecting has no sign-in Builtiz can search with (the API skips it too).
  return chosen.filter((account) => going.has(account.network) && searchesNames(account.network) && (account.state === undefined || account.state === 'connected'));
}
