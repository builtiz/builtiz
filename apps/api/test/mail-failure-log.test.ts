import { describe, expect, it, vi } from 'vitest';
import { mailFailureLine, privateMailResult } from '../src/sign-in/mailer.js';

describe('mail failure logs', () => {
  it('names only the failed safe step', () => {
    expect(mailFailureLine('heldNetwork')).toBe(
      '[networks] the email about a held network was not sent; private details omitted',
    );
    expect(mailFailureLine('reconnect')).toBe(
      '[social-accounts] the email about a reconnect was not sent; private details omitted',
    );
    expect(mailFailureLine('latePosts')).toBe(
      '[late-posts] the email about posts that were not posted was not sent; private details omitted',
    );
    expect(mailFailureLine('signInReminder')).toBe(
      '[social-accounts] a reminder before a sign-in ends was not sent; private details omitted',
    );
  });
  it("drops a rejected transport error before logging and returns the caller's fallback", async () => {
    const marker = 'smtp://owner:private-password@mail.example recipient@example.test';
    const error = new Error(marker);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(privateMailResult('reconnect', () => 0, async () => { throw error; })).resolves.toBe(0);

    expect(logged).toHaveBeenCalledWith(
      '[social-accounts] the email about a reconnect was not sent; private details omitted',
    );
    expect(JSON.stringify(logged.mock.calls)).not.toContain(marker);
    vi.restoreAllMocks();
  });
});
