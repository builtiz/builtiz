import { describe, expect, it } from 'vitest';
import { returnProblem } from './sign-in-words';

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
