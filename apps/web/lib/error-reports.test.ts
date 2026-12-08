import type { ErrorEvent } from '@sentry/nextjs';
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { scrubBrowserEvent, screenOf } from './error-reports';

// Sentry's browser SDK, replaced: the tests see what it is started with and what it is asked to send.
const sdk = vi.hoisted(() => ({ init: vi.fn(), captureException: vi.fn(), loads: 0 }));
vi.mock('@sentry/nextjs', () => {
  sdk.loads += 1;
  return {
    init: sdk.init,
    captureException: sdk.captureException,
    linkedErrorsIntegration: () => ({ name: 'LinkedErrors' }),
    dedupeIntegration: () => ({ name: 'Dedupe' }),
  };
});

const CANARY = 'BUILTIZ-CANARY-browser';

describe('browser error reports', () => {
  it('names the screen from the first part of the address only', () => {
    expect(screenOf('/')).toBe('write');
    expect(screenOf(`/drafts/${CANARY}`)).toBe('write');
    expect(screenOf(`/undo/${CANARY}`)).toBe('undo');
    expect(screenOf('/new-password')).toBe('new-password');
    expect(screenOf(`/${CANARY}`)).toBe('other');
  });

  it('keeps the type, place and script frames, and drops the words, the address and the browser', () => {
    const event = {
      event_id: 'abc',
      timestamp: 1,
      level: 'error',
      platform: 'javascript',
      message: CANARY,
      request: { url: `https://app.builtiz.com/new-password?token=${CANARY}`, headers: { Referer: CANARY, 'User-Agent': 'x' } },
      user: { ip_address: '{{auto}}' },
      contexts: { browser: { name: 'x' } },
      breadcrumbs: [{ category: 'ui.click', message: CANARY, data: { url: CANARY } }],
      tags: { where: 'browser', place: 'screen', screen: 'write', url: CANARY },
      exception: {
        values: [
          {
            type: 'SyntaxError',
            value: `Unexpected token in JSON at position 0: "${CANARY}"`,
            mechanism: { type: 'generic', handled: true, data: { words: CANARY } },
            stacktrace: {
              frames: [
                { filename: `https://app.builtiz.com/_next/static/chunks/app-1a2b.js?v=${CANARY}`, function: 'save', lineno: 1, colno: 99, vars: { text: CANARY } },
                { filename: `https://app.builtiz.com/undo/${CANARY}`, function: 'inline', lineno: 2 },
              ],
            },
          },
        ],
      },
    } as unknown as ErrorEvent;
    const scrubbed = scrubBrowserEvent(event, { originalException: new SyntaxError(CANARY) });
    expect(JSON.stringify(scrubbed)).not.toContain(CANARY);
    expect(scrubbed).toEqual({
      event_id: 'abc',
      timestamp: 1,
      level: 'error',
      platform: 'javascript',
      tags: { where: 'browser', place: 'screen', screen: 'write' },
      exception: {
        values: [
          {
            type: 'SyntaxError',
            value: '',
            mechanism: { type: 'generic', handled: true },
            stacktrace: {
              frames: [
                { filename: 'https://app.builtiz.com/_next/static/chunks/app-1a2b.js', function: 'save', lineno: 1, colno: 99 },
                { filename: 'page', function: 'inline', lineno: 2 },
              ],
            },
          },
        ],
      },
    });
  });

  it('reports a rejection that is not an error by its kind only', () => {
    const event = { exception: { values: [{ type: 'Error', value: `Object captured as promise rejection with keys: ${CANARY}` }] } } as unknown as ErrorEvent;
    expect(scrubBrowserEvent(event, { originalException: { [CANARY]: 1 } })).toEqual({ exception: { values: [{ type: 'NonError', value: '' }] } });
  });
});

