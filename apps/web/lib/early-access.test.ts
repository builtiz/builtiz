import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { EarlyAccessForm } from '../components/site/early-access-form';
import { renderedText } from './rendered-text.test-helper';
import { CONTACT_EMAIL, PRIVACY_HREF } from './site-claims';
import { checkBeforeSending, CONSENT_PRIVACY_WORDS, EARLY_ACCESS_CONSENT, EARLY_ACCESS_WORDS, earlyAccessAnswerFor, earlyAccessLine, leadsToFormHere, placeCursorOnArrival, sendEarlyAccess } from './early-access';

function answering(status: number, body: unknown): typeof fetch {
  return (async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })) as typeof fetch;
}

describe('the consent sentence', () => {
  it('associates the stored consent wording and both links with the email field', () => {
    const html = renderToStaticMarkup(createElement(EarlyAccessForm));
    const consent = html.match(/<p id="early-access-consent"[^>]*>.*?<\/p>/)?.[0] ?? '';
    expect(html).toMatch(/<input[^>]*aria-describedby="early-access-consent"/);
    expect(renderedText(consent)).toBe(EARLY_ACCESS_CONSENT);
    expect(consent).toContain(`href="mailto:${CONTACT_EMAIL}"`);
    expect(consent).toContain(`href="${PRIVACY_HREF}"`);
  });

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

describe('earlyAccessAnswerFor', () => {
  it('shows a saved or refused answer for the submitted address, including equivalent case and surrounding space', () => {
    const saved = { kind: 'saved' } as const;
    const refused = { kind: 'refused', sentence: 'Wait.' } as const;
    expect(earlyAccessAnswerFor(' A@B.CO ', 'a@b.co', saved)).toEqual(saved);
    expect(earlyAccessAnswerFor('a@b.co', 'a@b.co', refused)).toEqual(refused);
  });

  it('leaves a changed or emptied field ready for its own submission instead of showing the earlier answer', () => {
    for (const value of ['new@example.com', '', 'invalid']) {
      expect(earlyAccessAnswerFor(value, 'a@b.co', { kind: 'saved' })).toEqual({ kind: 'ready' });
      expect(earlyAccessAnswerFor(value, 'a@b.co', { kind: 'failed' })).toEqual({ kind: 'ready' });
    }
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

describe('the cursor on arriving at the form (the 13 Dec site audit)', () => {
  const at = { hash: '#early-access', typingElsewhere: false, fieldTop: 300, fieldBottom: 348, viewportHeight: 800 };

  it('goes to the field at the form\'s own address, while the field is on screen', () => {
    expect(placeCursorOnArrival(at)).toBe(true);
    // Partly on screen counts: the browser has brought the form into view.
    expect(placeCursorOnArrival({ ...at, fieldTop: 780, fieldBottom: 828 })).toBe(true);
    expect(placeCursorOnArrival({ ...at, hash: '' })).toBe(false);
    expect(placeCursorOnArrival({ ...at, hash: '#early-access-email' })).toBe(false);
  });

  it('stays where it is after a reload or Back that left the field off screen, so Space still scrolls', () => {
    expect(placeCursorOnArrival({ ...at, fieldTop: 2400, fieldBottom: 2448 })).toBe(false);
    expect(placeCursorOnArrival({ ...at, fieldTop: -200, fieldBottom: -152 })).toBe(false);
  });

  it('never takes the keys from another field the visitor is typing in, as the demo before the code loads', () => {
    expect(placeCursorOnArrival({ ...at, typingElsewhere: true })).toBe(false);
  });

  it('knows a link to the form on the page it is on, which changes no address when pressed again', () => {
    const here = 'https://builtiz.com/pricing#early-access';
    expect(leadsToFormHere('#early-access', here)).toBe(true);
    expect(leadsToFormHere('/pricing#early-access', here)).toBe(true);
    expect(leadsToFormHere('https://builtiz.com/pricing#early-access', 'https://builtiz.com/pricing')).toBe(true);
    // Another page's form is reached by arriving there, not by this.
    expect(leadsToFormHere('/#early-access', here)).toBe(false);
    expect(leadsToFormHere('https://app.builtiz.com/pricing#early-access', here)).toBe(false);
    expect(leadsToFormHere('#plans', here)).toBe(false);
  });
});
