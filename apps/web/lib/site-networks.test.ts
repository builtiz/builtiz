import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NETWORKS, RULES } from '@builtiz/connectors/rules';
import { describe, expect, it } from 'vitest';
import captureList from './site-captures.json';
import { HOSTED_NETWORKS, liveNetworkNames, NETWORK_LINES, networksSentence, SITE_NETWORK_ORDER } from './site-claims';
import { DISCORD_BOX } from './network-sign-in';
import { shownAssistants } from './site-assistants';
import { barLinks, checkedWords, connectTitle, NETWORK_PAGES, NETWORKS_HREF, networkPage, networkPages, networkPaths, type NetworkPage } from './site-networks';
import { SITE_SEO } from './site-seo';
import { SITE_PAGES } from './site-pages';

const web = join(__dirname, '..');
const repo = join(web, '..', '..');
const written = Object.values(NETWORK_PAGES).filter((page): page is NetworkPage => page !== null);

/** Every sentence a reader sees on a network page, the shared ones included. */
function pageText(slug: string): string {
  const page = networkPage(slug)!;
  return [page.title, page.line, ...page.steps, page.captureNote ?? '', ...page.limits, ...page.access, ...page.notDone, page.disconnect.builtiz, page.disconnect.network, ...page.faq.flatMap((item) => [item.q, item.a])].join(' ');
}

/** The page's words in runs of 5, as the page overlap check reads them (docs/site-guide.md). */
function runs(text: string): Set<string> {
  const words = text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
  const all = new Set<string>();
  for (let i = 0; i + 5 <= words.length; i += 1) all.add(words.slice(i, i + 5).join(' '));
  return all;
}

describe('which network pages exist', () => {
  it('has a page for every network that is live, and fails when one is missing', () => {
    for (const network of NETWORKS) {
      if (HOSTED_NETWORKS[network] === 'live') expect(NETWORK_PAGES[network], `write a page for "${network}" in NETWORK_PAGES`).not.toBeNull();
    }
  });

  it('draws no page for a network that is not live', () => {
    for (const network of NETWORKS) {
      if (HOSTED_NETWORKS[network] !== 'live') expect(networkPage(network), network).toBeNull();
    }
    expect(networkPage('threads')).toBeNull();
    expect(networkPage('nope')).toBeNull();
  });

  it('draws the live networks in the site order: Bluesky, Mastodon, LinkedIn, Threads, then X', () => {
    expect([...SITE_NETWORK_ORDER].sort()).toEqual([...NETWORKS].sort());
    const live = SITE_NETWORK_ORDER.filter((network) => HOSTED_NETWORKS[network] === 'live');
    expect(networkPages().map((page) => page.slug)).toEqual(live);
  });

  it('lives at /networks/{the registry id}, with a title and description for search', () => {
    for (const page of networkPages()) {
      expect(page.href).toBe(`/networks/${page.slug}`);
      expect(SITE_SEO, page.href).toHaveProperty([page.href]);
      expect(SITE_SEO[page.href as keyof typeof SITE_SEO].title).toContain(page.name);
    }
    const seoNetworks = Object.keys(SITE_SEO).filter((path) => path.startsWith('/networks/'));
    expect(seoNetworks.sort()).toEqual(networkPages().map((page) => page.href).sort());
  });
});

describe('the list of networks', () => {
  it('is at /networks, first among the network addresses, with a row for every page in the site order', () => {
    expect(NETWORKS_HREF).toBe('/networks');
    expect(networkPaths().map((one) => one.href)).toEqual(['/networks', ...networkPages().map((page) => page.href)]);
    expect(SITE_SEO).toHaveProperty(['/networks']);
    // Typed in the search fields, which import nothing: held to the live networks here.
    expect(SITE_SEO['/networks'].description).toContain(networksSentence(liveNetworkNames()));
  });

  it('has no address at all while there is no network page, so nothing links to a missing page', () => {
    expect(networkPaths([])).toEqual([]);
  });

  it('gives each row what Builtiz counts there, with the registry\'s number', () => {
    for (const page of networkPages()) expect(page.counts, page.slug).toContain(RULES[page.slug].text.max.toLocaleString('en-US'));
    expect(networkPage('linkedin')!.counts).toContain(`about ${RULES.linkedin.preview?.fold}`);
  });
});

