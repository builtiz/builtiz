import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PayPage, { metadata } from '../app/(sign-in)/pay/page';

const transactionId = 'txn_00000000000000000000000001';

beforeEach(() => {
  vi.stubEnv('BUILTIZ_SITE_URL', 'https://builtiz.test');
  vi.stubEnv('BILLING', 'free');
  vi.stubEnv('PADDLE_SANDBOX_CLIENT_TOKEN', 'test_checkout_1');
  vi.stubEnv('PADDLE_LIVE_CLIENT_TOKEN', 'live_checkout_1');
});

afterEach(() => vi.unstubAllEnvs());

async function markup(_ptxn?: string | string[]) {
  return renderToStaticMarkup(await PayPage({ searchParams: Promise.resolve({ _ptxn }) }));
}

describe('the public payment page', () => {
  it('explains the product, closed checkout and recovery even without a transaction', async () => {
    const html = await markup();
    expect(html).toContain('Builtiz helps you write, preview and schedule posts across your social accounts.');
    expect(html).toContain('New payments are currently unavailable.');
    expect(html).toContain('Check your plan and any past payments');
    expect(html).toContain('href="/settings/plan" referrerPolicy="no-referrer"');
    for (const path of ['pricing', 'terms', 'privacy', 'refunds', 'support']) {
      expect(html).toContain(`href="https://builtiz.test/${path}" target="_blank" rel="noopener noreferrer"`);
    }
    expect(html).not.toContain('Continue to checkout');
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it('keeps a locked live checkout unavailable even with a valid transaction and token', async () => {
    vi.stubEnv('BILLING', 'live');
    const html = await markup(transactionId);
    expect(html).toContain('This payment link is unavailable.');
    expect(html).not.toContain('Continue to checkout');
    expect(html).not.toContain(transactionId);
  });

  it('keeps malformed and repeated transaction links on the existing recovery page', async () => {
    for (const value of ['private-canary', '', [transactionId, transactionId]]) {
      const html = await markup(value);
      expect(html).toContain('This payment link is unavailable.');
      expect(html).toContain('href="/settings/plan" referrerPolicy="no-referrer"');
      expect(html).not.toContain('Continue to checkout');
      expect(html).not.toContain('private-canary');
      expect(html).not.toContain(transactionId);
      expect(html).not.toContain('href="https://builtiz.test/');
    }
  });

  it('only presents the sandbox checkout with a valid transaction', async () => {
    vi.stubEnv('BILLING', 'sandbox');
    const html = await markup(transactionId);
    expect(html).toContain('Continue to sandbox checkout');
    expect(html).toContain('href="/settings/plan"');
    expect(html).toContain('View plan in Builtiz');
    for (const value of [undefined, 'invalid', [transactionId, transactionId]]) {
      const html = await markup(value);
      expect(html).toContain('This sandbox payment link is unavailable.');
      expect(html).not.toContain('Continue to sandbox checkout');
    }
  });

  it('preserves the self-hosted recovery page', async () => {
    vi.stubEnv('BUILTIZ_SITE_URL', '');
    const html = await markup();
    expect(html).toContain('This payment link is unavailable.');
    expect(html).not.toContain('Builtiz helps you write, preview and schedule');
    expect(html).not.toContain('href="https://builtiz.test/');
  });
});
