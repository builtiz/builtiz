import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DRAFT_IMAGES_MAX, NETWORKS, overLimit, RULES } from '@builtiz/connectors/rules';
import { describe, expect, it } from 'vitest';
import captureList from './site-captures.json';
import { HOSTED_NETWORKS, liveNetworkNames, NETWORK_LINES, networksSentence, SITE_NETWORK_ORDER } from './site-claims';
import { DISCORD_BOX } from './network-sign-in';
import { checkedWords, connectTitle, NETWORK_PAGES, NETWORKS_HREF, networkPage, networkPages, type NetworkPage } from './site-networks';
import { siteMap } from './site-map';
import { SITE_SEO } from './site-seo';
import { SITE_PAGES } from './site-pages';

const web = join(__dirname, '..');
const repo = join(web, '..', '..');
const written = Object.values(NETWORK_PAGES).filter((page): page is NetworkPage => page !== null);

/** Every sentence a reader sees on a network page, the shared ones included. */
function pageText(slug: string): string {
  const page = networkPage(slug)!;
  return [page.title, page.line, page.destination, ...Object.values(page.example), ...page.steps.flatMap(({ title, body }) => [title, body]), page.captureNote ?? '', ...page.limits, ...page.access, ...page.notDone, page.disconnect.builtiz, page.disconnect.network, ...page.faq.flatMap((item) => [item.q, item.a])].join(' ');
}

/** The page's words in runs of 5, as the page overlap check reads them (docs/site-guide.md). */
function runs(text: string): Set<string> {
  const words = text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
  const all = new Set<string>();
  for (let i = 0; i + 5 <= words.length; i += 1) all.add(words.slice(i, i + 5).join(' '));
  return all;
}

