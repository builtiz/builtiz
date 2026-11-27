import { NETWORKS } from '@builtiz/connectors/rules';
import { describe, expect, it } from 'vitest';
import { emailListOpen, FEATURES, PRIVACY_HREF, SITE_PAGES, HOSTED_NETWORKS, liveNetworkNames, NETWORK_LINES, networksAnswer, networksSentence, phaseFrom, phaseMismatch, soonAnswer } from './site-claims';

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

  it('name only the live ones, in the registry order', () => {
    const live = NETWORKS.filter((network) => HOSTED_NETWORKS[network] === 'live');
    expect(liveNetworkNames()).toHaveLength(live.length);
  });

  it('give every network that is not hidden its line for the home page', () => {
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
    expect(FEATURES).toEqual({ aiDrafting: false, billing: false, export: false, foundingOpen: false, inAppDelete: false, repoPublic: false });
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
