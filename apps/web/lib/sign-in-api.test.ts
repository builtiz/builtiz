import { NOT_THROUGH_THE_APP } from '@builtiz/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { finishSignUp, peekSignUp, setFirstPassword, signIn, startSignUp } from './sign-in-api';

const answer = (status: number, body: object) => vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

describe('a refusal (403) is told apart by what it says', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('an email that is not confirmed yet', async () => {
    vi.stubGlobal('fetch', answer(403, { code: 'EMAIL_NOT_VERIFIED' }));
    expect(await signIn('sam@builtiz.test', 'a-password-1')).toEqual({ kind: 'unconfirmed' });
  });

  it('a page opened at another address than Builtiz’s own', async () => {
    vi.stubGlobal('fetch', answer(403, { message: NOT_THROUGH_THE_APP }));
    expect(await signIn('sam@builtiz.test', 'a-password-1')).toEqual({ kind: 'not_here' });
  });

  it('any other refusal keeps the screen’s own words, never "open Builtiz at its usual address"', async () => {
    vi.stubGlobal('fetch', answer(403, { message: 'Sign in again, then set a password. Nothing was changed.' }));
    expect(await setFirstPassword('a-new-password-1')).toEqual({ kind: 'refused' });
  });
});

describe('the emailed link of Create account', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps an email refusal distinct from a missing set-up code on a new copy', async () => {
    vi.stubGlobal('fetch', answer(400, { message: 'Use another email.' }));
    expect(await startSignUp("o'brien@builtiz.test")).toEqual({ kind: 'refused' });
    vi.stubGlobal('fetch', answer(403, { code: 'needs_setup_code' }));
    expect(await startSignUp('sam@builtiz.test')).toEqual({ kind: 'refused', needsSetupCode: true });
  });

  it('does not blame the set-up code for other refusals of Create account', async () => {
    vi.stubGlobal('fetch', answer(403, { message: NOT_THROUGH_THE_APP }));
    expect(await startSignUp('sam@builtiz.test')).toEqual({ kind: 'not_here' });
    vi.stubGlobal('fetch', answer(403, {}));
    expect(await startSignUp('sam@builtiz.test')).toEqual({ kind: 'refused' });
  });

  it('names its email, or says it no longer works, or that Builtiz did not answer', async () => {
    vi.stubGlobal('fetch', answer(200, { email: 'sam@builtiz.test' }));
    expect(await peekSignUp('t')).toEqual({ kind: 'ok', email: 'sam@builtiz.test' });
    vi.stubGlobal('fetch', answer(400, { code: 'link_dead' }));
    expect(await peekSignUp('t')).toEqual({ kind: 'dead' });
    vi.stubGlobal('fetch', answer(502, {}));
    expect(await peekSignUp('t')).toEqual({ kind: 'unreachable' });
  });

  it('tells each refusal of the password screen apart by its code', async () => {
    for (const [status, code, kind] of [
      [400, 'link_dead', 'dead'],
      [400, 'account_exists', 'taken'],
      [403, 'sign_ups_closed', 'closed'],
      [403, 'needs_setup_code', 'needs_code'],
      [400, 'VALIDATION_ERROR', 'refused'],
    ] as const) {
      vi.stubGlobal('fetch', answer(status, { code }));
      expect(await finishSignUp('t', 'a-password-1')).toEqual({ kind });
    }
    vi.stubGlobal('fetch', answer(200, { email: 'sam@builtiz.test' }));
    expect(await finishSignUp('t', 'a-password-1')).toEqual({ kind: 'ok' });
  });
});
