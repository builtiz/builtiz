import { describe, expect, it } from 'vitest';
import { mailFailureLine } from '../src/sign-in/mailer.js';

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
});
