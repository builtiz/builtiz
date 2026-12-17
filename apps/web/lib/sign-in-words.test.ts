import { describe, expect, it } from 'vitest';
import { afterAccountMade, EMAIL_LETTERS, emailRefused, NEVER_CONFIRMED, neverConfirmed, returnProblem, SETUP_CODE_GONE } from './sign-in-words';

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

describe('a password sign-in to an account whose email was never confirmed', () => {
  it('asks an open copy for a new Create account link (no words), and points a closed one to the reset', () => {
    expect(neverConfirmed('open')).toBeNull();
    expect(neverConfirmed('closed')).toBe(NEVER_CONFIRMED);
    expect(neverConfirmed(undefined)).toBe(NEVER_CONFIRMED);
  });

  it('sends a new copy to its set-up code, never to "Forgot password?", which confirms nobody there without it', () => {
    const words = neverConfirmed('set_up');
    expect(words).toContain('set-up code');
    expect(words).not.toContain('Forgot password');
    expect(words).not.toMatch(/we sent/i);
  });
});

describe('an email Create account refused', () => {
  it('says which characters it takes when the address has one it does not', () => {
    for (const email of ["o'brien@company.com", 'tom&jerry@company.com', 'Jörg@company.com', 'a@müller.de']) expect(emailRefused(email)).toBe(EMAIL_LETTERS);
    expect(EMAIL_LETTERS).toContain('a to z');
  });

  it('asks for an address otherwise', () => {
    for (const email of ['name@company.com', 'Name.Last+x@company.co.uk', 'a@b', 'name@my_company.com', 'a@-b.com', 'a@b.com.', '<a@b.com>']) expect(emailRefused(email)).toBe('Enter an email address, like name@company.com.');
  });
});

describe('the sign-in right after Create account, on a copy without email', () => {
  it('blames the set-up code only when the account was not made (the sign-in is refused), on a new copy', () => {
    expect(afterAccountMade({ kind: 'wrong' }, 'set_up')).toBe(SETUP_CODE_GONE);
    expect(afterAccountMade({ kind: 'refused' }, 'set_up')).toBe(SETUP_CODE_GONE);
  });

  it('says a wait or an outage as it is, never as a used set-up code', () => {
    expect(afterAccountMade({ kind: 'too_many', seconds: 30 }, 'set_up')).not.toBe(SETUP_CODE_GONE);
    expect(afterAccountMade({ kind: 'too_many', seconds: 30 }, 'set_up')).toMatch(/^Too many tries/);
    expect(afterAccountMade({ kind: 'unreachable' }, 'set_up')).toMatch(/^Builtiz did not answer/);
  });

  it('on an open copy, says what the sign-in said', () => {
    expect(afterAccountMade({ kind: 'wrong' }, 'open')).toBe("That email and password don't match.");
  });
});
