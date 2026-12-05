import type { ErrorEvent } from '@sentry/nextjs';
import { describe, expect, it } from 'vitest';
import { scrubBrowserEvent, screenOf } from './error-reports';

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