describe('what a network page says', () => {
  it('is titled "Connect {network} in {n} steps", counting its own steps', () => {
    expect(connectTitle('Bluesky', 3)).toBe('Connect Bluesky in 3 steps');
    expect(connectTitle('Bluesky', 1)).toBe('Connect Bluesky in 1 step');
    for (const page of networkPages()) expect(page.title).toBe(`Connect ${page.name} in ${page.steps.length} steps`);
  });

  it("carries the network's line, moved from the home page", () => {
    for (const page of networkPages()) {
      expect(page.line).toBe(NETWORK_LINES[page.slug]);
      expect(page.line.length).toBeGreaterThan(0);
    }
  });

  it('takes its numbers from the registry', () => {
    const limits = (slug: 'bluesky' | 'mastodon' | 'linkedin' | 'x') => networkPage(slug)!.limits.join(' ');
    expect(limits('bluesky')).toContain(`${RULES.bluesky.text.max} characters`);
    expect(limits('mastodon')).toContain(`${RULES.mastodon.text.max} characters`);
    expect(limits('linkedin')).toContain(`${RULES.linkedin.text.max.toLocaleString('en-US')} characters`);
    expect(limits('linkedin')).toContain(`${RULES.linkedin.preview?.fold} characters`);
    expect(limits('x')).toContain(`${RULES.x.text.max} characters`);
    expect(networkPage('linkedin')!.faq.map((item) => item.a).join(' ')).toContain(`${RULES.linkedin.signInDays} days`);
  });

  it('says what the app says before leaving for a network that words its permission broadly', () => {
    for (const page of networkPages()) {
      const broad = RULES[page.slug].beforeLeaving;
      if (broad) expect(page.access, page.slug).toContain(broad);
    }
    expect(networkPages().filter((page) => RULES[page.slug].beforeLeaving).map((page) => page.slug).sort()).toEqual(['linkedin', 'mastodon', 'x']);
  });

  it('has 4 questions or more on every page, none asked twice', () => {
    for (const page of written) {
      expect(page.faq.length, page.slug).toBeGreaterThanOrEqual(4);
      expect(new Set(page.faq.map((item) => item.q)).size, page.slug).toBe(page.faq.length);
      for (const item of page.faq) expect(item.q, page.slug).toMatch(/\?$/);
    }
  });

  it('fills every part, with whole sentences', () => {
    for (const page of written) {
      for (const part of [page.steps, page.limits, page.access, page.notDone, [page.disconnect.builtiz, page.disconnect.network]]) {
        expect(part.length, page.slug).toBeGreaterThan(0);
        for (const line of part) expect(line, page.slug).toMatch(/^[A-Z"].*[.?]$/);
      }
    }
  });

  it('quotes Builtiz own button for the network the way the app writes it: its tile shows the network name', () => {
    for (const page of networkPages()) expect(page.steps.join(' ')).toContain(`open Social accounts and press "${page.name}"`);
  });

  it("quotes the button of Discord's box the way the app writes it", () => {
    expect(networkPage('discord')?.steps.join(' ')).toContain(`Press "${DISCORD_BOX.button}".`);
  });

  it('quotes the same labels on the network to remove Builtiz as the deletion page', () => {
    const deletion = readFileSync(join(web, 'app/(site)/site/data-deletion/page.tsx'), 'utf8');
    for (const page of networkPages()) {
      const line = new RegExp(`<li>${page.name}: ([^<]*)</li>`).exec(deletion)?.[1];
      expect(line, `the deletion page has no line for ${page.name}`).toBeTruthy();
      for (const label of line!.match(/"[^"]+"/g) ?? []) expect(page.disconnect.network, page.slug).toContain(label);
    }
  });

  it('says the day its network labels were last checked, as a date', () => {
    for (const page of written) expect(page.checkedOn, page.slug).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(checkedWords('2026-12-07')).toBe('December 7, 2026');
  });
});

describe('what the pages promise', () => {
  it('never says Builtiz sends a post again by itself: a post that is not there shows as failed (apps/api/src/publisher.ts)', () => {
    for (const page of networkPages()) expect(pageText(page.slug), page.slug).not.toMatch(/(?<!never )sends? (the post|it) again/i);
  });
});

describe('the page overlap check', () => {
  it('fails a page that shares more than half its runs of 5 words with another', () => {
    const pages = networkPages().map((page) => ({ slug: page.slug, runs: runs(pageText(page.slug)) }));
    for (const one of pages) {
      for (const other of pages) {
        if (one === other) continue;
        const shared = [...one.runs].filter((run) => other.runs.has(run)).length;
        expect(shared / one.runs.size, `${one.slug} against ${other.slug}`).toBeLessThan(0.5);
      }
    }
  });
});

describe('the pictures', () => {
  it('names a capture that the capture job takes, and the file is there', () => {
    for (const page of networkPages()) {
      expect(captureList.captures.map((one) => one.id)).toContain(page.capture);
      expect(existsSync(join(repo, page.picture.file)), page.picture.file).toBe(true);
    }
  });

  it('has every capture a page names imported for the page, so its size comes from the file', () => {
    const pictures = readFileSync(join(web, 'app/(site)/site/networks/[network]/pictures.ts'), 'utf8');
    for (const page of written) expect(pictures, page.capture).toContain(`'${page.capture}':`);
  });
});

describe("the site bar's links", () => {
  const site = [
    { href: '/pricing', label: 'Pricing', group: 'builtiz' as const },
    { href: '/privacy', label: 'Privacy policy', group: 'legal' as const },
  ];

  it('leads with Networks while a network page is drawn, then the Builtiz pages, never a legal page', () => {
    expect(barLinks(networkPages(), site, [])).toEqual([
      { href: NETWORKS_HREF, label: 'Networks' },
      { href: '/pricing', label: 'Pricing' },
    ]);
  });

  it('puts AI assistants second while an assistant is shown: Networks, AI assistants, Pricing (Register 10 Dec, 1)', () => {
    expect(barLinks(networkPages(), site, [{}])).toEqual([
      { href: NETWORKS_HREF, label: 'Networks' },
      { href: '/assistants', label: 'AI assistants' },
      { href: '/pricing', label: 'Pricing' },
    ]);
    expect(barLinks([], site, [{}])).toEqual([
      { href: '/assistants', label: 'AI assistants' },
      { href: '/pricing', label: 'Pricing' },
    ]);
  });

  it('shows AI assistants from the assistants tested within 90 days: on 10 Dec 2026, not on 12 Mar 2027', () => {
    expect(barLinks(networkPages(), site, shownAssistants(new Date('2026-12-10T12:00:00Z'))).map((link) => link.label)).toEqual(['Networks', 'AI assistants', 'Pricing']);
    expect(barLinks(networkPages(), site, shownAssistants(new Date('2027-03-12T12:00:00Z'))).map((link) => link.label)).toEqual(['Networks', 'Pricing']);
  });

  it('leaves Networks and AI assistants out when neither has a page, so no link leads to a missing page', () => {
    expect(barLinks([], site, [])).toEqual([{ href: '/pricing', label: 'Pricing' }]);
  });

  it('leads with Networks today: six networks are live (9 Dec 2026)', () => {
    expect(barLinks()[0]).toEqual({ href: NETWORKS_HREF, label: 'Networks' });
  });

  it('never repeats Networks, even if a Builtiz page were listed at its address', () => {
    expect(barLinks(networkPages(), [{ href: NETWORKS_HREF, label: 'Networks', group: 'builtiz' }], [])).toEqual([{ href: NETWORKS_HREF, label: 'Networks' }]);
  });

  it('holds no legal page from the real list', () => {
    const legal = new Set(SITE_PAGES.filter((page) => page.group === 'legal').map((page) => page.href));
    expect(barLinks().filter((link) => legal.has(link.href))).toEqual([]);
  });

  it('links only to a page that has its route in the site', () => {
    for (const link of barLinks()) expect(existsSync(join(web, 'app/(site)/site', link.href, 'page.tsx')), link.href).toBe(true);
  });
});

describe("a network page's free tool", () => {
  it('links only a tool page the site lists, and Mastodon links its limit lookup', () => {
    const tools = new Set(SITE_PAGES.filter((page) => page.group === 'tools').map((page) => page.href));
    for (const page of networkPages()) if (page.tool) expect(tools.has(page.tool.href), page.slug).toBe(true);
    expect(networkPage('mastodon')?.tool?.href).toBe('/tools/mastodon-character-limit');
  });
});
