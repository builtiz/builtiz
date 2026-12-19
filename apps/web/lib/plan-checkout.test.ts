import { afterEach, describe, expect, it, vi } from 'vitest';
import { readAccountWith } from './current-account';
import { checkoutChoice, fetchCheckoutPlan, sandboxClientToken, sandboxPortalUrl, startSandboxCheckout } from './plan-checkout';
import { CLIENT_HEADER, CLIENT_HEADER_VALUE } from './proxy-rules';

afterEach(() => {
  readAccountWith(() => null);
  vi.unstubAllGlobals();
});

describe('sandbox checkout', () => {
  it('takes a known plan and billing period from the pricing link', () => {
    expect(checkoutChoice('pro', 'year')).toEqual({ plan: 'pro', billingInterval: 'year' });
    expect(checkoutChoice(['pro', 'builder'], 'day')).toEqual({ plan: 'builder', billingInterval: 'month' });
  });

  it('exposes only a sandbox Paddle client token', () => {
    expect(sandboxClientToken('test_checkout_1')).toBe('test_checkout_1');
    expect(sandboxClientToken('live_checkout_1')).toBeNull();
    expect(sandboxClientToken('test_')).toBeNull();
    expect(sandboxClientToken(undefined)).toBeNull();
  });

  it('creates a checkout with the selected terms and the account that chose them', async () => {
    readAccountWith(() => 'account-a');
    const fetcher = vi.fn().mockResolvedValue(Response.json({ transactionId: 'txn_00000000000000000000000003' }));
    vi.stubGlobal('fetch', fetcher);
    await expect(startSandboxCheckout('account-a', { plan: 'pro', billingInterval: 'year' })).resolves.toEqual({
      transactionId: 'txn_00000000000000000000000003',
    });
    expect(fetcher).toHaveBeenCalledWith('/api/plan/checkout', {
      method: 'POST',
      headers: {
        [CLIENT_HEADER]: CLIENT_HEADER_VALUE,
        'content-type': 'application/json',
        'x-builtiz-account': 'account-a',
      },
      cache: 'no-store',
      body: '{"plan":"pro","billingInterval":"year"}',
    });
  });

  it('distinguishes unavailable checkout from an account on Free', async () => {
    readAccountWith(() => 'a');
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(Response.json({ plan: null, checkoutAvailable: false }))
      .mockResolvedValueOnce(Response.json({ plan: null, checkoutAvailable: true })));
    await expect(fetchCheckoutPlan('a')).resolves.toEqual({ plan: null, checkoutAvailable: false });
    await expect(fetchCheckoutPlan('a')).rejects.toMatchObject({ status: 502 });
  });

  it('ignores a plan response after the account changes', async () => {
    let account = 'account-a';
    readAccountWith(() => account);
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => {
      account = 'account-b';
      return Response.json({ plan: 'pro', checkoutAvailable: false });
    }));
    await expect(fetchCheckoutPlan('account-a')).rejects.toMatchObject({ status: 401 });
  });

  it('rejects an unknown plan and a provider response without a transaction ID', async () => {
    readAccountWith(() => 'account-a');
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(Response.json({ plan: 'enterprise', checkoutAvailable: true }))
      .mockResolvedValueOnce(Response.json({ transactionId: 'https://example.test/checkout' })));
    await expect(fetchCheckoutPlan('account-a')).rejects.toMatchObject({ status: 502 });
    await expect(startSandboxCheckout('account-a', checkoutChoice('pro', 'year'))).rejects.toMatchObject({ status: 502 });
  });
});

describe('sandbox billing portal', () => {
  const host = 'https://sandbox-customer-portal.paddle.com';
  const home = host + '/cpl_' + 'a'.repeat(26);
  it('accepts a public sandbox homepage only', () => {
    expect(sandboxPortalUrl(home)).toBe(home);
    expect(sandboxPortalUrl(home + '/')).toBe(home + '/');
    for (const value of [
      undefined, '', host, home.replace('sandbox-', ''), home.replace('https:', 'http:'),
      home.replace('paddle.com', 'paddle.com.example.org'), home + '?token=example',
      home + '#session', home + '/payments', home.slice(0, -1), home + '0',
    ]) expect(sandboxPortalUrl(value)).toBeNull();
  });
});

describe('checkout recovery', () => {
  const transactionId = 'txn_00000000000000000000000001';
  const terms = { plan: 'builder', billingInterval: 'month' } as const;
  const active = { status: 'active', billingInterval: 'year', periodEndsAt: '2027-12-18T03:00:00.000Z', cancelAt: null };
  const open = { ...terms, state: 'open', transactionId };
  const pending = { ...terms, state: 'processing' };
  const uncertain = { ...terms, state: 'uncertain' };

  it.each([
    { plan: 'free', checkoutAvailable: true, checkout: open },
    { plan: 'free', checkoutAvailable: false, checkout: pending },
    { plan: 'free', checkoutAvailable: false, checkout: uncertain },
    { plan: 'pro', checkoutAvailable: false, activeInterval: 'year', subscription: active },
    { plan: 'pro', checkoutAvailable: false, activeInterval: 'year', subscription: { ...active, cancelAt: active.periodEndsAt } },
    { plan: 'builder', checkoutAvailable: false, subscription: { ...active, status: 'past_due' } },
    { plan: 'free', checkoutAvailable: false, subscription: { ...active, status: 'paused', periodEndsAt: null } },
  ])('preserves a server decision on return %#', async (response) => {
    readAccountWith(() => 'a');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(response)));
    await expect(fetchCheckoutPlan('a')).resolves.toEqual(response);
  });

  it.each([
    { plan: 'pro', checkoutAvailable: true },
    { plan: 'free', checkoutAvailable: true, checkout: uncertain },
    { plan: 'free', checkoutAvailable: true, checkout: pending },
    { plan: 'free', checkoutAvailable: true, checkout: { ...open, transactionId: 'txn_short' } },
    { plan: 'free', checkoutAvailable: true, checkout: { ...open, billingInterval: 'week' } },
    { plan: 'free', checkoutAvailable: true, checkout: { ...open, state: 'expired' } },
    { plan: 'builder', checkoutAvailable: false, activeInterval: 'month', subscription: active },
    { plan: 'pro', checkoutAvailable: false, subscription: { ...active, cancelAt: 'yesterday' } },
    { plan: 'free', checkoutAvailable: false, subscription: active, checkout: open },
    { plan: 'free', checkoutAvailable: false, subscription: { ...active, status: 'unknown' } },
  ])('rejects inconsistent or unrecognizable checkout state %#', async (response) => {
    readAccountWith(() => 'a');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(response)));
    await expect(fetchCheckoutPlan('a')).rejects.toMatchObject({ status: 502 });
  });

  it('sends an explicit replacement only for the exact earlier transaction', async () => {
    readAccountWith(() => 'a');
    const fetcher = vi.fn().mockResolvedValue(Response.json({ transactionId: 'txn_00000000000000000000000002' }));
    vi.stubGlobal('fetch', fetcher);
    const request = { plan: 'pro', billingInterval: 'year', replaceTransactionId: transactionId } as const;
    await startSandboxCheckout('a', request);
    expect(fetcher).toHaveBeenCalledWith('/api/plan/checkout', expect.objectContaining({ body: JSON.stringify(request) }));
  });

  it('preserves a reconciliation warning instead of inviting another checkout', async () => {
    readAccountWith(() => 'a');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ code: 'checkout_unconfirmed' }, { status: 503 })));
    await expect(startSandboxCheckout('a', terms)).rejects.toMatchObject({ status: 503, sentence: expect.stringContaining('could not confirm') });
  });
});
