import { describe, expect, it } from 'vitest';
import { NEVER_CONFIRMED, returnProblem } from './sign-in-words';

describe('a network sign-in refused because the email has an account already', () => {
  it('offers the password and "Forgot password?", for an owner who never chose the password a stranger set', () => {
    const words = returnProblem('account_not_linked', { mail: true });
    expect(words).toContain('Sign in with its password');
    expect(words).toContain('"Forgot password?"');
  });

  it('never sends a person to "Forgot password?" on a copy that sends no email, where it is not shown', () => {
    const words = returnProblem('account_not_linked', { mail: false });
    expect(words).toContain('Sign in with its password');
    expect(words).not.toContain('Forgot password');
  });
});

describe('a network that did not confirm the email', () => {
  it('says no account was made and sends the person to Create account with their email', () => {
    expect(returnProblem('network_email_unconfirmed')).toBe("That service didn't confirm your email, so no account was made. Create your account with your email instead.");
  });
});

describe('a password sign-in to an account never confirmed, on a copy not taking new accounts', () => {
  it('sends the person to "Forgot password?", which confirms the email, and never says a link was sent', () => {
    expect(NEVER_CONFIRMED).toContain('"Forgot password?"');
    expect(NEVER_CONFIRMED).not.toMatch(/we sent/i);
  });
});
