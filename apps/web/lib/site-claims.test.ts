import { NETWORKS, RULES } from '@builtiz/connectors/rules';
import { describe, expect, it } from 'vitest';
import { emailListOpen, FEATURES, PRIVACY_HREF, PRODUCT_LINES, SITE_PAGES, HOSTED_NETWORKS, liveNetworkNames, NETWORK_LINES, SITE_NETWORK_ORDER, networksAnswer, networksSentence, phaseFrom, phaseMismatch, soonAnswer } from './site-claims';

describe('phaseFrom', () => {
  it('is open only when sign-ups are open', () => {
    expect(phaseFrom('open')).toBe('open');
    expect(phaseFrom(' open ')).toBe('open');
  });

  it('is before launch for the API default, first-person and closed', () => {
    expect(phaseFrom(undefined)).toBe('prelaunch');
    expect(phaseFrom('')).toBe('prelaunch');
    expect(phaseFrom('first-person')).toBe('prelaunch');
    expect(phaseFrom('closed')).toBe('prelaunch');
  });

  it('refuses a value the API would refuse', () => {
    expect(() => phaseFrom('maybe')).toThrow(/SIGNUPS/);
    expect(() => phaseFrom('Open')).toThrow(/SIGNUPS/);
  });
});

describe('phaseMismatch', () => {
  it('is quiet when the site and the API agree', () => {
    expect(phaseMismatch('open', 'open')).toBeNull();
    expect(phaseMismatch('prelaunch', 'closed')).toBeNull();
    expect(phaseMismatch('prelaunch', 'set_up')).toBeNull();
  });

  it('stops a site that says open while the API takes no accounts', () => {
    expect(phaseMismatch('open', 'closed')?.message).toMatch(/SIGNUPS/);
    expect(phaseMismatch('open', 'set_up')?.message).toMatch(/SIGNUPS/);
  });

  it('stops a site that says not yet while the API takes accounts', () => {
    expect(phaseMismatch('prelaunch', 'open')?.message).toMatch(/SIGNUPS/);
  });
});

describe('the hosted networks', () => {
  it('give every network a state, so a new network is never claimed by accident', () => {
    expect(Object.keys(HOSTED_NETWORKS).sort()).toEqual([...NETWORKS].sort());
  });

  it('name only the live ones, in the site order: Bluesky, Mastodon, Discord, LinkedIn, Threads, Telegram, then X', () => {
    expect([...SITE_NETWORK_ORDER].sort()).toEqual([...NETWORKS].sort());
    const live = SITE_NETWORK_ORDER.filter((network) => HOSTED_NETWORKS[network] === 'live');
    expect(liveNetworkNames()).toEqual(live.map((network) => RULES[network].name));
    expect(liveNetworkNames()).toEqual(['Bluesky', 'Mastodon', 'Discord', 'LinkedIn', 'Telegram', 'X']);
  });

  it('give every network that is not hidden its line for its network page', () => {
    for (const network of NETWORKS.filter((n) => HOSTED_NETWORKS[n] !== 'hidden')) {
      expect(NETWORK_LINES[network], `add a line for "${network}" to NETWORK_LINES`).toBeTruthy();
    }
  });
});

describe('networksSentence', () => {
  it('joins names the way a sentence does', () => {
    expect(networksSentence([])).toBe('');
    expect(networksSentence(['Bluesky'])).toBe('Bluesky');
    expect(networksSentence(['Bluesky', 'LinkedIn'])).toBe('Bluesky and LinkedIn');
    expect(networksSentence(['Bluesky', 'LinkedIn', 'X'])).toBe('Bluesky, LinkedIn and X');
  });
});

describe('FEATURES', () => {
  it('claim nothing that is not built yet', () => {
    expect(FEATURES).toEqual({ aiDrafting: false, billing: false, export: false, foundingOpen: false, inAppDelete: false, plansShown: true, repoPublic: false });
  });
});

describe('the questions about networks', () => {
  it('says each answer as whole sentences, for one network or several', () => {
    expect(networksAnswer(['Bluesky'])).toBe('Builtiz posts your words on Bluesky at the time you choose.');
    expect(networksAnswer(['Bluesky', 'LinkedIn'])).toBe('Builtiz posts your words on Bluesky and LinkedIn at the time you choose.');
    expect(soonAnswer([])).toBeNull();
    expect(soonAnswer(['LinkedIn'])).toBe('LinkedIn is built and opens soon.');
    expect(soonAnswer(['LinkedIn', 'X'])).toBe('LinkedIn and X are built and open soon.');
  });
});

