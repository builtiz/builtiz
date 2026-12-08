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

  it('says what happened, and where it could not stop it when only some were moved', () => {
    expect(undoWords({ kind: 'answered', answer: { outcome: 'undone', moved: 2, kept: 0 } })).toEqual({ title: 'Stopped', words: 'Nothing was posted. The post is back in your drafts.' });
    // Never "posted" for what could not be stopped: it may still be posting, on hold or failed.
    expect(undoWords({ kind: 'answered', answer: { outcome: 'partly', moved: 1, kept: 2 } }).words).toBe('Builtiz stopped this post on 1 social account. On 2 social accounts it had already started, so Builtiz could not stop it there. Open Builtiz to see where it posted.');
    // A post still being checked is never said to have started.
    expect(undoWords({ kind: 'answered', answer: { outcome: 'partly', moved: 1, kept: 0, checking: 1 } }).words).toBe('Builtiz stopped this post on 1 social account. On 1 social account Builtiz is still checking whether it posted, so it was not moved. Open Builtiz to see what happened.');
    expect(undoWords({ kind: 'answered', answer: { outcome: 'too_late', moved: 0, kept: 0, checking: 2 } })).toEqual({ title: 'Still checking', words: 'Builtiz is still checking whether this post was posted, so nothing was moved back. Open Builtiz in 15 minutes to see what happened.' });
    expect(undoWords({ kind: 'answered', answer: { outcome: 'too_late', moved: 0, kept: 1, checking: 1 } }).words).toBe('Builtiz had already started posting it. Nothing was moved back. On 1 social account Builtiz is still checking whether it posted, so it was not moved. Open Builtiz to see what happened.');
    expect(undoWords({ kind: 'unreachable' }).tryAgain).toBe(true);
    // Nothing left to move is not "back in your drafts" by this press.
    expect(undoWords({ kind: 'answered', answer: { outcome: 'undone', moved: 0, kept: 0 } }).words).toBe('Nothing was moved. The post was already back in your drafts, or changed in Builtiz.');
  });
});
