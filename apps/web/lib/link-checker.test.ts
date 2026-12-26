import { describe, expect, it } from 'vitest';
import { countText, RULES } from '@builtiz/connectors/rules';
import { checkLink, checkMessageLinks, compareLinkedPost, linkedPost, LINK_CHECK_NETWORKS } from './link-checker';

describe('public link checker', () => {
  it('uses the exact address text while making the destination clear', () => {
    const text = 'https://www.example.com/updates?utm_source=newsletter#demo';
    expect(checkLink(`  ${text}  `)).toEqual({ kind: 'valid', text, host: 'www.example.com' });
    expect(checkLink('https://bücher.example:8443/')).toMatchObject({ kind: 'valid', host: 'xn--bcher-kva.example:8443' });
    expect(checkLink('')).toEqual({ kind: 'empty' });
  });

  it.each([
    'example.com',
    'javascript:alert(1)',
    'https:///example.com',
    'http://',
    'https://localhost/share',
    'https://exa mple.com',
    'https://example.com\\other.com',
    'https://example.com/a\nhttps://other.com/',
    'https://example.com/\u200b',
    'https://example.com/' + 'a'.repeat(4096),
    'https://name:password@example.com/',
    'https://@example.com/',
    'https://example.com/?%61ccess_token=secret',
    'https://example.com/?X-Amz-Signature=secret',
    'https://example.com/#token=secret',
    'https://example.com/#access_token=secret?other=1',
    'https://example.com/callback?code=secret&state=xyz',
    'https://example.com/#/callback?%63ode=secret',
    'https://example.com/#/reset?reset_token=secret',
  ])('rejects invalid or credential-bearing addresses', (text) => {
    expect(checkLink(text).kind).toBe('invalid');
  });

  it('checks every link in a message before offering a copy', () => {
    expect(checkMessageLinks('Read https://example.org/news and https://example.org/info.')).toBeNull();
    for (const url of ['https://example.org/callback?code=private', 'https://example.org/#access_token=private?more=1', 'https://example.org/?token=private', 'https://example.org/#access_token=private', 'HTTPS://user@example.org']) {
      expect(checkMessageLinks(`More at https://example.org/news and <${url}>`)).toMatch(/public share link/);
    }
  });

  it('appends an address once and keeps the original post', () => {
    const url = 'https://example.com/post';
    expect(linkedPost('Read more 👋  ', url)).toBe(`Read more 👋\n${url}`);
    expect(linkedPost('', url)).toBe(url);
    expect(linkedPost(`Read ${url} today`, url)).toBe(`Read ${url} today`);
  });

  it('compares against the same individual network counts and limits as the composer', () => {
    const url = 'https://example.com/long-path-with-more-words?utm_source=newsletter';
    const comparison = compareLinkedPost('An update 👋', url);
    expect(comparison.results.map((r) => r.network)).toEqual(LINK_CHECK_NETWORKS);
    expect(comparison.results.map((r) => r.linkCharacters)).toEqual([23, 23, url.length, url.length]);
    for (const row of comparison.results) {
      expect(row.used).toBe(countText(row.network, comparison.post));
      expect(row.difference).toBe(RULES[row.network].text.max - row.used);
    }
  });

  it('shows both character and byte overflow without changing any text', () => {
    const url = 'https://example.com/a';
    const comparison = compareLinkedPost('a'.repeat(280), url);
    expect(comparison.results.find((r) => r.network === 'x')?.over).toBe(true);
    expect(comparison.results.find((r) => r.network === 'linkedin')?.over).toBe(false);
    const byteHeavy = compareLinkedPost('a' + '\u0301'.repeat(1800), url);
    expect(byteHeavy.results.find((r) => r.network === 'bluesky')).toMatchObject({ byteOver: true, over: true });
  });
});
