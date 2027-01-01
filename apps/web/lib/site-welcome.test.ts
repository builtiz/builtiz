import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WelcomePage, { metadata } from '../app/(sign-in)/welcome/page';
import { CLOSED_WORDS } from './site-claims';

vi.mock('next/server', () => ({ connection: async () => undefined }));

beforeEach(() => {
  vi.stubEnv('SITE_HOST', 'builtiz.test');
  vi.stubEnv('APP_URL', 'https://app.builtiz.test');
  vi.stubEnv('BUILTIZ_SITE_URL', 'https://builtiz.test');
  vi.stubEnv('SIGNUPS', 'closed');
});

afterEach(() => vi.unstubAllEnvs());

describe('public welcome on the app host', () => {
  it('shows availability and reachable product, sign-in and policy links before signup', async () => {
    const html = renderToStaticMarkup(await WelcomePage());
    expect(html).toContain(CLOSED_WORDS);
    expect(html).toContain('aria-describedby="welcome-access"');
    expect(html).toContain('href="/sign-in"');
    expect(html).not.toContain('href="/create-account"');
    expect(html).toContain('href="https://builtiz.test"');
    for (const page of ['pricing', 'terms', 'privacy', 'refunds', 'support']) {
      expect(html).toContain(`href="https://builtiz.test/${page}"`);
    }
    expect(html).toContain('aria-label="About Builtiz"');
    expect(metadata.robots).toEqual({ index: false, follow: true });
  });
  it('offers both creating an account and signing in directly when signup is open', async () => {
    vi.stubEnv('SIGNUPS', 'open');
    const html = renderToStaticMarkup(await WelcomePage());
    expect(html).toContain('href="/create-account"');
    expect(html).toContain('href="/sign-in"');
    expect(html).not.toContain(CLOSED_WORDS);
  });
});
