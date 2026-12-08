import { DRAFT_TEXT_MAX, DRAFT_TITLE_MAX } from '@builtiz/db';
import { RULES } from '@builtiz/connectors/rules';
import { SOCIAL_NETWORKS, type SocialNetwork } from '@builtiz/contracts';

/**
 * The checks on a draft's words, written once: the drafts routes and an AI assistant's tools both use them, so no
 * way in can save text the database cannot hold or longer than a draft takes.
 */

/** Text the database can hold as it is: a string, well formed, with no NUL character. */
export function isStorableText(value: unknown): value is string {
  // With the `u` flag a surrogate matches only when it stands alone, which is half a character.
  return typeof value === 'string' && !/\p{Surrogate}/u.test(value) && !value.includes('\u0000');
}

/** Counted as the database counts them, so an emoji is 1 or more, never a half. */
export const characters = (value: string): number => Array.from(value).length;

const TEXT_MAX_WORDS = DRAFT_TEXT_MAX.toLocaleString('en-US');

/** "`bluesky`, `linkedin`, … or `telegram`": every network Builtiz has, so the refusal never falls behind. */
const NETWORK_NAMES = `${SOCIAL_NETWORKS.slice(0, -1).map((network) => `\`${network}\``).join(', ')} or \`${SOCIAL_NETWORKS.at(-1)}\``;

/**
 * Why a draft's words cannot be saved, said for an AI assistant, or nothing when they can. `versions` maps a
 * network to its own words.
 */
export function refuseDraftWords(input: { title?: string; text?: string; versions?: Record<string, string | null> }): string | undefined {
  const nothing = 'Nothing was saved.';
  if ((input.title !== undefined && !isStorableText(input.title)) || (input.text !== undefined && !isStorableText(input.text))) {
    return `Builtiz couldn't read the draft. ${nothing} Send \`title\` and \`text\` as plain text.`;
  }
  if (input.title !== undefined && characters(input.title) > DRAFT_TITLE_MAX) return `The title can have at most ${DRAFT_TITLE_MAX} characters. ${nothing}`;
  if (input.text !== undefined && characters(input.text) > DRAFT_TEXT_MAX) return `The draft text can have at most ${TEXT_MAX_WORDS} characters. ${nothing}`;
  for (const [network, text] of Object.entries(input.versions ?? {})) {
    if (!(SOCIAL_NETWORKS as readonly string[]).includes(network)) return `Builtiz has no network called ${JSON.stringify(network.slice(0, 40))}. ${nothing} Use ${NETWORK_NAMES}.`;
    // `null` removes a network's own words (update_draft).
    if (text === null) continue;
    if (!isStorableText(text)) return `Builtiz couldn't read the words for ${RULES[network as SocialNetwork].name}. ${nothing} Send them as plain text.`;
    if (characters(text) > DRAFT_TEXT_MAX) return `A network's own words can have at most ${TEXT_MAX_WORDS} characters. ${nothing}`;
  }
  return undefined;
}

