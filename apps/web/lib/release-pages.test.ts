import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { liveNetworks } from './site-claims';
import type { PublishedRelease } from './site-pages';
import { renderedText } from './rendered-text.test-helper';

/** The docs and the changelog as they are drawn before a release and after one, so showing them is one changed line. */
async function site(release: PublishedRelease | null) {
  vi.resetModules();
  vi.stubEnv('SITE_HOST', 'builtiz.test');
  vi.stubEnv('APP_URL', 'https://app.builtiz.test');
  vi.stubEnv('SIGNUPS', 'closed');
  vi.doMock('./site-pages', async (original) => {
    const real = await original<typeof import('./site-pages')>();
    return { ...real, PUBLISHED_RELEASE: release, SITE_PAGES: real.sitePages(release) };
  });
  const [docs, selfHost, changelog, feed, footer, bar, showcase, home] = await Promise.all([
    import('../app/(site)/site/docs/page'),
    import('../app/(site)/site/docs/self-host/page'),
    import('../app/(site)/site/changelog/page'),
    import('../app/(site)/site/changelog/rss.xml/route'),
    import('../components/site/site-footer'),
    import('../components/site/site-bar'),
    import('../components/site/showcase'),
    import('../app/(site)/site/page'),
  ]);
  const hero = () => renderToStaticMarkup(createElement(showcase.Showcase, { begin: () => {}, networks: liveNetworks().map((one) => one.network), prelaunch: true, aiAvailable: true, hasDraft: false }));
  return { docs, selfHost, changelog, feed, footer, bar, hero, home };
}
const OUT = { version: '0.1.0', on: '2027-01-04', checked: '2027-01-05' };

vi.mock('next/navigation', () => ({ usePathname: () => '/', notFound: () => { throw new Error('This page is not found'); } }));

// Vite gives a picture's address only; Next gives its size too. The changelog's picture is not what is tested here.
vi.mock('../components/site/numbers-font', () => ({ numbersFont: { variable: '' } }));
vi.mock('next/image', () => ({ default: ({ alt }: { alt: string }) => createElement('img', { alt }) }));
vi.mock('../components/site/guide-image', () => ({ GuideImage: ({ capture }: { capture: string }) => createElement('img', { alt: capture }) }));

afterEach(() => {
  vi.doUnmock('./site-pages');
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('before a release is out', () => {
  it('answers not found for each page and the feed, and links to none of them', async () => {
    const { docs, selfHost, changelog, feed, footer, bar, hero, home } = await site(null);
    for (const page of [docs, selfHost, changelog]) {
      expect(() => renderToStaticMarkup(createElement(page.default))).toThrow('This page is not found');
      expect(page.metadata).toEqual({});
    }
    expect(feed.GET().status).toBe(404);
    const shell = renderToStaticMarkup(createElement(footer.SiteFooter)) + renderToStaticMarkup(createElement(bar.SiteBar, { signInHref: '/sign-in', launch: true, startHref: null }));
    expect(hero()).toContain('New accounts aren’t open yet.');
    expect(hero()).toContain('href="#example"');
    expect(hero()).toContain('href="#try-assistants"');
    const front = renderToStaticMarkup(createElement(home.default));
    expect(front).toContain('Not yet.');
    expect(shell + hero() + front).not.toMatch(/\/docs|\/changelog|open source|[Yy]our own copy/);
  });
});

describe('once a release is out', () => {
  it('draws the self-host page for that release, with a Copy button for each command', async () => {
    const { selfHost } = await site(OUT);
    const html = renderToStaticMarkup(createElement(selfHost.default));
    const text = renderedText(html);
    expect(text).toContain('git clone --branch v0.1.0 https://github.com/builtiz/builtiz.git');
    expect(html.match(/<pre/g)).toHaveLength(9);
    expect(html).toContain('/blob/v0.1.0/docs/self-host.md#restore');
    expect(html).not.toContain('/blob/dev/');
    expect(text).toContain('January 5, 2027, on v0.1.0');
    expect(html).toContain('"@type":"TechArticle"');
    // Each contents link leads to a section on the page.
    for (const [, id] of html.matchAll(/href="#([^"]+)"/g)) expect(html).toContain(`id="${id}"`);
  });

  it('draws the docs list, the changelog and its feed, linked from the footer and the menus', async () => {
    const { docs, changelog, feed, footer, bar, hero, home } = await site(OUT);
    expect(hero()).toContain('href="/docs/self-host"');
    expect(hero()).toContain('href="#example"');
    expect(hero()).toContain('href="#try-assistants"');
    const front = renderToStaticMarkup(createElement(home.default));
    expect(front).toContain('Yes, on your own computer.');
    expect(front).not.toContain('Not yet.');
    expect(renderToStaticMarkup(createElement(docs.default))).toContain('href="/docs/self-host"');
    const list = renderToStaticMarkup(createElement(changelog.default));
    expect(list).toContain('id="run-your-own-copy"');
    expect(list).toContain('href="/changelog/rss.xml"');
    const response = feed.GET();
    expect(response.headers.get('content-type')).toContain('application/rss+xml');
    expect(await response.text()).toContain('https://builtiz.test/changelog#run-your-own-copy');
    const foot = renderToStaticMarkup(createElement(footer.SiteFooter));
    for (const href of ['/docs', '/changelog', '/docs/self-host']) expect(foot).toContain(`href="${href}"`);
    expect(renderToStaticMarkup(createElement(bar.SiteBar, { signInHref: '/sign-in', launch: true, startHref: null })).match(/href="\/docs"/g)).toHaveLength(2);
  });
});
