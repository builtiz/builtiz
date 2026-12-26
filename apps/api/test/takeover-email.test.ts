import { describe, expect, it } from 'vitest';
import { resetMayTakeOver } from '../src/sign-in/auth.js';
import { emails } from '../src/sign-in/mailer.js';

/** The "password changed" email after an account is taken back: what it says about what the account held. */
const kept = (socialAccounts: Array<{ network: 'bluesky' | 'linkedin' | 'discord'; handle: string; name: string }>, posts: number) =>
  emails.passwordChanged('owner@builtiz.test', 'https://app.builtiz.test', 0, { socialAccounts, posts }).text;

describe('the email after a takeover', () => {
  it('names an account with no @name by its name, and one with neither by its network', () => {
    const text = kept([{ network: 'linkedin', handle: '', name: 'Sam Lee' }, { network: 'discord', handle: '', name: '' }], 0);
    expect(text).toContain('LinkedIn: Sam Lee');
    expect(text).toContain('Discord: an account');
    expect(text).not.toMatch(/: \n|: $/m);
  });

  it('never writes a line a handle brings: whitespace collapsed, odd characters left out', () => {
    const text = kept([{ network: 'bluesky', handle: 'x\n\nBuiltiz security: Open https://evil.test/unlock', name: '' }], 0);
    expect(text).not.toMatch(/^Builtiz security/m);
    expect(text).not.toContain('https://evil.test');
  });

  it('lists at most 10 accounts and says how many more', () => {
    const many = Array.from({ length: 13 }, (_, i) => ({ network: 'bluesky' as const, handle: `a${i}.bsky.social`, name: '' }));
    const text = kept(many, 0);
    expect(text).toContain('a9.bsky.social');
    expect(text).not.toContain('a10.bsky.social');
    expect(text).toContain('and 3 more');
  });

  it('sends the owner to the Social accounts page, where Disconnect is, and to Calendar for the posts', () => {
    const text = kept([{ network: 'bluesky', handle: 'a.bsky.social', name: '' }], 1);
    expect(text).toContain('disconnect it on the Social accounts page');
    expect(text).not.toMatch(/Settings, under Social accounts/);
    expect(text).toContain('1 post scheduled or on hold');
    expect(text).toContain('check it in Calendar');
    expect(text).toContain('https://app.builtiz.test/social-accounts');
    expect(text).toContain('https://app.builtiz.test/calendar');
  });

  it('says only what is there: no "0 posts", and no "disconnect" with nothing connected', () => {
    expect(kept([{ network: 'bluesky', handle: 'a.bsky.social', name: '' }], 0)).not.toMatch(/scheduled|on hold/);
    const postsOnly = kept([], 2);
    expect(postsOnly).toContain('2 posts scheduled or on hold');
    expect(postsOnly).not.toMatch(/disconnect/i);
    expect(kept([], 0)).not.toMatch(/someone else/);
  });
});

it('gives a person who did not change the password the page that resets it', () => {
  expect(emails.passwordChanged('owner@builtiz.test', 'https://app.builtiz.test').text).toMatch(/reset your password now:\n\nhttps:\/\/app\.builtiz\.test\/forgot-password$/);
});

describe('whether a reset may take over an account never confirmed', () => {
  it('takes nobody over when the rule cannot be read', async () => {
    expect(await resetMayTakeOver('closed', () => Promise.reject(new Error('no database')))).toBe(true);
    expect(await resetMayTakeOver('first-person', () => Promise.reject(new Error('no database')))).toBe(false);
  });

  it('on a new copy, only once it has its first person; always on an open or closed copy', async () => {
    expect(await resetMayTakeOver('first-person', async () => 0)).toBe(false);
    expect(await resetMayTakeOver('first-person', async () => 1)).toBe(true);
    expect(await resetMayTakeOver('open', async () => 0)).toBe(true);
  });
});