describe('the email list', () => {
  it('opens only once the privacy page is among the site pages (decided 25 Nov)', () => {
    expect(emailListOpen([])).toBe(false);
    expect(emailListOpen([{ href: '/how-it-works' }])).toBe(false);
    expect(emailListOpen([{ href: PRIVACY_HREF }])).toBe(true);
  });

  it('is open: the privacy page exists (26 Nov 2026)', () => {
    expect(emailListOpen()).toBe(true);
  });

  it('names every legal page a reviewer looks for, each at its own address', () => {
    const legal = SITE_PAGES.filter((page) => page.group === 'legal').map((page) => page.href);
    expect(legal).toEqual(['/privacy', '/data-deletion', '/terms', '/refunds']);
  });
});

describe('LOAD_TEST, the numbers the home page quotes', () => {
  it('quotes the measured burst run of docs/load-test.md, with its date, and never the hosted copy', async () => {
    const { readFileSync } = await import('node:fs');
    const doc = readFileSync(new URL('../../../docs/load-test.md', import.meta.url), 'utf8');
    const { LOAD_TEST } = await import('./site-claims');
    // The burst row of the day measured: its posts, 0 sent twice, all posted, and the worst lateness, read from the doc.
    const day = LOAD_TEST.measuredOn.split(' ').slice(0, 2).join(' ');
    const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const row = doc.split('\n').find((line) => line.startsWith('| `burst`') && line.includes(`(${day}`));
    expect(row, `a burst row dated ${day} in docs/load-test.md`).toBeDefined();
    expect(row).toMatch(new RegExp(`\\| ${LOAD_TEST.posts} in one minute[^|]*\\| 0 \\| ${LOAD_TEST.posts} posted \\| [^|]*/ ${escape(String(LOAD_TEST.latestSeconds))} s \\|`));
    expect(LOAD_TEST.line).toContain(LOAD_TEST.measuredOn);
    expect(LOAD_TEST.line).toContain(String(LOAD_TEST.latestSeconds));
    expect(LOAD_TEST.line).toContain('stand-in network');
    expect(LOAD_TEST.line).not.toMatch(/hosted|app\.builtiz\.com|live/i);
  });

  it('says what the run did not cover, as docs/load-test.md does: one computer, and no real social account', async () => {
    const { readFileSync } = await import('node:fs');
    const doc = readFileSync(new URL('../../../docs/load-test.md', import.meta.url), 'utf8');
    const { LOAD_TEST, LOAD_TEST_CAVEATS } = await import('./site-claims');
    const day = LOAD_TEST.measuredOn.split(' ').slice(0, 2).join(' ');
    const row = doc.split('\n').find((line) => line.startsWith('| `burst`') && line.includes(`(${day}`))!;
    // The doc's own caveats for that run: everything on one machine, and posts with no social account.
    expect(doc).toMatch(/Everything here runs on one machine/);
    expect(row).toMatch(/no social account/);
    expect(row).toMatch(/A post with a social account is not load tested yet/);
    // And the line on the home page says both, beside the numbers.
    expect(LOAD_TEST.line).toContain(LOAD_TEST_CAVEATS.machine);
    expect(LOAD_TEST.line).toContain(LOAD_TEST_CAVEATS.account);
    expect(LOAD_TEST.line.indexOf(LOAD_TEST_CAVEATS.account)).toBeLessThan(LOAD_TEST.line.indexOf(String(LOAD_TEST.posts)));
  });
});

describe('the home page promise', () => {
  // Register 13 Dec, 6: the home page shows AI assistants beside this answer, so it names them; the promise stays.
  it('keeps "never without your yes" and names the AI assistant you allowed among the ways a post is scheduled', () => {
    expect(PRODUCT_LINES.promises[0]).toBe('Builtiz never posts without your yes.');
    expect(PRODUCT_LINES.asks).toMatch(/^No\. /);
    expect(PRODUCT_LINES.asks).toContain('an AI assistant you allowed');
    expect(PRODUCT_LINES.asks).toContain('You can unschedule anything before it posts.');
  });
});
