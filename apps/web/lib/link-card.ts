/**
 * The link card in the composer's Preview: the card a network shows under the first link of a post. Which words
 * get a card, and the cache of cards read, are plain code with tests (link-card.test.ts).
 *
 * - Only a network that shows link cards gets one (`linkPreview` in the connector rules: made by the network or by
 *   Builtiz), and only when its words fit: words too long do not post, so neither does a card.
 * - The card is read for the first link in the words, once typing has stopped (`LINK_WAIT_MS`): no request per key.
 * - Each address is read once per account and kept in memory, also when there is no card for it (null).
 */

import type { LinkPreview } from '@builtiz/contracts';
import { overLimit, RULES, type PostNetwork } from '@builtiz/connectors/rules';
import { readLinkPreview } from './link-previews-api';
import { markedParts } from './posted-text';

/** How long typing must have stopped before a card is read. */
export const LINK_WAIT_MS = 600;

/** The first link in the words, or null. */
export function firstLink(text: string): string | null {
  return markedParts(text).find((part) => part.mark === 'link')?.text ?? null;
}

/** The address a network's card is read for: null when it shows no card, or the words cannot post as they are (`textMax`: the account's own limit). */
export function cardLink(network: PostNetwork, words: string, textMax?: number | null): string | null {
  if (RULES[network].linkPreview === 'none' || overLimit(network, words, textMax) > 0) return null;
  return firstLink(words);
}

/** Null: the page has no card. Undefined: it could not be asked now, so it is asked again next time. */
type Read = (url: string, options: { account: string | null }) => Promise<LinkPreview | null | undefined>;

/** Cards read so far, by account and address; a read on its way is shared, so an address is never asked twice. */
export function createLinkCards(read: Read = readLinkPreview) {
  const kept = new Map<string, Promise<LinkPreview | null>>();
  const known = new Map<string, LinkPreview | null>();
  const key = (account: string | null, url: string) => `${account ?? ''}\n${url}`;
  return {
    /** The card when it was read already (null: there is none); undefined when it was not read yet. */
    known: (account: string | null, url: string): LinkPreview | null | undefined => known.get(key(account, url)),
    read(account: string | null, url: string): Promise<LinkPreview | null> {
      const at = key(account, url);
      let reading = kept.get(at);
      if (!reading) {
        reading = read(url, { account }).then((card) => {
          if (card === undefined) {
            // Offline, busy or failing: not kept, so the next look at this link asks again.
            kept.delete(at);
            return null;
          }
          known.set(at, card);
          return card;
        });
        kept.set(at, reading);
      }
      return reading;
    },
    forget(): void {
      kept.clear();
      known.clear();
    },
  };
}

/** The one cache of this tab. */
export const linkCards = createLinkCards();
