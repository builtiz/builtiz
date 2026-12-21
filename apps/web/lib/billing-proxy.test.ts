import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, POST } from '../app/api/[[...path]]/route';
import { checkoutForPurchase, readWebBilling } from './billing-config';
import { CLIENT_HEADER, CLIENT_HEADER_VALUE } from './proxy-rules';

vi.mock('@builtiz/contracts', async (importOriginal) => ({
  ...await importOriginal<typeof import('@builtiz/contracts')>(),
  PAID_CHECKOUT_READY: true,
}));

const origin = 'https://app.builtiz.test';
const api = 'https://api.builtiz.test';
const portal = 'https://customer-portal.paddle.com/cpl_' + 'a'.repeat(26);
const selection = JSON.stringify({ plan: 'pro', billingInterval: 'year' });
const upstream = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal('fetch', upstream.mockImplementation(async () => Response.json({ ok: true })));
  vi.stubEnv('API_URL', api);
  vi.stubEnv('BILLING', 'live');
  vi.stubEnv('PADDLE_LIVE_CLIENT_TOKEN', 'live_synthetic_token');
  vi.stubEnv('PADDLE_LIVE_PORTAL_URL', portal);
  vi.stubEnv('PADDLE_SANDBOX_CLIENT_TOKEN', 'test_synthetic_token');
  vi.stubEnv('PADDLE_SANDBOX_PORTAL_URL', undefined);
});

afterEach(() => {
  upstream.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function checkout(browserMode: string) {
  return POST(new NextRequest(origin + '/api/plan/checkout', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', [CLIENT_HEADER]: CLIENT_HEADER_VALUE, 'x-builtiz-billing-mode': browserMode },
    body: selection,
  }), { params: Promise.resolve({ path: ['plan', 'checkout'] }) });
}

function expectForwarded(path: string, method: string, mode: string) {
  expect(upstream).toHaveBeenCalledTimes(1);
  const [target, init] = upstream.mock.calls[0]!;
  expect(String(target)).toBe(api + path);
  expect(init?.method).toBe(method);
  expect(new Headers(init?.headers).get('x-builtiz-billing-mode')).toBe(mode);
}

describe('the billing proxy with paid checkout enabled', () => {
  it.each([
    ['PADDLE_LIVE_CLIENT_TOKEN', undefined],
    ['PADDLE_LIVE_CLIENT_TOKEN', 'test_synthetic_token'],
    ['PADDLE_LIVE_PORTAL_URL', undefined],
    ['PADDLE_LIVE_PORTAL_URL', portal.replace('customer-portal', 'sandbox-customer-portal')],
  ] as const)('blocks a stale checkout but keeps plan reads when %s is missing or invalid (%#)', async (name, value) => {
    vi.stubEnv(name, value);
    const refused = await checkout('live');
    expect(refused.status).toBe(503);
    expect(refused.headers.get('cache-control')).toBe('no-store');
    expect(await refused.json()).toMatchObject({ code: 'checkout_not_opened' });
    expect(upstream).not.toHaveBeenCalled();

    const request = new NextRequest(origin + '/api/plan', { headers: { 'x-builtiz-billing-mode': 'sandbox' } });
    const response = await GET(request, { params: Promise.resolve({ path: ['plan'] }) });
    expect(response.status).toBe(200);
    expectForwarded('/api/plan', 'GET', 'live');
  });

  it('withholds live purchases without a portal but preserves existing payment links', () => {
    vi.stubEnv('PADDLE_LIVE_PORTAL_URL', undefined);
    const billing = readWebBilling(process.env);
    expect(checkoutForPurchase(billing)).toBeNull();
    expect(billing?.checkout).toEqual({ mode: 'live', token: 'live_synthetic_token' });
  });

  it('keeps invoice and payment management available without a checkout token', () => {
    vi.stubEnv('PADDLE_LIVE_CLIENT_TOKEN', undefined);
    expect(readWebBilling(process.env)).toEqual({ mode: 'live', checkout: null, portalHref: portal });
  });

  it.each(['live', 'sandbox'])('forwards a configured %s checkout with the server mode and original terms', async (mode) => {
    vi.stubEnv('BILLING', mode);
    const response = await checkout(mode === 'live' ? 'sandbox' : 'live');
    expect(response.status).toBe(200);
    expectForwarded('/api/plan/checkout', 'POST', mode);
    expect(upstream.mock.calls[0]![1]?.body).toBe(selection);
  });
});
