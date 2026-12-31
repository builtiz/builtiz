import { describe, expect, it } from 'vitest';
import { changelogEntries, changelogFeed, FIRST_RELEASE_DAY } from './site-changelog';
import { liveNetworkNames } from './site-claims';
import { siteMap } from './site-map';
import { PUBLISHED_RELEASE, sitePages } from './site-pages';
import { NETWORKS, RULES } from '@builtiz/connectors/rules';

const out = { version: '0.1.0', on: '2027-01-04', checked: '2027-01-04' };
const entries = changelogEntries(PUBLISHED_RELEASE ?? out);

describe('the changelog', () => {
  it('gives every entry a real day, its own address and a short heading, newest first', () => {
    for (const { id, on, title, text } of entries) {
      expect(new Date(`${on}T12:00:00Z`).toISOString().slice(0, 10), id).toBe(on);
      expect(id).toMatch(/^[a-z0-9-]+$/);
      expect(title.split(' ').length, title).toBeLessThanOrEqual(6);
      expect(text.match(/[.?](\s|$)/g)!.length, id).toBeLessThanOrEqual(4);
    }
    expect(new Set(entries.map((entry) => entry.id)).size).toBe(entries.length);
    expect(entries.map((entry) => entry.on)).toEqual(entries.map((entry) => entry.on).sort().reverse());
  });

  it('names no network that is not open, and no image posts on X, which are not confirmed', () => {
    const live = new Set(liveNetworkNames());
    for (const { id, title, text } of entries) {
      for (const name of NETWORKS.map((id) => RULES[id].name).filter((one) => !live.has(one))) expect(`${title} ${text}`, id).not.toMatch(new RegExp(`\\b${name}\\b`));
    }
    expect(entries.find((entry) => entry.id === 'images')!.text).not.toMatch(/\bX\b/);
  });

  it('links only to pages that exist', () => {
    const pages = new Set(siteMap(new Date(), { pages: sitePages(out) }).map((page) => page.href));
    for (const { link } of entries) if (link) expect(pages.has(link.href.split('#')[0]!), link.href).toBe(true);
  });

  it('keeps the first release on its own day when a later one is out', () => {
    if (PUBLISHED_RELEASE && PUBLISHED_RELEASE.version !== '0.1.0') expect(FIRST_RELEASE_DAY).not.toBeNull();
    expect(changelogEntries(out).find((entry) => entry.id === 'run-your-own-copy')!.on).toBe(FIRST_RELEASE_DAY ?? '2027-01-04');
  });

  it('writes a feed with one item for each entry, and nothing that breaks it', () => {
    const feed = changelogFeed('https://builtiz.com', [{ id: 'a', on: '2027-01-04', title: 'A & B <c>', text: 'Say "hi".' }]);
    expect(feed).toContain('<title>A &amp; B &lt;c&gt;</title>');
    expect(feed).toContain('<link>https://builtiz.com/changelog#a</link>');
    expect(feed).toContain('<pubDate>Mon, 04 Jan 2027 12:00:00 GMT</pubDate>');
    expect(changelogFeed('https://builtiz.com', entries).match(/<item>/g)).toHaveLength(entries.length);
  });
});
