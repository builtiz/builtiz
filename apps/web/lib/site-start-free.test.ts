import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/font/google', () => ({ Figtree: () => ({ variable: '' }), Fredoka: () => ({ variable: '' }) }));
vi.mock('next/navigation', () => ({ usePathname: () => '/pricing' }));

async function header(mode: string | undefined, hosted = true) {
  // The layout reads the site's settings at module load, as it does at build time.
  vi.resetModules();
  vi.stubEnv('SIGNUPS', mode);
  vi.stubEnv('SITE_HOST', hosted ? 'builtiz.test' : undefined);
  vi.stubEnv('APP_URL', hosted ? 'https://app.builtiz.test' : undefined);
  const { default: Layout } = await import('../app/(site)/layout');
  const html = renderToStaticMarkup(createElement(Layout, { children: null }));
  return html.slice(0, html.indexOf('</header>'));
}

afterEach(() => vi.unstubAllEnvs());

describe('the main action in the public header', () => {
  it.each(['closed', 'first-person', 'open'])('keeps one Sign in link before the main action when registration is %s', async (mode) => {
    const bar = await header(mode);
    const links = bar.match(/<li[^>]*><a [^>]*href="https:\/\/app\.builtiz\.test\/sign-in"[^>]*>Sign in<\/a><\/li>/g);
    expect(links).toHaveLength(1);
    expect(links?.[0]).not.toMatch(/hidden|tabindex="-1"/);
    expect(bar.indexOf('Sign in')).toBeLessThan(bar.indexOf(mode === 'open' ? 'Start free' : 'Email me'));
  });

  it('goes straight to the app’s account form only when registration is open', async () => {
    const bar = await header('open');
    expect(bar).toContain('href="https://app.builtiz.test/sign-in"');
    expect(bar).toMatch(/<a [^>]*href="https:\/\/app\.builtiz\.test\/create-account"[^>]*>Start free<\/a>/);
    expect(bar).not.toContain('Email me at launch');
    expect(bar).not.toContain('#early-access');
  });

  it.each(['closed', 'first-person', '', undefined])('keeps the launch form when SIGNUPS is %s', async (mode) => {
    const bar = await header(mode);
    expect(bar).toContain('href="/#early-access"');
    expect(bar.replace(/<[^>]*>/g, '')).toContain('Email me at launch');
    expect(bar).not.toContain('Start free');
    expect(bar).not.toContain('/create-account');
  });

  it('never invents an app address on a copy without a site', async () => {
    const bar = await header('open', false);
    expect(bar).not.toContain('Start free');
    expect(bar).not.toContain('/create-account');
  });
});
