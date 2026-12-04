import { afterEach, describe, expect, it, vi } from 'vitest';
import { pressUndo, secretOf, undoWords } from './undo-link';

afterEach(() => vi.unstubAllGlobals());

describe('the Undo link', () => {
  it('reads the secret from after #, and nothing that is not one', () => {
    expect(secretOf('#abcdefghijklmnopqrstuvwxyz_-0123')).toBe('abcdefghijklmnopqrstuvwxyz_-0123');
    expect(secretOf('')).toBeNull();
    expect(secretOf('#short')).toBeNull();
    expect(secretOf('#has spaces in it, so it is not one')).toBeNull();
  });

  it('sends the secret in the body, never in the address, with the web app\'s header', async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ outcome: 'undone', moved: 1, kept: 0 }), { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    const result = await pressUndo('0b6c2a52-0000-4000-8000-000000000000', 'secret-value-123456789');
    expect(result).toEqual({ kind: 'answered', answer: { outcome: 'undone', moved: 1, kept: 0 } });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('/api/undo-links/0b6c2a52-0000-4000-8000-000000000000');
    expect(url).not.toContain('secret');
    expect(JSON.parse(String(init?.body))).toEqual({ token: 'secret-value-123456789' });
    expect((init?.headers as Record<string, string>)['x-builtiz-client']).toBe('web');
  });

  it('a failed call or an odd answer is "did not answer", never "undone"', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('oops', { status: 502 })));
    expect(await pressUndo('id', 'secret-value-123456789')).toEqual({ kind: 'unreachable' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ outcome: 'maybe' }), { status: 200 })));
    expect(await pressUndo('id', 'secret-value-123456789')).toEqual({ kind: 'unreachable' });
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))));
    expect(await pressUndo('id', 'secret-value-123456789')).toEqual({ kind: 'unreachable' });
  });

  it('says what happened, and how many posted when only some were moved', () => {
    expect(undoWords({ kind: 'answered', answer: { outcome: 'undone', moved: 2, kept: 0 } }).title).toBe('Undone');
    expect(undoWords({ kind: 'answered', answer: { outcome: 'partly', moved: 1, kept: 2 } }).words).toBe('Builtiz moved 1 post back to your drafts. 2 posts had already started posting, so they posted.');
    expect(undoWords({ kind: 'unreachable' }).tryAgain).toBe(true);
  });
});
