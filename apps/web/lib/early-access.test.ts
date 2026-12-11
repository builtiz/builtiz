import { describe, expect, it } from 'vitest';
import { CONTACT_EMAIL } from './site-claims';
import { checkBeforeSending, CONSENT_PRIVACY_WORDS, EARLY_ACCESS_CONSENT, EARLY_ACCESS_WORDS, earlyAccessLine, sendEarlyAccess } from './early-access';

function answering(status: number, body: unknown): typeof fetch {
  return (async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })) as typeof fetch;
}

describe('the consent sentence', () => {
  it('holds the address to write to and the words that link to the privacy page, once each, in that order', () => {
    // The form splits the sentence on both to draw them as links; kept with each address as one sentence.
    const email = EARLY_ACCESS_CONSENT.indexOf(CONTACT_EMAIL);
    const privacy = EARLY_ACCESS_CONSENT.indexOf(CONSENT_PRIVACY_WORDS);
    expect(email).toBeGreaterThan(0);
    expect(privacy).toBeGreaterThan(email);
    expect(EARLY_ACCESS_CONSENT.split(CONTACT_EMAIL)).toHaveLength(2);
    expect(EARLY_ACCESS_CONSENT.split(CONSENT_PRIVACY_WORDS)).toHaveLength(2);
  });
});

describe('checkBeforeSending', () => {
  it('takes an address trimmed and in lower case, and answers a typo at once', () => {
    expect(checkBeforeSending('  Maya@Example.com ')).toEqual({ email: 'maya@example.com' });
    expect(checkBeforeSending('   ')).toEqual({ kind: 'empty' });
    for (const typo of ['maya', 'maya@example', 'maya @example.com', '@example.com']) expect(checkBeforeSending(typo)).toEqual({ kind: 'not-an-email' });
  });
});

describe('sendEarlyAccess', () => {
  it('sends JSON with the header only this app\'s pages add, and nothing but the address', async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const send = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response(JSON.stringify({ saved: true }), { status: 200 });
    }) as unknown as typeof fetch;
    expect(await sendEarlyAccess('maya@example.com', send)).toEqual({ kind: 'saved' });
    expect(seen!.url).toBe('/api/early-access');
    expect(seen!.init.method).toBe('POST');
    expect(seen!.init.headers).toMatchObject({ 'content-type': 'application/json', 'x-builtiz-client': 'web' });
    expect(JSON.parse(String(seen!.init.body))).toEqual({ email: 'maya@example.com' });
  });

  it('shows the API\'s sentence for a limit, and never a 5xx\'s words', async () => {
    expect(await sendEarlyAccess('a@b.co', answering(429, { message: 'Too many emails were sent from here. Yours was not saved. Try again in 1 hour.' }))).toEqual({
      kind: 'refused',
      sentence: 'Too many emails were sent from here. Yours was not saved. Try again in 1 hour.',
    });
    expect(await sendEarlyAccess('a@b.co', answering(500, { message: 'relation "x" does not exist' }))).toEqual({ kind: 'failed' });
    expect(await sendEarlyAccess('a@b.co', answering(502, '<html>'))).toEqual({ kind: 'failed' });
  });

  it('says to check the address when the API refuses it, and fails when nothing answers or the answer is odd', async () => {
    expect(await sendEarlyAccess('a@b.co', answering(400, { message: 'Check this email address. Nothing was saved.' }))).toEqual({ kind: 'not-an-email' });
    expect(await sendEarlyAccess('a@b.co', (async () => Promise.reject(new TypeError('offline'))) as typeof fetch)).toEqual({ kind: 'failed' });
    expect(await sendEarlyAccess('a@b.co', answering(200, { ok: 1 }))).toEqual({ kind: 'failed' });
  });
});

describe('earlyAccessLine', () => {
  it('says nothing while ready or sending, the thanks once saved, and each problem as a problem', () => {
    expect(earlyAccessLine({ kind: 'ready' })).toBeNull();
    expect(earlyAccessLine({ kind: 'sending' })).toBeNull();
    expect(earlyAccessLine({ kind: 'saved' })).toEqual({ words: EARLY_ACCESS_WORDS.saved, problem: false });
    expect(earlyAccessLine({ kind: 'empty' })).toEqual({ words: 'Type your email address first.', problem: true });
    expect(earlyAccessLine({ kind: 'not-an-email' })).toEqual({ words: 'Check this email address.', problem: true });
    expect(earlyAccessLine({ kind: 'failed' })).toEqual({ words: "Builtiz couldn't save your email. Try again.", problem: true });
    expect(earlyAccessLine({ kind: 'refused', sentence: 'Wait.' })).toEqual({ words: 'Wait.', problem: true });
  });
});

describe('the ids the launch links lead to', () => {
  it('live in plain code, so a page drawn on the server gets the words and not a stand-in', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const ids = await import('./early-access');
    expect(ids.EARLY_ACCESS_ID).toBe('early-access');
    expect(ids.EARLY_ACCESS_FIELD_ID).toBe('early-access-email');
    // A value exported from a 'use client' file reaches a server page as a function: `#${id}` then draws "#function…".
    const form = readFileSync(join(__dirname, '..', 'components', 'site', 'early-access-form.tsx'), 'utf8');
    expect(form.startsWith("'use client'")).toBe(true);
    expect(form).not.toMatch(/export const [A-Z_]+ =/);
  });
});
