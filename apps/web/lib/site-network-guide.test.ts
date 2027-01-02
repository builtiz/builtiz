import { renderedText } from './rendered-text.test-helper';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ASSISTANTS, TEST_GOOD_DAYS } from './site-assistants';
import { networkPages } from './site-networks';
import { PLANS } from './site-prices';
import * as pricing from './site-pricing';
import { X_FIRST_WEEK } from '@builtiz/connectors/rules';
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
  it('keeps the X image warning off other network guides', () => {
    for (const page of networkPages().filter(({ slug }) => slug !== 'x')) {
      expect(JSON.stringify(page), page.slug).not.toContain('Builtiz hasn’t confirmed image posts on X yet.');
    }
  });

  it('offers other published network guides with a current marker and separate review labels', async () => {
    const { default: guide } = await import('../app/(site)/site/networks/[network]/page');
    const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ network: 'bluesky' }) }));
    const siblings = html.split('aria-label="Network guides"')[1]!.split('</nav>')[0]!;
    expect(siblings).toMatch(/<span aria-current="page"[^>]*>[\s\S]*?Bluesky/);
    for (const page of networkPages().slice(0, 8).filter(({ slug }) => slug !== 'bluesky')) {
      expect(siblings).toContain(`href="${page.href}"`);
      if (page.inReview) expect(siblings).toMatch(/Not open yet\.|In review\./);
    }
    expect(siblings).toContain('min-h-11');
  });

  it('keeps setup and previews separate, and lists every public guide once', async () => {
    const { default: directory } = await import('../app/(site)/site/networks/page');
    const main = renderToStaticMarkup(directory()).split('<article')[1]!;
    const [examples, cards] = main.split('id="supported"');
    const [supported, previews] = cards!.split('id="previews"');
    for (const page of networkPages()) {
      const link = `href="${page.href}"`;
      expect(cards!.split(link)).toHaveLength(2);
      expect(page.inReview ? previews : supported).toContain(link);
      expect(main).toContain(page.destination);
      if (page.inReview) expect(examples).not.toContain(link);
      else expect(examples).toContain(`id="network-${page.slug}" href="${page.href}"`);
    }
    const selected = networkPages().find(({ inReview }) => !inReview)!;
    expect(examples).toContain(`href="${selected.href}"`);
    expect(examples).toContain(`href="/#write-${selected.slug}"`);
    expect(examples).toContain(selected.example.text);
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

  it('keeps a generic example link when verification for named assistant guides has expired', async () => {
    const latest = Math.max(0, ...ASSISTANTS.flatMap(({ lastTested }) => lastTested ? [Date.parse(lastTested)] : []));
    vi.setSystemTime(new Date(latest + TEST_GOOD_DAYS * 86_400_000));
    const { default: guide } = await import('../app/(site)/site/networks/[network]/page');
    const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ network: 'bluesky' }) }));
    expect(html).not.toContain('#first-draft-title');
    expect(html).toContain('href="/assistants#draft-example"');
    expect(html).toContain('Bluesky example');
  });

  it('keeps the generic example link when the configured address cannot be used', async () => {
    vi.stubEnv('NEXT_PUBLIC_MCP_URL', 'https://');
    const { default: guide } = await import('../app/(site)/site/networks/[network]/page');
    const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ network: 'bluesky' }) }));
    expect(html).not.toContain('#first-draft-title');
    expect(html).toContain('href="/assistants#draft-example"');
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

  it('explains the first week separately from the monthly X allowance', () => {
    const x = networkPages().find((page) => page.slug === 'x')!;
    const answer = x.faq.find(({ q }) => q === 'How many posts can I schedule on X?')!.a;
    for (const plan of [PLANS.builder, PLANS.pro]) {
      expect(answer).toContain(String(plan.xPostsPerMonth));
      expect(answer).toContain(`up to ${plan.xLinkPostsPerMonth} with links or images`);
    }
    expect(answer).toContain('A post with both counts once.');
    expect(answer).toContain('Builtiz hasn’t confirmed image posts on X yet.');
    expect(answer).toContain(`${X_FIRST_WEEK.postsPerDay} posts a day during its first week`);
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
      if (page.slug === 'linkedin') {
        expect(main).not.toContain('A post holds up to');
        expect(main).toContain('Use text for now. Builtiz hasn’t confirmed image delivery on LinkedIn.');
        expect(main).toContain('A Builtiz draft can hold up to');
        expect(main).toContain('LinkedIn allows apps to include');
      } else if (page.slug === 'x') expect(main).not.toContain('A post holds up to');
      else expect(main).toContain('A post holds up to');
    }
  });
});

it.each(['linkedin', 'x'])('flags unconfirmed image posts on %s before setup', (slug) => {
  const page = networkPages().find((entry) => entry.slug === slug)!;
  expect(page.example.details).toContain('hasn’t confirmed image posts');
});

it('keeps the X guide consistent while image delivery is unconfirmed', async () => {
  const { default: guide } = await import('../app/(site)/site/networks/[network]/page');
  const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ network: 'x' }) }));
  const page = networkPages().find((entry) => entry.slug === 'x')!;
  expect(page.example.format).toBe('Text post');
  expect(page.example.details).toContain('hasn’t confirmed image posts');
  expect(page.limits).not.toContainEqual(expect.stringMatching(/A post holds up to.*images/));
  expect(page.notDone).toContain('Builtiz hasn’t confirmed image posts on X yet.');
  expect(page.access.join(' ')).toContain('uploading media');
  expect(page.access.join(' ')).toContain('The upload permission is for images you add to a post.');
  expect(page.access.join(' ')).not.toContain('It uploads only the images');
  const visible = renderedText(html);
  expect(visible).toContain('Use text and links for now. Builtiz hasn’t confirmed image posts on X yet.');
  expect(visible).toContain('Builtiz hasn’t confirmed image posts on X yet.');
  expect(visible).not.toMatch(/A post holds up to .*images/);
});

it('records the checked Mastodon photo path without weakening its limits', () => {
  const page = networkPages().find((entry) => entry.slug === 'mastodon')!;
  expect(page.example.format).toBe('Sample newsletter announcement');
  expect(page.example.details).toContain('checked on a real Mastodon server');
  expect(page.limits.join(' ')).toContain('up to 4 images');
  expect(page.limits.join(' ')).toContain('description of up to 1,500 characters');
});

it('shows an Instagram caption example without suggesting it can be published alone', async () => {
  const { default: guide } = await import('../app/(site)/site/networks/[network]/page');
  const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ network: 'instagram' }) }));
  const visible = renderedText(html);
  expect(visible).toContain('Sample carousel caption');
  expect(visible).toContain('Instagram needs a photo or video to post.');
});
