import { renderedText } from './rendered-text.test-helper';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { networkPages } from './site-networks';
import { PLANS } from './site-prices';
import * as pricing from './site-pricing';
import { DRAFT_IMAGES_MAX, X_FIRST_WEEK } from '@builtiz/connectors/rules';
import { CLOSED_WORDS } from './site-claims';

vi.mock('../app/(site)/site/networks/[network]/pictures', async () => {
  const { networkPages } = await import('./site-networks');
  return { NETWORK_PICTURES: Object.fromEntries(networkPages().map(({ capture }) => [capture, { src: `/site/${capture}.webp`, width: 720, height: 500 }])) };
});

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-12T12:00:00Z') });
  vi.stubEnv('SITE_HOST', 'builtiz.test');
  vi.stubEnv('APP_URL', 'https://app.builtiz.test');
  vi.stubEnv('SIGNUPS', 'closed');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('network guides', () => {
  it('keeps setup and previews separate, and links every public page once', async () => {
    const { default: directory } = await import('../app/(site)/site/networks/page');
    const main = renderToStaticMarkup(directory()).split('<article')[1]!;
    const [supported, previews] = main.split('id="previews"');
    for (const page of networkPages()) {
      const link = `href="${page.href}"`;
      expect(main.split(link)).toHaveLength(2);
      expect(page.inReview ? previews : supported).toContain(link);
      expect(main).toContain(page.destination);
    }
  });

  it.each(networkPages())('cross-links from $name only when it appears in the draft example', async ({ slug, inReview }) => {
    const { default: guide } = await import('../app/(site)/site/networks/[network]/page');
    const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ network: slug }) }));
    const example = html.split('id="example"')[1]!.split('</figure>')[0]!;
    const shouldLink = !inReview && (slug === 'bluesky' || slug === 'discord');
    expect(example.includes('href="/assistants/claude#first-draft-title"')).toBe(shouldLink);
    expect(example.includes('See a draft example in Claude')).toBe(shouldLink);
    if (shouldLink) expect(html).toContain('All networks');
  });

  it('omits the example link when verification for the assistant guide has expired', async () => {
    vi.setSystemTime(new Date('2027-04-01T12:00:00Z'));
    const { default: guide } = await import('../app/(site)/site/networks/[network]/page');
    const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ network: 'bluesky' }) }));
    expect(html).not.toContain('#first-draft-title');
    expect(html).toContain('Bluesky example');
  });

  it('does not link to the example through the other network when one destination is in review', async () => {
    const { HOSTED_NETWORKS } = await import('./site-claims');
    const original = HOSTED_NETWORKS.discord;
    HOSTED_NETWORKS.discord = 'review';
    try {
      const { default: guide } = await import('../app/(site)/site/networks/[network]/page');
      const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ network: 'bluesky' }) }));
      expect(html).not.toContain('#first-draft-title');
    } finally {
      HOSTED_NETWORKS.discord = original;
    }
  });

  it('shows the monthly X limits before setup and explains the first week separately', async () => {
    const x = networkPages().find((page) => page.slug === 'x')!;
    const { default: guide } = await import('../app/(site)/site/networks/[network]/page');
    const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ network: 'x' }) }));
    const intro = renderedText(html.split('id="steps"')[0]!);
    const answer = x.faq.find(({ q }) => q === 'How does Builtiz count posts toward my X limits?')!.a;
    for (const plan of [PLANS.builder, PLANS.pro]) {
      expect(intro).toContain(`${plan.xPostsPerMonth} X posts a month, up to ${plan.xLinkPostsPerMonth} with links or images`);
    }
    expect(answer).toContain('A post with both a link and an image uses one of the posts with links or images.');
    expect(answer).toContain(`${X_FIRST_WEEK.postsPerDay} posts a day during its first week`);
  });

  it.each([['x', 'linkedin', 'LinkedIn'], ['linkedin', 'x', 'X']])('links from %s to the %s guide without relying on the screenshot', async (slug, destination, name) => {
    const { default: guide } = await import('../app/(site)/site/networks/[network]/page');
    const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ network: slug }) }));
    const example = html.split('id="example"')[1]!.split('</figure>')[0]!;
    expect(example).toContain(`href="/networks/${destination}"`);
    expect(renderedText(example)).toContain(`Compare with ${name}`);

    const setup = html.split('id="steps"')[1]!.split('id="limits"')[0]!.split('<dialog')[0]!;
    const zoomLink = setup.match(/<a [^>]*href="\/site\/connect-[^"]+"[^>]*>([\s\S]*?)<\/a>/g);
    expect(zoomLink).toHaveLength(1);
    expect(zoomLink![0]).toContain('Enlarge the ');
    expect(zoomLink![0]).not.toContain('<img');
  });

  it('explains the account and format requirements before LinkedIn and Discord setup', async () => {
    const { default: guide } = await import('../app/(site)/site/networks/[network]/page');
    const intro = async (network: string) => {
      const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ network }) }));
      return renderedText(html.split('id="steps"')[0]!);
    };
    const linkedin = await intro('linkedin');
    const discord = await intro('discord');
    expect(linkedin).toContain('personal LinkedIn profile');
    expect(linkedin).toContain('doesn’t support company pages');
    expect(linkedin).toContain('For now, use text.');
    expect(discord).toContain('“Manage Server” permission');
    expect(discord).toContain('mentions don’t notify anyone');
    expect(discord).toContain('check your Discord channel before sending again');
  });

  it.each([
    ['closed', 'before', false],
    ['first-person', 'before', false],
    ['open', 'before', true],
    ['open', 'open', false],
  ] as const)('qualifies X setup with sign-ups %s and checkout %s', async (signUps, checkout, showNotice) => {
    vi.stubEnv('SIGNUPS', signUps);
    vi.spyOn(pricing, 'pricingStatus').mockReturnValue(checkout);
    const { default: guide } = await import('../app/(site)/site/networks/[network]/page');
    const intro = renderToStaticMarkup(await guide({ params: Promise.resolve({ network: 'x' }) })).split('id="steps"')[0]!;
    expect(intro.includes(pricing.pricingNotice({ prelaunch: false, emailList: false }).strong)).toBe(checkout === 'before');
    expect(intro.includes('If you already have access to X in Builtiz')).toBe(showNotice);
    expect(intro.includes('href="https://app.builtiz.test/social-accounts"')).toBe(signUps === 'open');
    expect(intro.includes(CLOSED_WORDS)).toBe(signUps !== 'open');
  });

  it.each(networkPages())('links to Social accounts for $name only when supported after launch', async (page) => {
    vi.stubEnv('SIGNUPS', 'open');
    const { default: guide } = await import('../app/(site)/site/networks/[network]/page');
    const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ network: page.slug }) }));
    if (page.slug !== 'x') expect(html).not.toContain('If you already have access to X in Builtiz');
    expect(html.includes('href="https://app.builtiz.test/social-accounts"')).toBe(!page.inReview);
  });

  it.each(networkPages())('shows setup only when $name is available and keeps test details internal', async (page) => {
    const { default: guide } = await import('../app/(site)/site/networks/[network]/page');
    const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ network: page.slug }) }));
    const main = html.split('<article')[1]!;
    const visible = renderedText(main.replace(/<details[^>]*>([\s\S]*?<\/summary>)[\s\S]*?<\/details>/g, '$1'));
    expect(visible).toContain(page.title);
    expect(visible).toContain(page.counts);
    expect(visible).toContain(page.example.text);
    expect(main.indexOf('id="example"')).toBeLessThan(main.indexOf('id="steps"'));
    expect(visible).not.toMatch(/delivery (?:has|have) been tested|delivery is still being tested|we tested/i);
    expect(main).not.toContain(page.checkedOn);
    expect(main).toContain(`href="/site/${page.capture}.webp"`);
    expect(main).toContain('What can Builtiz access?');
    expect(main).not.toContain('https://app.builtiz.test/social-accounts');
    expect(main).toContain(`How do I disconnect ${page.name}?`);
    for (const step of page.steps) {
      expect(main).toContain(step.title);
      expect(visible.includes(step.title)).toBe(!page.inReview);
    }
    if (page.tool) expect(main).toMatch(/<a [^>]*focus-visible:outline-card[^>]*>/);
    if (page.inReview) {
      expect(main).toMatch(/<summary [^>]*focus-visible:-outline-offset-4/);
      expect(visible).toContain('test accounts');
      expect(visible).toContain('Preview setup');
      expect(html).not.toContain(`Connect ${page.name} in`);
      expect(visible).not.toContain(CLOSED_WORDS);
    } else {
      expect(visible).toContain(CLOSED_WORDS);
      expect(main).toContain(page.slug === 'linkedin'
        ? `Builtiz allows up to ${DRAFT_IMAGES_MAX} images in a draft`
        : 'A post holds up to');
    }
  });
});

it.each(['mastodon', 'linkedin', 'x'])('flags unconfirmed image posts on %s before setup', (slug) => {
  const page = networkPages().find((entry) => entry.slug === slug)!;
  expect(page.example.details).toContain('hasn’t confirmed image posts');
});
