import { afterEach, describe, expect, it, vi } from 'vitest';
import { readAccountWith } from './current-account';
import { checkoutChoice, fetchCheckoutPlan, startPlanCheckout } from './plan-checkout';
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

  it('bounds a stalled status read without starting checkout', async () => {
    readAccountWith(() => 'account-a');
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const fetcher = vi.fn().mockResolvedValue(Response.json({ plan: 'free', checkoutAvailable: false }));
    vi.stubGlobal('fetch', fetcher);
    try {
      await fetchCheckoutPlan('account-a');
      expect(timeout).toHaveBeenCalledWith(15_000);
      expect(fetcher).toHaveBeenCalledWith('/api/plan', expect.objectContaining({ signal: timeout.mock.results[0]?.value }));
      expect(fetcher).toHaveBeenCalledTimes(1);
    } finally {
      timeout.mockRestore();
    }
  });

  it('never starts a live checkout while paid acquisitions are closed', async () => {
    readAccountWith(() => 'account-a');
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    await expect(startPlanCheckout('account-a', 'live', checkoutChoice('pro', 'year'))).rejects.toMatchObject({ status: 503 });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('creates a checkout with the selected terms and the account that chose them', async () => {
    readAccountWith(() => 'account-a');
    const fetcher = vi.fn().mockResolvedValue(Response.json({ transactionId: 'txn_00000000000000000000000003' }));
    vi.stubGlobal('fetch', fetcher);
    await expect(startPlanCheckout('account-a', 'sandbox', { plan: 'pro', billingInterval: 'year' })).resolves.toEqual({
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
    await expect(startPlanCheckout('account-a', 'sandbox', checkoutChoice('pro', 'year'))).rejects.toMatchObject({ status: 502 });
  });
});

describe('checkout recovery', () => {
  const transactionId = 'txn_00000000000000000000000001';
  const terms = { plan: 'builder', billingInterval: 'month' } as const;
  const active = { status: 'active', billingInterval: 'year', periodEndsAt: '2027-12-18T03:00:00.000Z', cancelAt: null };
  const open = { ...terms, state: 'open', transactionId };
  const restart = { ...open, state: 'restart' };
  const pending = { ...terms, state: 'processing' };
  const uncertain = { ...terms, state: 'uncertain' };

  const reference = '123e4567-e89b-42d3-a456-426614174000';

  it.each(['processing', 'uncertain'])('preserves a valid %s checkout reference', async (state) => {
    readAccountWith(() => 'a');
    const response = { plan: 'free', checkoutAvailable: false, checkout: { ...terms, state, reference } };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(response)));
    await expect(fetchCheckoutPlan('a')).resolves.toEqual(response);
  });

  it.each([
    { ...uncertain, reference: 'private-order-value' },
    { ...uncertain, reference: ` ${reference}` },
    { ...pending, reference: null },
    { ...pending, reference: { id: reference } },
    { ...open, reference },
    { ...restart, reference },
  ])('ignores a reference it cannot attach to a pending checkout %#', async ({ reference: suppliedReference, ...checkout }) => {
    readAccountWith(() => 'a');
    const checkoutAvailable = checkout.state === 'open' || checkout.state === 'restart';
    const response = { plan: 'free', checkoutAvailable, checkout };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ ...response, checkout: { ...checkout, reference: suppliedReference } })));
    await expect(fetchCheckoutPlan('a')).resolves.toEqual(response);
  });

  it.each([
    { plan: 'free', checkoutAvailable: true, checkout: open },
    { plan: 'free', checkoutAvailable: true, checkout: restart },
    { plan: 'free', checkoutAvailable: false, checkout: pending },
    { plan: 'free', checkoutAvailable: false, checkout: uncertain },
    { plan: 'pro', checkoutAvailable: false, activeInterval: 'year', subscription: active },
    { plan: 'pro', checkoutAvailable: false, activeInterval: 'year', subscription: { ...active, cancelAt: active.periodEndsAt } },
    { plan: 'builder', checkoutAvailable: false, subscription: { ...active, status: 'past_due' } },
    // The server decides whether X is paused, regardless of the clock on this device.
    { plan: 'builder', checkoutAvailable: false, subscription: { ...active, status: 'past_due', xGrace: { endsAt: '2020-01-01T00:00:00.000Z', expired: false } } },
    { plan: 'builder', checkoutAvailable: false, subscription: { ...active, status: 'past_due', xGrace: { endsAt: '2099-01-01T00:00:00.000Z', expired: true } } },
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
    { plan: 'free', checkoutAvailable: true, checkout: { ...restart, transactionId: undefined } },
    { plan: 'free', checkoutAvailable: true, checkout: { ...open, billingInterval: 'week' } },
    { plan: 'free', checkoutAvailable: true, checkout: { ...open, state: 'expired' } },
    { plan: 'builder', checkoutAvailable: false, activeInterval: 'month', subscription: active },
    { plan: 'pro', checkoutAvailable: false, subscription: { ...active, cancelAt: 'yesterday' } },
    { plan: 'pro', checkoutAvailable: false, subscription: { ...active, xGrace: { endsAt: active.periodEndsAt, expired: false } } },
    { plan: 'free', checkoutAvailable: false, subscription: { ...active, status: 'paused', xGrace: { endsAt: active.periodEndsAt, expired: true } } },
    { plan: 'pro', checkoutAvailable: false, subscription: { ...active, status: 'past_due', xGrace: null } },
    { plan: 'pro', checkoutAvailable: false, subscription: { ...active, status: 'past_due', xGrace: { endsAt: null, expired: false } } },
    { plan: 'pro', checkoutAvailable: false, subscription: { ...active, status: 'past_due', xGrace: { endsAt: '2026-06-01', expired: true } } },
    { plan: 'pro', checkoutAvailable: false, subscription: { ...active, status: 'past_due', xGrace: { endsAt: active.periodEndsAt, expired: 'false' } } },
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
    await startPlanCheckout('a', 'sandbox', request);
    expect(fetcher).toHaveBeenCalledWith('/api/plan/checkout', expect.objectContaining({ body: JSON.stringify(request) }));
  });

  it('forwards an explicitly confirmed restart for the current transaction', async () => {
    readAccountWith(() => 'a');
    const fetcher = vi.fn().mockResolvedValue(Response.json({ transactionId: 'txn_00000000000000000000000002' }));
    vi.stubGlobal('fetch', fetcher);
    const request = { ...terms, replaceTransactionId: transactionId, restart: true } as const;
    await startPlanCheckout('a', 'sandbox', request);
    expect(fetcher).toHaveBeenCalledWith('/api/plan/checkout', expect.objectContaining({ body: JSON.stringify(request) }));
  });

  it.each([
    ['123e4567-e89b-42d3-a456-426614174000', '123e4567-e89b-42d3-a456-426614174000'],
    ['private-canary', null],
  ])('keeps a support reference only when valid and directs the customer to support', async (value, reference) => {
    readAccountWith(() => 'a');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ code: 'checkout_unconfirmed' }, {
      status: 503, headers: { 'x-builtiz-reference': value },
    })));
    await expect(startPlanCheckout('a', 'sandbox', terms)).rejects.toMatchObject({
      status: 503, code: 'checkout_unconfirmed', reference,
      sentence: expect.stringContaining('Checkout is on hold'),
    });
  });
});

it('offers a safe next step for a rejected start without copying the provider response', async () => {
  readAccountWith(() => 'a');
  const reference = '123e4567-e89b-42d3-a456-426614174000';
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
    code: 'checkout_not_opened', message: 'provider details',
  }, { status: 503, headers: { 'x-builtiz-reference': reference } })));
  await expect(startPlanCheckout('a', 'sandbox', { plan: 'builder', billingInterval: 'month' })).rejects.toMatchObject({
    status: 503, code: 'checkout_not_opened',
    sentence: `No checkout was opened. Try again later or contact support. Reference: ${reference}`,
  });
});

it('shows only a validated support reference for a server error', async () => {
  readAccountWith(() => 'a');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json({}, { status: 503, headers: { 'x-builtiz-reference': '123e4567-e89b-42d3-a456-426614174000' } })).mockResolvedValueOnce(Response.json({}, { status: 503, headers: { 'x-builtiz-reference': 'secret-value' } })));
  await expect(fetchCheckoutPlan('a')).rejects.toMatchObject({ sentence: expect.stringContaining('123e4567-e89b-42d3-a456-426614174000') });
  await expect(fetchCheckoutPlan('a')).rejects.toMatchObject({ sentence: null });
});