describe('when the browser reports', () => {
  const DSN = 'http://public@127.0.0.1:4999/1';

  beforeEach(() => {
    vi.resetModules();
    sdk.init.mockReset().mockReturnValue({ getDsn: () => ({ host: '127.0.0.1' }) });
    sdk.captureException.mockReset();
    sdk.loads = 0;
    vi.stubGlobal('window', { location: { origin: 'https://app.builtiz.com', pathname: `/drafts/${CANARY}` } });
    vi.stubEnv('BUILTIZ_SITE_URL', 'https://builtiz.com');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  const fresh = async () => import('./error-reports');

  it('loads nothing without NEXT_PUBLIC_SENTRY_DSN', async () => {
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', '');
    const reports = await fresh();
    reports.allowErrorReports();
    reports.reportError(new Error(CANARY), 'page');
    await settle();
    expect(sdk.loads).toBe(0);
  });

  it('loads nothing on a page whose frame did not allow reports (the public pages)', async () => {
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', DSN);
    const reports = await fresh();
    reports.reportError(new Error(CANARY), 'screen');
    await settle();
    expect(sdk.loads).toBe(0);
  });

  it("loads nothing on the site's own address, even if allowed", async () => {
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', DSN);
    vi.stubGlobal('window', { location: { origin: 'https://builtiz.com', pathname: '/' } });
    const reports = await fresh();
    reports.allowErrorReports();
    reports.reportError(new Error(CANARY), 'page');
    await settle();
    expect(sdk.loads).toBe(0);
  });

  it("starts Sentry with none of its own integrations, and sends the error with the screen's name only", async () => {
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', DSN);
    const reports = await fresh();
    reports.allowErrorReports();
    const error = new Error(CANARY);
    reports.reportError(error, 'promise');
    await settle();
    expect(sdk.init).toHaveBeenCalledTimes(1);
    const options = sdk.init.mock.calls[0]![0];
    expect(options).toMatchObject({ dsn: DSN, defaultIntegrations: false, sendClientReports: false, tracesSampleRate: 0, maxBreadcrumbs: 0 });
    expect(options.integrations.map((i: { name: string }) => i.name)).toEqual(['LinkedErrors', 'Dedupe']);
    expect(options.dataCollection).toMatchObject({ userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false, stackFrameVariables: false });
    expect(options.beforeBreadcrumb()).toBeNull();
    expect(sdk.captureException).toHaveBeenCalledWith(error, { tags: { where: 'browser', place: 'promise', screen: 'write' } });
  });

  it('sends at most 10 a minute from one place on one screen, and others still go', async () => {
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', DSN);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const reports = await fresh();
      reports.allowErrorReports();
      for (let i = 0; i < 14; i += 1) reports.reportError(new Error(`${CANARY} ${i}`), 'page');
      reports.reportError(new Error(CANARY), 'promise');
      await settle();
      const tags = sdk.captureException.mock.calls.map((call) => (call[1] as { tags: { place: string } }).tags.place);
      expect(tags).toEqual([...Array<string>(10).fill('page'), 'promise']);
      // A minute later the place may report again.
      vi.setSystemTime(Date.now() + 60_000);
      reports.reportError(new Error(CANARY), 'page');
      await settle();
      expect(sdk.captureException).toHaveBeenCalledTimes(12);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends nothing when Sentry cannot read its address', async () => {
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', 'not-a-dsn');
    sdk.init.mockReturnValue({ getDsn: () => undefined });
    const reports = await fresh();
    reports.allowErrorReports();
    reports.reportError(new Error(CANARY), 'page');
    await settle();
    expect(sdk.captureException).not.toHaveBeenCalled();
  });
});

describe('where Sentry can load', () => {
  it('only lib/error-reports.ts names it, and only the app and sign-in frames mount ErrorReports', () => {
    const root = new URL('../', import.meta.url);
    const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(
      (name) => /\.(ts|tsx|mjs)$/.test(name) && !name.includes('node_modules') && !name.startsWith('.next') && !name.endsWith('.test.ts'),
    );
    const naming = files.filter((name) => readFileSync(new URL(name, root), 'utf8').includes('@sentry/'));
    expect(naming).toEqual(['lib/error-reports.ts']);
    const mounting = files.filter((name) => readFileSync(new URL(name, root), 'utf8').includes('<ErrorReports'));
    expect(mounting.sort()).toEqual(['app/(app)/layout.tsx', 'app/(sign-in)/layout.tsx']);
  });
});

describe('a message of several lines', () => {
  it('is sent with no frames, since its lines can read as frames', () => {
    const event = {
      exception: { values: [{ type: 'Error', value: 'x', stacktrace: { frames: [{ filename: 'https://app.builtiz.com/_next/static/chunks/a.js', function: `Alice ${CANARY}`, lineno: 1 }] } }] },
    } as unknown as ErrorEvent;
    const cause = new Error(`first\n    at ${CANARY} (https://app.builtiz.com/x.js:1:2)`);
    expect(scrubBrowserEvent(event, { originalException: new Error('outer', { cause }) })).toEqual({ exception: { values: [{ type: 'Error', value: '' }] } });
  });

  it("is checked in an AggregateError's own errors, deep causes, and an error with no name", () => {
    const frames = { frames: [{ filename: 'https://app.builtiz.com/_next/static/chunks/a.js', function: 'Alice', lineno: 1234 }] };
    const event = (n: number) => ({ exception: { values: Array.from({ length: n }, () => ({ type: 'Error', value: '', stacktrace: frames })) } }) as unknown as ErrorEvent;
    const wordy = new Error(`could not save\n  at Alice (call 555:1234)`);
    const sentWithout = (thrown: unknown, n: number) => scrubBrowserEvent(event(n), { originalException: thrown }).exception!.values!.every((value) => value.stacktrace === undefined);
    expect(sentWithout(new AggregateError([wordy], 'one line'), 2)).toBe(true);
    let deep: Error = wordy;
    for (let i = 0; i < 5; i += 1) deep = new Error(`level ${i}`, { cause: deep });
    expect(sentWithout(deep, 6)).toBe(true);
    const nameless = new Error(`at home with Alice (BlueDoor:12:34)`);
    nameless.name = '';
    expect(sentWithout(nameless, 1)).toBe(true);
    // More errors listed than were checked: none get frames.
    expect(sentWithout(new Error('one line'), 2)).toBe(true);
    // The plain case keeps them.
    expect(sentWithout(new Error('one line'), 1)).toBe(false);
  });

  it('keeps no function name that is not code', () => {
    const event = { exception: { values: [{ type: 'Error', value: '', stacktrace: { frames: [{ filename: 'x', function: `Alice Smith told me ${CANARY}`, lineno: 1 }, { filename: 'x', function: 'Object.save', lineno: 2 }] } }] } } as unknown as ErrorEvent;
    expect(scrubBrowserEvent(event, { originalException: new Error('one line') }).exception!.values![0]!.stacktrace!.frames).toEqual([
      { filename: 'page', lineno: 1 },
      { filename: 'page', function: 'Object.save', lineno: 2 },
    ]);
  });
});
