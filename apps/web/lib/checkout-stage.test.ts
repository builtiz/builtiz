import { afterEach, expect, it, vi } from 'vitest';
import { recordCheckoutStage, stageForPaddleEvent } from './checkout-stage';
import { readAccountWith } from './current-account';

afterEach(() => {
  readAccountWith(() => null);
  vi.unstubAllGlobals();
});

it('reports an allowlisted stage once per launch using the scoped same-origin endpoint', () => {
  readAccountWith(() => 'account-a');
  const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetcher);
  const record = recordCheckoutStage('live', 'account-a');
  record('attempted');
  record('opened');
  record('opened');
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher).toHaveBeenLastCalledWith('/api/analytics/checkout', expect.objectContaining({
    method: 'POST', mode: 'same-origin', credentials: 'same-origin', keepalive: true,
    headers: { 'content-type': 'application/json', 'x-builtiz-client': 'web', 'x-builtiz-account': 'account-a' },
    body: '{"stage":"opened"}',
  }));
  recordCheckoutStage('live', 'account-a')('opened');
  expect(fetcher).toHaveBeenCalledTimes(3);
});

it('skips sandbox and ignores a stale or signed-out account', () => {
  let account: string | null = 'account-a';
  readAccountWith(() => account);
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  recordCheckoutStage('sandbox', 'account-a')('attempted');
  const record = recordCheckoutStage('live', 'account-a');
  account = 'account-b';
  record('opened');
  account = null;
  record('closed');
  expect(fetcher).not.toHaveBeenCalled();
});

it('ignores failed telemetry requests and synchronous fetch errors', async () => {
  readAccountWith(() => 'account-a');
  vi.stubGlobal('fetch', vi.fn().mockImplementationOnce(() => { throw new Error('offline'); })
    .mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(new Response(null, { status: 403 })));
  const record = recordCheckoutStage('live', 'account-a');
  expect(() => record('failed')).not.toThrow();
  expect(() => record('closed')).not.toThrow();
  expect(() => record('attempted')).not.toThrow();
  await Promise.resolve();
});

it.each([
  ['checkout.loaded', 'opened'],
  ['checkout.closed', 'closed'],
  ['checkout.error', 'failed'],
  ['checkout.payment.failed', 'failed'],
  ['checkout.payment.error', 'failed'],
  ['checkout.completed', 'awaiting_confirmation'],
  ['checkout.updated', null],
  ['private provider contents', null],
  [undefined, null],
] as const)('maps only the documented Paddle event name %s', (name, stage) => {
  expect(stageForPaddleEvent(name)).toBe(stage);
});
