import { describe, expect, it, vi } from 'vitest';
import { cardLink, createLinkCards, firstLink } from './link-card';

const card = { url: 'https://example.com/a', site: 'example.com', title: 'We shipped', description: '', image: null };

describe('which words get a link card', () => {
  it('the first link in the words', () => {
    expect(firstLink('See https://example.com/a and https://other.dev.')).toBe('https://example.com/a');
    expect(firstLink('No link, #tag only.')).toBeNull();
  });

  it('only on a network that shows link cards, and only while the words fit', () => {
    expect(cardLink('bluesky', 'Read https://example.com/a')).toBe('https://example.com/a');
    expect(cardLink('linkedin', 'Read https://example.com/a')).toBe('https://example.com/a');
    expect(cardLink('test', 'Read https://example.com/a')).toBeNull();
    expect(cardLink('bluesky', `https://example.com/a ${'x'.repeat(300)}`)).toBeNull();
  });
});

describe('the cards read', () => {
  it('an address is read once per account, also when it has no card, and a read on its way is shared', async () => {
    const read = vi.fn(async (url: string) => (url.endsWith('/a') ? card : null));
    const cards = createLinkCards(read);
    expect(cards.known('acc-1', card.url)).toBeUndefined();
    const [one, two] = await Promise.all([cards.read('acc-1', card.url), cards.read('acc-1', card.url)]);
    expect(one).toEqual(card);
    expect(two).toEqual(card);
    expect(cards.known('acc-1', card.url)).toEqual(card);
    expect(await cards.read('acc-1', 'https://example.com/b')).toBeNull();
    expect(cards.known('acc-1', 'https://example.com/b')).toBeNull();
    await cards.read('acc-1', 'https://example.com/b');
    expect(read).toHaveBeenCalledTimes(2);
    await cards.read('acc-2', card.url);
    expect(read).toHaveBeenCalledTimes(3);
    cards.forget();
    expect(cards.known('acc-1', card.url)).toBeUndefined();
  });
  it('a read that could not be asked (offline, busy) is not kept: the next look asks again', async () => {
    let answer: typeof card | null | undefined = undefined;
    const read = vi.fn(async () => answer);
    const cards = createLinkCards(read);
    expect(await cards.read('acc-1', card.url)).toBeNull();
    expect(cards.known('acc-1', card.url)).toBeUndefined();
    answer = card;
    expect(await cards.read('acc-1', card.url)).toEqual(card);
    expect(read).toHaveBeenCalledTimes(2);
  });
});
