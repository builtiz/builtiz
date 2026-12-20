import { describe, expect, test } from 'vitest';
import { accountMayPost, assistantAccountTarget, changeAccountPosting } from './assistant-account-access';

describe('assistant account permission links', () => {
  const assistant = 'ddbec102-7dac-44de-9ef5-9941c7fe2dc4';
  const account = 'a04b7f02-6741-4f02-b612-264e6b319093';

  test('requires a single assistant and a single account', () => {
    expect(assistantAccountTarget(undefined, undefined)).toBeUndefined();
    expect(assistantAccountTarget(assistant, undefined)).toBeNull();
    expect(assistantAccountTarget([assistant, assistant], account)).toBeNull();
    expect(assistantAccountTarget(assistant, '/settings')).toBeNull();
    expect(assistantAccountTarget(assistant.toUpperCase(), account)).toEqual({ assistantId: assistant, accountId: account });
  });

  test('changes one active posting grant without disturbing another', () => {
    const active = { canPost: true, socialAccountIds: ['other'] };
    const added = changeAccountPosting(active, account, true);
    expect(added).toEqual({ canPost: true, socialAccountIds: ['other', account] });
    expect(changeAccountPosting(added, account, false)).toEqual(active);
    expect(accountMayPost(added, account)).toBe(true);
  });

  test('a drafts-only assistant gains access to only the requested account', () => {
    const drafts = { canPost: false, socialAccountIds: ['old'] };
    expect(accountMayPost(drafts, 'old')).toBe(false);
    expect(changeAccountPosting(drafts, account, true)).toEqual({ canPost: true, socialAccountIds: [account] });
  });
});
