import { countText, RULES } from '@builtiz/connectors/rules';
import { postCheck, type LookupState } from './site-tools';

type Limit = { server: string; maxCharacters: number; stated?: boolean };

export function mastodonComparisonCount(text: string, current: Limit | null, lastRead: Limit | null, lookup: LookupState['kind']) {
  const previous = !current && (lookup === 'failed' || lookup === 'refused' || lookup === 'empty') ? lastRead : null;
  return { check: postCheck(text, current ?? previous), previous };
}

const utf8 = new TextEncoder();

export function blueskyComparisonCount(text: string) {
  const { max, maxBytes } = RULES.bluesky.text;
  const used = countText('bluesky', text);
  const words = `${used.toLocaleString('en-US')} of ${max} characters.`;
  if (used > max) {
    const over = used - max;
    return { words: `${words} Cut ${over.toLocaleString('en-US')} ${over === 1 ? 'character' : 'characters'}.`, over: true };
  }
  // A sequence of joined emoji can pass the character check and still exceed Bluesky's byte limit.
  if (maxBytes !== undefined && utf8.encode(text).length > maxBytes) {
    return { words: `${words} This is too long for Bluesky. Try removing some emoji or shortening the text.`, over: true };
  }
  return { words, over: false };
}
