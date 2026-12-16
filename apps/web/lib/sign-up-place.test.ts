import { describe, expect, it } from 'vitest';
import { forgetSignUpPlace, keepSignUpPlace, SIGN_UP_PLACE_KEY, signUpEmail, signUpPlaceFor, withNext } from './sign-up-place';

function memory(): Storage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => void data.delete(key),
    setItem: (key, value) => void data.set(key, String(value)),
  };
}

const NOW = Date.parse('2026-12-16T09:00:00Z');
const HOUR = 60 * 60 * 1000;
const ALLOW = '/assistants/allow?client_id=abc&redirect_uri=https%3A%2F%2Fclaude.ai%2Fcb&state=x';
const HOSTILE = ['https://evil.example', '//evil.example', '/\\evil.example', '/x/..//evil.example', 'javascript:alert(1)', '/api/drafts', '/sign-in?next=/x', '/%2e%2e//evil.example', ' //evil.example'];

describe('the address of a sign-in screen keeps where the person was going', () => {
  it('adds the place to a sign-in screen, and nothing for the start or a place elsewhere', () => {
    expect(withNext('/create-account', ALLOW)).toBe(`/create-account?next=${encodeURIComponent(ALLOW)}`);
    expect(withNext('/check-email?email=a%40b.test', ALLOW)).toBe(`/check-email?email=a%40b.test&next=${encodeURIComponent(ALLOW)}`);
    expect(withNext('/sign-in', '/')).toBe('/sign-in');
    expect(withNext('/sign-in', null)).toBe('/sign-in');
    for (const hostile of HOSTILE) expect(withNext('/create-account', hostile)).toBe('/create-account');
  });
});

describe('the place kept in this browser for the email link', () => {
  it('takes a person who confirms in a new tab to where they were going, once, and only for the email that made it', () => {
    const storage = memory();
    keepSignUpPlace(storage, 'Maya@Builtiz.test', ALLOW, NOW);
    // Another email signing in on this browser does not get it, and does not use it up.
    expect(signUpPlaceFor(storage, 'someone@builtiz.test', NOW + HOUR)).toBeNull();
    expect(signUpPlaceFor(storage, ' maya@builtiz.TEST ', NOW + HOUR)).toBe(ALLOW);
    forgetSignUpPlace(storage);
    expect(signUpPlaceFor(storage, 'maya@builtiz.test', NOW + HOUR)).toBeNull();
    expect(storage.data.size).toBe(0);
  });

  it('lasts as long as the confirmation link, 1 day', () => {
    const storage = memory();
    keepSignUpPlace(storage, 'maya@builtiz.test', ALLOW, NOW);
    expect(signUpPlaceFor(storage, 'maya@builtiz.test', NOW + 24 * HOUR)).toBe(ALLOW);
    expect(signUpPlaceFor(storage, 'maya@builtiz.test', NOW + 24 * HOUR + 1)).toBeNull();
    expect(signUpEmail(storage, NOW + 24 * HOUR + 1)).toBeNull();
    // A time ahead of now (a clock moved back) is not trusted either.
    keepSignUpPlace(storage, 'maya@builtiz.test', ALLOW, NOW + HOUR);
    expect(signUpPlaceFor(storage, 'maya@builtiz.test', NOW)).toBeNull();
  });

  it('never keeps or gives a place outside the app', () => {
    const storage = memory();
    for (const hostile of HOSTILE) {
      keepSignUpPlace(storage, 'maya@builtiz.test', hostile, NOW);
      expect(signUpPlaceFor(storage, 'maya@builtiz.test', NOW)).toBeNull();
    }
    // A value written by anything else in this browser is read through the same check.
    for (const hostile of HOSTILE) {
      storage.setItem(SIGN_UP_PLACE_KEY, JSON.stringify({ email: 'maya@builtiz.test', next: hostile, at: NOW }));
      expect(signUpPlaceFor(storage, 'maya@builtiz.test', NOW)).toBeNull();
    }
    for (const broken of ['nope', '{}', '[]', 'null', JSON.stringify({ email: 1, next: ALLOW, at: NOW }), JSON.stringify({ email: 'maya@builtiz.test', next: ALLOW, at: 'soon' })]) {
      storage.setItem(SIGN_UP_PLACE_KEY, broken);
      expect(signUpPlaceFor(storage, 'maya@builtiz.test', NOW)).toBeNull();
      expect(signUpEmail(storage, NOW)).toBeNull();
    }
  });

  it('keeps the email alone when there is no place, so the sign-in after the link needs only the password', () => {
    const storage = memory();
    keepSignUpPlace(storage, 'maya@builtiz.test', null, NOW);
    expect(signUpEmail(storage, NOW + HOUR)).toBe('maya@builtiz.test');
    expect(signUpPlaceFor(storage, 'maya@builtiz.test', NOW + HOUR)).toBeNull();
  });

  it('does nothing in a browser that keeps nothing', () => {
    const refusing = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }, removeItem: () => { throw new Error('denied'); } };
    expect(() => keepSignUpPlace(refusing, 'maya@builtiz.test', ALLOW, NOW)).not.toThrow();
    expect(signUpPlaceFor(refusing, 'maya@builtiz.test', NOW)).toBeNull();
    expect(() => forgetSignUpPlace(refusing)).not.toThrow();
    expect(signUpPlaceFor(null, 'maya@builtiz.test', NOW)).toBeNull();
  });
});
