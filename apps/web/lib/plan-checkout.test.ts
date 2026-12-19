import { afterEach, describe, expect, it, vi } from 'vitest';
import { readAccountWith } from './current-account';
import { checkoutChoice, fetchCheckoutPlan, sandboxClientToken, startSandboxCheckout } from './plan-checkout';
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
    const fetcher = vi.fn().mockResolvedValue(Response.json({ transactionId: 'txn_demoproyear' }));
    vi.stubGlobal('fetch', fetcher);
    await expect(startSandboxCheckout('account-a', { plan: 'pro', billingInterval: 'year' })).resolves.toEqual({
      transactionId: 'txn_demoproyear',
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
