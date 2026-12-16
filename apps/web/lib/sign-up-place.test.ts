import { describe, expect, it } from 'vitest';
import { forgetSignUpPlace, keepSignUpPlace, networkComeBack, placeAfterSignIn, renewSignUpPlace, SIGN_UP_PLACE_KEY, signUpEmail, signUpPlaceFor, withNext } from './sign-up-place';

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

describe('where Sign in sends a person (review of #218)', () => {
  const back = { confirmed: true };
  const plain = { confirmed: false };

  it('uses the kept place only on the screen the email link opens, and never over a place in the address', () => {
    const storage = memory();
    keepSignUpPlace(storage, 'maya@builtiz.test', ALLOW, NOW);
    // A place in the address always wins, and the record is used up all the same.
    expect(placeAfterSignIn(storage, 'maya@builtiz.test', '/calendar', back, NOW + HOUR)).toBe('/calendar');
    expect(storage.data.has(SIGN_UP_PLACE_KEY)).toBe(false);
    // A record planted on a shared browser does nothing on a Sign in typed afresh: only the link's screen reads it.
    keepSignUpPlace(storage, 'maya@builtiz.test', ALLOW, NOW);
    expect(placeAfterSignIn(storage, 'maya@builtiz.test', '/', plain, NOW + HOUR)).toBe('/');
    expect(storage.data.has(SIGN_UP_PLACE_KEY)).toBe(false);
    keepSignUpPlace(storage, 'maya@builtiz.test', ALLOW, NOW);
    expect(placeAfterSignIn(storage, 'maya@builtiz.test', '/', back, NOW + HOUR)).toBe(ALLOW);
    expect(storage.data.has(SIGN_UP_PLACE_KEY)).toBe(false);
  });

  it('forgets the record whoever signs in, and gives another email nothing', () => {
    const storage = memory();
    keepSignUpPlace(storage, 'maya@builtiz.test', ALLOW, NOW);
    expect(placeAfterSignIn(storage, 'sam@builtiz.test', '/', back, NOW + HOUR)).toBe('/');
    expect(storage.data.has(SIGN_UP_PLACE_KEY)).toBe(false);
  });

  it('gives no place to a sign-in with no email, even against a record planted with none', () => {
    const storage = memory();
    storage.setItem(SIGN_UP_PLACE_KEY, JSON.stringify({ email: '', next: ALLOW, at: NOW }));
    expect(placeAfterSignIn(storage, '', '/', back, NOW + HOUR)).toBe('/');
    expect(storage.data.has(SIGN_UP_PLACE_KEY)).toBe(false);
  });

  it('a new keep always replaces the record, so a place planted on a shared browser never outlives the person\'s own try', () => {
    const storage = memory();
    keepSignUpPlace(storage, 'maya@builtiz.test', ALLOW, NOW);
    keepSignUpPlace(storage, 'Maya@builtiz.test', '/', NOW + HOUR);
    expect(signUpPlaceFor(storage, 'maya@builtiz.test', NOW + 2 * HOUR)).toBeNull();
    keepSignUpPlace(storage, 'maya@builtiz.test', ALLOW, NOW);
    // Another email's keep replaces it, place and all.
    keepSignUpPlace(storage, 'sam@builtiz.test', null, NOW + HOUR);
    expect(signUpPlaceFor(storage, 'maya@builtiz.test', NOW + 2 * HOUR)).toBeNull();
    expect(signUpEmail(storage, NOW + 2 * HOUR)).toBe('sam@builtiz.test');
  });

  it('removes a record it no longer trusts when it reads it', () => {
    const storage = memory();
    keepSignUpPlace(storage, 'maya@builtiz.test', ALLOW, NOW);
    expect(signUpEmail(storage, NOW + 25 * HOUR)).toBeNull();
    expect(storage.data.has(SIGN_UP_PLACE_KEY)).toBe(false);
    storage.setItem(SIGN_UP_PLACE_KEY, '{broken');
    expect(signUpEmail(storage, NOW)).toBeNull();
    expect(storage.data.has(SIGN_UP_PLACE_KEY)).toBe(false);
  });
});

describe('a network sign-in from the screen the email link opens', () => {
  it('comes back to that screen, which then uses the place kept for the email the network gave', () => {
    // The network tells the email only once it is back, so the choice waits for the return: never sent out with it.
    expect(networkComeBack('/', true)).toBe('/sign-in?confirmed=1');
    // A place in the address, or a Sign in typed afresh, goes where it went before.
    expect(networkComeBack('/calendar', true)).toBe('/calendar');
    expect(networkComeBack('/', false)).toBe('/');
    // Its own failure returns without "confirmed", so the screen never says the email link ran out.
    expect(withNext('/sign-in', networkComeBack('/', true))).toBe('/sign-in');
  });
});

describe('an email sent again', () => {
  it('gives the kept place a new day, as the new link has, and plants nothing where nothing was kept', () => {
    const storage = memory();
    keepSignUpPlace(storage, 'maya@builtiz.test', ALLOW, NOW);
    // Sent again at hour 23: the place lasts as long as the new link.
    renewSignUpPlace(storage, 'Maya@builtiz.test', NOW + 23 * HOUR);
    expect(signUpPlaceFor(storage, 'maya@builtiz.test', NOW + 40 * HOUR)).toBe(ALLOW);
    // Another email's resend, or one with nothing kept, changes nothing.
    renewSignUpPlace(storage, 'sam@builtiz.test', NOW + 41 * HOUR);
    expect(signUpPlaceFor(storage, 'maya@builtiz.test', NOW + 41 * HOUR)).toBe(ALLOW);
    const empty = memory();
    renewSignUpPlace(empty, 'maya@builtiz.test', NOW);
    expect(empty.data.size).toBe(0);
  });

  it('renews for at most 3 days from the first keep, as a Resend answers the same whether or not an email went', () => {
    const storage = memory();
    keepSignUpPlace(storage, 'maya@builtiz.test', ALLOW, NOW);
    for (let hour = 20; hour <= 60; hour += 20) renewSignUpPlace(storage, 'maya@builtiz.test', NOW + hour * HOUR);
    // Renewed at hour 60, so it still holds at hour 70.
    expect(signUpPlaceFor(storage, 'maya@builtiz.test', NOW + 70 * HOUR)).toBe(ALLOW);
    // A Resend past the third day gives no new day: the record ends a day after the last renewal before it.
    renewSignUpPlace(storage, 'maya@builtiz.test', NOW + 73 * HOUR);
    expect(signUpPlaceFor(storage, 'maya@builtiz.test', NOW + 85 * HOUR)).toBeNull();
  });
});
