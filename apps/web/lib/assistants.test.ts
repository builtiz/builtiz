import type { Assistant } from '@builtiz/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { allowRequest, choiceLine, describeRequest, disconnectAssistant, lastUsedLine, serverAddress, startingChoice } from './assistants';

const ASSISTANT: Assistant = { id: 'a1', name: 'Claude', address: 'claude.ai', canPost: false, socialAccountIds: ['s1', 'gone'], connectedAt: '2026-12-01T00:00:00.000Z', lastUsedOn: null };

afterEach(() => vi.unstubAllGlobals());

function answer(status: number, body?: unknown) {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

describe('the permission screen\'s starting choice', () => {
  it('starts a new assistant on "Schedule after you confirm" with every social account ticked', () => {
    expect(startingChoice(null, ['s1', 's2'])).toEqual({ canPost: true, socialAccountIds: ['s1', 's2'] });
  });

  it('starts a connected one on what it may do today, without accounts that are gone', () => {
    expect(startingChoice(ASSISTANT, ['s1', 's2'])).toEqual({ canPost: false, socialAccountIds: ['s1'] });
  });
});

describe('words', () => {
  it('says what an assistant may do in one line', () => {
    expect(choiceLine(true)).toBe('Schedules after you confirm in the chat');
    expect(choiceLine(false)).toBe('Drafts only');
  });

  it('says when it was last used, by its day', () => {
    const today = new Date('2026-12-04T23:59:59Z');
    expect(lastUsedLine(null, today)).toBe('Not used yet');
    expect(lastUsedLine('2026-12-04', today)).toBe('Last used today');
    expect(lastUsedLine('2026-12-03', today)).toBe('Last used yesterday');
    expect(lastUsedLine('2026-11-24', today)).toBe('Last used 10 days ago');
    // Just after midnight UTC, yesterday is still yesterday.
    expect(lastUsedLine('2026-12-04', new Date('2026-12-05T00:00:01Z'))).toBe('Last used yesterday');
  });

  it('gives the address to paste: the one this copy is given, else its own', () => {
    expect(serverAddress('https://app.builtiz.com', undefined)).toBe('https://app.builtiz.com/mcp');
    expect(serverAddress('https://app.builtiz.com', 'https://mcp.builtiz.com/mcp')).toBe('https://mcp.builtiz.com/mcp');
  });
});

describe('calls', () => {
  it('sends the signed request as one value, and reads the answer', async () => {
    const fetch = answer(200, { name: 'Claude', address: 'claude.ai', connected: null });
    expect(await describeRequest('a=1&sig=x')).toEqual({ kind: 'ok', value: { name: 'Claude', address: 'claude.ai', connected: null } });
    expect(fetch.mock.calls[0]![0]).toBe('/api/assistants/allow?request=a%3D1%26sig%3Dx');
  });

  it('says "signed out" on 401, so the screen can send the person to sign in', async () => {
    answer(401, { message: 'Sign in to use Builtiz. Nothing was changed.' });
    expect(await describeRequest('a=1')).toEqual({ kind: 'signed_out' });
  });

  it('keeps the API\'s own sentence for a refusal', async () => {
    answer(400, { message: 'This request to connect has expired, so nothing was changed. Start again from your AI assistant.' });
    expect(await allowRequest('a=1', { canPost: true, socialAccountIds: [] })).toEqual({ kind: 'refused', message: 'This request to connect has expired, so nothing was changed. Start again from your AI assistant.' });
  });

  it('sends a change with the page header, and reads an empty answer', async () => {
    const fetch = answer(204);
    expect(await disconnectAssistant('a1')).toEqual({ kind: 'ok', value: null });
    const init = fetch.mock.calls[0]![1] as RequestInit;
    expect(init.method).toBe('DELETE');
    expect(new Headers(init.headers).get('x-builtiz-client')).toBe('web');
  });

  it('treats an answer it cannot read, or no answer, as Builtiz not answering', async () => {
    answer(200, { nope: true });
    expect(await describeRequest('a=1')).toEqual({ kind: 'unreachable' });
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))));
    expect(await describeRequest('a=1')).toEqual({ kind: 'unreachable' });
  });
});
