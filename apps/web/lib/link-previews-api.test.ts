import { afterEach, describe, expect, it, vi } from 'vitest';
import { readLinkPreview } from './link-previews-api';

const card = { url: 'https://example.com/launch', site: 'example.com', title: 'We shipped', description: 'The new composer.', image: 'data:image/png;base64,iVBOR' };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function answerWith(response: Response | Error) {
  const fetched = vi.fn(async (_address: string, _init: RequestInit) => {
    if (response instanceof Error) throw response;
    return response;
  });
  vi.stubGlobal('fetch', fetched);
  return fetched;
}

afterEach(() => vi.unstubAllGlobals());

describe('a link preview', () => {
  it('asks for exactly the address, for the account the call is meant for', async () => {
    const fetched = answerWith(json(200, card));
    expect(await readLinkPreview('https://example.com/launch?a=1&b=2', { account: 'acc-1' })).toEqual(card);
    const [address, init] = fetched.mock.calls[0]!;
    expect(new URL(address, 'https://app.test').searchParams.get('url')).toBe('https://example.com/launch?a=1&b=2');
    expect(address.startsWith('/api/link-previews?')).toBe(true);
    expect(init.headers).toMatchObject({ 'x-builtiz-account': 'acc-1' });
  });

  it('is null when there is no card (a page with nothing, a wrong shape), undefined when it could not be asked now', async () => {
    answerWith(json(404, { message: "Builtiz couldn't read this page, so there is no link preview." }));
    expect(await readLinkPreview('https://example.com/', { account: 'acc-1' })).toBeNull();
    answerWith(new TypeError('offline'));
    expect(await readLinkPreview('https://example.com/', { account: 'acc-1' })).toBeUndefined();
    answerWith(json(429, { message: 'Builtiz is reading many pages right now, so there is no link preview. Try again in 1 minute.' }));
    expect(await readLinkPreview('https://example.com/', { account: 'acc-1' })).toBeUndefined();
    answerWith(json(200, { ...card, image: 'https://evil.test/x.png' }));
    expect(await readLinkPreview('https://example.com/', { account: 'acc-1' })).toBeNull();
  });

  it('asks nothing for an address that is not a web address or is too long', async () => {
    const fetched = answerWith(json(200, card));
    expect(await readLinkPreview('ftp://example.com/', { account: 'acc-1' })).toBeNull();
    expect(await readLinkPreview(`https://example.com/${'a'.repeat(2048)}`, { account: 'acc-1' })).toBeNull();
    expect(fetched).not.toHaveBeenCalled();
  });
});
