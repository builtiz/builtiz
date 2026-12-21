import { describe, expect, it } from 'vitest';
import { currentPlace } from './site-bar';

describe("the bar's current place", () => {
  it('marks the page itself as the current page', () => {
    expect(currentPlace('/networks', '/networks')).toBe('page');
    expect(currentPlace('/assistants', '/assistants')).toBe('page');
  });

  it("marks a list's own pages as inside its place, not as the page: a network page is under Networks", () => {
    expect(currentPlace('/networks/bluesky', '/networks')).toBe('true');
    expect(currentPlace('/assistants/claude-code', '/assistants')).toBe('true');
  });

  it('reads the inner address the server draws the pages at the same as the address in the browser', () => {
    expect(currentPlace('/site/networks', '/networks')).toBe('page');
    expect(currentPlace('/site/networks/bluesky', '/networks')).toBe('true');
    expect(currentPlace('/site', '/networks')).toBeUndefined();
  });

  it('marks nothing on the home page, a legal page or a free tool', () => {
    for (const path of ['/', '/site', '/privacy', '/tools/mastodon-character-limit']) {
      expect(currentPlace(path, '/networks'), path).toBeUndefined();
      expect(currentPlace(path, '/assistants'), path).toBeUndefined();
    }
  });

  it('never marks a place for an address that only starts with the same letters', () => {
    expect(currentPlace('/networks-x', '/networks')).toBeUndefined();
    expect(currentPlace('/sitemap.xml', '/networks')).toBeUndefined();
  });

  it('ignores a slash at the end of the address', () => {
    expect(currentPlace('/networks/', '/networks')).toBe('page');
    expect(currentPlace('/site/', '/networks')).toBeUndefined();
  });

  it('marks nothing while the address is not known yet', () => {
    expect(currentPlace('', '/networks')).toBeUndefined();
  });
});
