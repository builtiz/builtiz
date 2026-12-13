import { describe, expect, it } from 'vitest';
import { barMenu, currentPlace, revealBy } from './site-bar';
import { barLinks } from './site-networks';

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

describe("the phone's row opening on the current place", () => {
  const row = { left: 0, right: 320 };

  it('stays put when the place already shows whole, clear of the focus ring', () => {
    expect(revealBy({ left: 4, right: 94 }, row, 4)).toBe(0);
    expect(revealBy({ left: 226, right: 316 }, row, 4)).toBe(0);
  });

  it('scrolls a place cut at the right edge, or out of sight, to the start of the row', () => {
    // Measured 10 Dec at 320 px with four places: the fourth sat at 285 to 344.
    expect(revealBy({ left: 285, right: 344 }, row, 4)).toBe(281);
    expect(revealBy({ left: 400, right: 460 }, row, 4)).toBe(396);
  });

  it('scrolls back a place cut at the left edge', () => {
    expect(revealBy({ left: -24, right: 66 }, row, 4)).toBe(-28);
  });
});

describe("the phone's Menu button (Register 10 Dec, 2)", () => {
  const places = (count: number) => Array.from({ length: count }, (_, index) => ({ href: `/place-${index}`, label: `Place ${index}` }));

  it('comes only with a fifth place: the row alone holds four', () => {
    expect(barMenu(places(0))).toBe(false);
    expect(barMenu(places(4))).toBe(false);
    expect(barMenu(places(5))).toBe(true);
    expect(barMenu(places(6))).toBe(true);
  });

  it('is not needed by the bar today, so no Menu is drawn; a fifth place must bring the Menu in its own pull request', () => {
    expect(barMenu(barLinks()), `The bar has ${barLinks().length} places: build the phone's Menu (Register 10 Dec, 2) with the fifth`).toBe(false);
  });
});