describe('which network pages exist', () => {
  it('has a page for every network that is live or in review, and fails when one is missing', () => {
    for (const network of NETWORKS) {
      if (HOSTED_NETWORKS[network] !== 'hidden') expect(NETWORK_PAGES[network], `write a page for "${network}" in NETWORK_PAGES`).not.toBeNull();
    }
  });

  it('draws no page for a hidden network', () => {
    for (const network of NETWORKS) {
      if (HOSTED_NETWORKS[network] === 'hidden') expect(networkPage(network), network).toBeNull();
    }
    expect(networkPage('threads')).toBeNull();
    expect(networkPage('nope')).toBeNull();
  });

  it('draws the live networks in the site order, then the ones in review, each marked (decision 1A, 14 Dec 2026)', () => {
    expect([...SITE_NETWORK_ORDER].sort()).toEqual([...NETWORKS].sort());
    const live = SITE_NETWORK_ORDER.filter((network) => HOSTED_NETWORKS[network] === 'live');
    const review = SITE_NETWORK_ORDER.filter((network) => HOSTED_NETWORKS[network] === 'review');
    expect(networkPages().map((page) => page.slug)).toEqual([...live, ...review]);
    for (const page of networkPages()) expect(page.inReview, page.slug).toBe(review.includes(page.slug));
    expect(networkPage('youtube')?.inReview).toBe(true);
  });

  it('shows usable examples scoped to the intended destinations', () => {
    for (const page of networkPages()) {
      expect(page.example.text.length, page.slug).toBeGreaterThan(0);
      expect(overLimit(page.slug, page.example.text), page.slug).toBe(0);
    }
    expect(networkPage('telegram')?.example.details).toContain('private Telegram channel');
    const telegramSteps = networkPage('telegram')?.steps.map(({ title, body }) => `${title} ${body}`).join(' ') ?? '';
    expect(telegramSteps).toContain('For a channel, add your bot as an admin');
    expect(telegramSteps).toContain('For a group, add the bot.');
    expect(telegramSteps).toContain('If members cannot send messages, make the bot an admin');
    expect(networkPage('discord')?.example.details).toContain('private channel');
    expect(networkPage('youtube')?.example.details).toBe('Visibility: Private');
  });

  it('says in its questions that a network in review cannot be connected yet', () => {
    for (const page of networkPages().filter((one) => one.inReview)) {
      expect(page.faq[0]!.a, page.slug).toContain(`only Builtiz's test accounts can connect ${page.name}`);
    }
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
    expect(siteMap().filter((one) => one.group === 'networks').map((one) => one.href)).toEqual(['/networks', ...networkPages().map((page) => page.href)]);
    expect(SITE_SEO).toHaveProperty(['/networks']);
    // Typed in the search fields, which import nothing: held to the live networks here.
    expect(SITE_SEO['/networks'].description).toContain(networksSentence(liveNetworkNames()));
  });

  it('has no address at all while there is no network page, so nothing links to a missing page', () => {
    expect(siteMap(new Date(), { networks: [] }).filter((one) => one.group === 'networks')).toEqual([]);
  });

  it('distinguishes LinkedIn API limits and draft capacity from confirmed delivery', () => {
    const page = networkPage('linkedin')!;
    expect(page.example.details).toContain('use text');
    const note = page.limits.find((line) => line.includes('images'));
    expect(note).toMatch(/^Use text for now. Builtiz hasn’t confirmed image delivery on LinkedIn/);
    expect(note).toContain(`A Builtiz draft can hold up to ${DRAFT_IMAGES_MAX} images`);
    expect(note).toContain(`LinkedIn allows apps to include 2 to ${RULES.linkedin.images!.max} images in a multi-image post`);
    expect(pageText('linkedin')).not.toContain('A post holds up to');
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
    for (const page of networkPages()) {
      expect(page.title).toBe(page.inReview ? `${page.name} in Builtiz` : `Connect ${page.name} in ${page.steps.length} steps`);
      expect(page.destination).toBeTruthy();
      expect(new Set(page.steps.map((step) => step.title)).size).toBe(page.steps.length);
    }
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

  it('gives a next action for LinkedIn posts whose time passes while the sign-in is unavailable', () => {
    const answer = networkPage('linkedin')!.faq.find((item) => item.q === 'What happens to my posts if the sign-in ends?')?.a;
    expect(answer).toContain('A post whose time passed stays on hold');
    expect(answer).toContain('schedule it again, or move it to drafts');
  });

  it.each([
    ['youtube', '1 second to 10 minutes', '1 GB'],
    ['instagram', '3 seconds to 10 minutes', '300 MB'],
  ] as const)('shows the video limits in Builtiz for %s', (slug, duration, size) => {
    const limits = networkPage(slug)!.limits.join(' ');
    expect(limits).toContain(duration);
    expect(limits).toContain(size);
    expect(limits).toContain('video uploads are enabled');
    expect(limits).not.toMatch(/12 hours|15 minutes/);
  });

  it('explains the YouTube description limit in bytes, including multibyte text', () => {
    const page = networkPage('youtube')!;
    expect(page.counts).toContain('5,000 bytes');
    expect(page.limits.join(' ')).toContain('5,000 bytes');
    expect(overLimit('youtube', 'あ'.repeat(1666))).toBe(0);
    expect(overLimit('youtube', 'あ'.repeat(1667))).toBeGreaterThan(0);
  });

  it('sends YouTube connections to the channel owner with both required permissions', () => {
    const steps = networkPage('youtube')!.steps;
    expect(steps).toContainEqual({
      title: 'Use the channel owner',
      body: 'Choose the Google account that owns your YouTube channel. Invited managers and editors cannot connect it. Leave both permissions on: upload videos and see your YouTube channel.',
    });
    expect(steps.map((step) => step.body).join(' ')).not.toContain('manages your channel');
  });

  it('says what the app says before leaving for a network that words its permission broadly', () => {
    for (const page of networkPages().filter((one) => !one.inReview)) {
      const broad = RULES[page.slug].beforeLeaving;
      if (page.slug === 'x') {
        expect(page.access.join(' ')).toContain('reading your posts and uploading media');
        expect(page.access.join(' ')).toContain('The upload permission is for images you add to a post.');
      } else if (broad) expect(page.access, page.slug).toContain(broad);
    }
    // YouTube's says Google's "unverified app" screen comes first: true only while Google reviews, so not on its page.
    expect(networkPages().filter((page) => RULES[page.slug].beforeLeaving && !page.inReview).map((page) => page.slug).sort()).toEqual(['linkedin', 'mastodon', 'x']);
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
      for (const part of [page.steps.map((step) => step.body), page.limits, page.access, page.notDone, [page.disconnect.builtiz, page.disconnect.network]]) {
        expect(part.length, page.slug).toBeGreaterThan(0);
        for (const line of part) expect(line, page.slug).toMatch(/^[A-Z"].*[.?]$/);
      }
    }
  });

  it('quotes Builtiz own button for the network the way the app writes it: its tile shows the network name', () => {
    for (const page of networkPages()) expect(page.steps.map((step) => step.body).join(' ')).toContain(`open Social accounts and press "${page.name}"`);
  });

  it("quotes the button of Discord's box the way the app writes it", () => {
    expect(networkPage('discord')?.steps.map((step) => step.body).join(' ')).toContain(`Press "${DISCORD_BOX.button}".`);
  });

  it('quotes the same labels on the network to remove Builtiz as the deletion page', () => {
    const deletion = readFileSync(join(web, 'app/(site)/site/data-deletion/page.tsx'), 'utf8');
    for (const page of networkPages()) {
      // A line may hold a link (YouTube's, to Google's page) and run over several lines of the file.
      const line = new RegExp(`<li>\\s*${page.name}: ([\\s\\S]*?)</li>`).exec(deletion)?.[1];
      expect(line, `the deletion page has no line for ${page.name}`).toBeTruthy();
      for (const label of line!.replace(/<[^>]+>/g, '').match(/"[^"]+"/g) ?? []) expect(page.disconnect.network, page.slug).toContain(label);
    }
  });

  it('keeps a date for the internal label check', () => {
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

describe("a network page's free tool", () => {
  it('links only a tool page the site lists, and Mastodon links its limit lookup', () => {
    const tools = new Set(SITE_PAGES.filter((page) => page.group === 'tools').map((page) => page.href));
    for (const page of networkPages()) if (page.tool) expect(tools.has(page.tool.href), page.slug).toBe(true);
    expect(networkPage('mastodon')?.tool?.href).toBe('/tools/mastodon-character-limit');
  });
});
