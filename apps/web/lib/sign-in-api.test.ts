import { NOT_THROUGH_THE_APP } from '@builtiz/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setFirstPassword, signIn } from './sign-in-api';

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
