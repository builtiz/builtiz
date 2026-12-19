import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sandbox = { mode: 'sandbox', token: 'test_checkout_1' } as const;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.doUnmock('@builtiz/contracts');
});

function mockBrowser() {
  const script = { onload: null as (() => void) | null, onerror: null as (() => void) | null, remove: vi.fn() };
  const location = { href: 'https://app.builtiz.example/pay?_ptxn=untrusted&other=1' };
  const sdk = { Environment: { set: vi.fn() }, Initialize: vi.fn(), Checkout: { open: vi.fn() } };
  const append = vi.fn();
  const replaceState = vi.fn((_state, _title, url: URL) => { location.href = url.href; });
  vi.stubGlobal('window', { location, history: { replaceState, state: {} }, setTimeout, clearTimeout, Paddle: sdk });
  vi.stubGlobal('document', { createElement: vi.fn(() => script), head: { append } });
  return { script, sdk, location, append, replaceState };
}

describe('Paddle.js initialization', () => {
  it('blocks live or mismatched tokens before reading the URL or adding a script', async () => {
    const browser = mockBrowser();
    const { loadPaddleCheckout } = await import('./paddle-checkout');
    await expect(loadPaddleCheckout({ mode: 'live', token: 'live_checkout_1' })).rejects.toThrow();
    await expect(loadPaddleCheckout({ mode: 'sandbox', token: 'live_checkout_1' })).rejects.toThrow();
    expect(browser.append).not.toHaveBeenCalled();
    expect(browser.replaceState).not.toHaveBeenCalled();
    expect(browser.sdk.Initialize).not.toHaveBeenCalled();
  });

  it('strips the auto-open query and initializes sandbox once with the matching token', async () => {
    const { script, sdk, location, append } = mockBrowser();
    const { loadPaddleCheckout } = await import('./paddle-checkout');
    const first = loadPaddleCheckout(sandbox);
    expect(loadPaddleCheckout(sandbox)).toBe(first);
    expect(location.href).toBe('https://app.builtiz.example/pay?other=1');
    expect(append).toHaveBeenCalledTimes(1);
    script.onload?.();
    await expect(first).resolves.toBe(sdk);
    expect(sdk.Environment.set).toHaveBeenCalledWith('sandbox');
    expect(sdk.Initialize).toHaveBeenCalledExactlyOnceWith({ token: sandbox.token, eventCallback: expect.any(Function) });
    expect(sdk.Checkout.open).not.toHaveBeenCalled();
    await expect(loadPaddleCheckout({ ...sandbox, token: 'test_different_1' })).rejects.toThrow();
  });

  it('uses Paddle production defaults only when a release explicitly opens live checkout', async () => {
    vi.doMock('@builtiz/contracts', async (importOriginal) => ({
      ...await importOriginal<typeof import('@builtiz/contracts')>(),
      PAID_CHECKOUT_READY: true,
    }));
    const { script, sdk } = mockBrowser();
    const { loadPaddleCheckout } = await import('./paddle-checkout');
    const loading = loadPaddleCheckout({ mode: 'live', token: 'live_checkout_1' });
    script.onload?.();
    await expect(loading).resolves.toBe(sdk);
    expect(sdk.Environment.set).not.toHaveBeenCalled();
    expect(sdk.Initialize).toHaveBeenCalledExactlyOnceWith({ token: 'live_checkout_1', eventCallback: expect.any(Function) });
    await expect(loadPaddleCheckout(sandbox)).rejects.toThrow();
  });

  it('refuses initialization if an auto-open parameter reappears while loading', async () => {
    const { script, sdk, location } = mockBrowser();
    const { loadPaddleCheckout } = await import('./paddle-checkout');
    const loading = loadPaddleCheckout(sandbox);
    location.href = 'https://app.builtiz.example/pay?_ptxn=changed';
    script.onload?.();
    await expect(loading).rejects.toThrow();
    expect(sdk.Initialize).not.toHaveBeenCalled();
  });
});

describe('checkout event ownership', () => {
  it('retires a closed overlay and accepts one identified completion until superseded', async () => {
    const { script, sdk } = mockBrowser();
    const { loadPaddleCheckout, listenToPaddleCheckout } = await import('./paddle-checkout');
    const loading = loadPaddleCheckout(sandbox);
    script.onload?.();
    const paddle = await loading;
    const close = vi.fn();
    paddle.Checkout.close = close;
    const callback = sdk.Initialize.mock.calls[0]![0].eventCallback;
    const first = vi.fn();
    const second = vi.fn();
    const stopFirst = listenToPaddleCheckout(paddle, 'first', first);
    callback({ name: 'checkout.closed' });
    callback({ name: 'checkout.completed' });
    callback({ name: 'checkout.completed', data: { transaction_id: 'other' } });
    expect(first).toHaveBeenCalledTimes(1);
    const stopSecond = listenToPaddleCheckout(paddle, 'second', second);
    stopFirst();
    callback({ name: 'checkout.completed', data: { transaction_id: 'first' } });
    callback({ name: 'checkout.completed' });
    expect(second).not.toHaveBeenCalled();
    expect(first).toHaveBeenCalledTimes(1);
    callback({ name: 'checkout.error' });
    const completion = { name: 'checkout.completed', data: { transaction_id: 'second' } };
    callback(completion);
    callback(completion);
    expect(second).toHaveBeenCalledTimes(2);
    expect(second).toHaveBeenLastCalledWith(completion);
    stopSecond();
    expect(close).not.toHaveBeenCalled();
    const stopActive = listenToPaddleCheckout(paddle, 'third', second);
    stopActive();
    stopActive();
    expect(close).toHaveBeenCalledTimes(1);
    callback({ name: 'checkout.completed', data: { transaction_id: 'third' } });
    expect(second).toHaveBeenCalledTimes(2);
  });
});
