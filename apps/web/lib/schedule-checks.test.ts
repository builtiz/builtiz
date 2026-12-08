import { describe, expect, it } from 'vitest';
import { checkKey, leftOutSentence, placesToCheck, spendWords, usesWords } from './schedule-checks';

describe('the check before Schedule', () => {
  it('asks only about connected accounts on a network that counts, with the words each would post', () => {
    const chosen = [
      { id: 'x1', network: 'x' as const, state: 'connected' },
      { id: 'b1', network: 'bluesky' as const, state: 'connected' },
      { id: 'm1', network: 'mastodon' as const, state: 'needs_reconnecting' },
    ];
    expect(placesToCheck(chosen, ['x', 'mastodon'], (network) => `words for ${network}`)).toEqual([{ socialAccountId: 'x1', text: 'words for x' }]);
    expect(placesToCheck(chosen, [], () => '')).toEqual([]);
  });

  it('says why an account is left out, with the fix, and what a post uses of the allowance', () => {
    expect(leftOutSentence('x', { problem: 'allowance_used', until: null }, '@maya')).toBe('@maya used all its X posts with links for this month, so this will not post there. Remove the link, or schedule it for next month.');
    expect(leftOutSentence('x', { problem: 'daily_cap', until: '2026-11-27T00:00:00.000Z' }, '@maya')).toBe('@maya has no X posts left for that day, so this will not post there. Choose another day.');
    expect(usesWords('x', { kind: 'link_posts', used: 1, of: 25 })).toBe('This is post 1 of your 25 X posts with links this month.');
  });

  it("says when posts come back in the person's own time, since X counts days and months in UTC", () => {
    const when = { zone: 'America/Los_Angeles', now: Date.parse('2026-11-26T18:00:00Z') };
    // 4 PM in Los Angeles is midnight UTC: a 5 PM post counts with the next day.
    expect(leftOutSentence('x', { problem: 'daily_cap', until: '2026-11-27T00:00:00.000Z' }, '@maya', false, when)).toBe('@maya has no X posts left until today, 4:00 PM, so this will not post there. Choose a later time.');
    expect(leftOutSentence('x', { problem: 'allowance_used', until: '2026-12-01T00:00:00.000Z' }, '@maya', false, when)).toBe('@maya has no X posts with links left until Mon, Nov 30, 4:00 PM, so this will not post there. Remove the link, or choose a later time.');
    expect(leftOutSentence('x', { problem: 'daily_cap', until: '2026-11-27T00:00:00.000Z' }, '@maya', true, when)).toBe('@maya has no X posts left until today, 4:00 PM, so this did not post there. Schedule it for later.');
    // A new account's day is full at 10: said with its reason, so the person knows it grows.
    expect(leftOutSentence('x', { problem: 'daily_cap', until: '2026-11-27T00:00:00.000Z', firstWeekPerDay: 10 }, '@maya', false, when)).toBe('@maya has no X posts left until today, 4:00 PM, so this will not post there. In its first week on Builtiz, @maya posts at most 10 times a day on X. Choose a later time.');
    // With another network chosen, the fix for used-up posts with links is an X version without the link.
    expect(leftOutSentence('x', { problem: 'allowance_used', until: '2026-12-01T00:00:00.000Z' }, '@maya', false, when, true)).toBe('@maya has no X posts with links left until Mon, Nov 30, 4:00 PM, so this will not post there. Write an X version without the link, or choose a later time.');
    // A full day next week leaves the days before it free: no "until".
    expect(leftOutSentence('x', { problem: 'daily_cap', until: '2026-12-06T00:00:00.000Z' }, '@maya', false, when)).toBe('@maya has no X posts left for that day, so this will not post there. Choose another day.');
  });

  it('asks again when the day or time in the bar changes, and not for the same ask', () => {
    const places = [{ socialAccountId: 'x1', text: 'hi' }];
    const today = Date.parse('2026-11-26T09:00:00Z');
    const tomorrow = Date.parse('2026-11-27T09:00:00Z');
    expect(checkKey('d1', places, today)).toBe(checkKey('d1', places, today + 10_000));
    expect(checkKey('d1', places, today)).not.toBe(checkKey('d1', places, tomorrow));
    expect(checkKey('d1', [{ socialAccountId: 'x1', text: 'hi there' }], today)).not.toBe(checkKey('d1', places, today));
    expect(checkKey(null, places, today)).toBeNull();
    expect(checkKey('d1', [], today)).toBeNull();
  });
});

describe('the press keeps the check', () => {
  it('Schedule leaves out an account the check left out; Post now lets the API check now', async () => {
    const { keepCheckAnswers } = await import('./schedule-checks');
    const fresh = [{ id: 'maya' }, { id: 'sam' }];
    const shown = [{ id: 'maya', leftOut: '@maya has no Mastodon posts left for that day, so this will not post there. Choose another day.' }, { id: 'sam', leftOut: null }];
    const at = 1_800_000_000_000;
    expect(keepCheckAnswers(fresh, shown, at, at)).toEqual([{ id: 'maya', leftOut: shown[0]!.leftOut }, { id: 'sam' }]);
    expect(keepCheckAnswers(fresh, shown, 'now', at)).toEqual(fresh);
    // Answers about other words, or another minute (Add to this post at the waiting post's time): the API decides.
    expect(keepCheckAnswers(fresh, shown, at, null)).toEqual(fresh);
    expect(keepCheckAnswers(fresh, shown, at + 3_600_000, at)).toEqual(fresh);
  });
});

describe('the check before Schedule with a plan (billing on)', () => {
  it('says what a post spends: the allowance alone, or the plan\'s month beside it', () => {
    expect(spendWords('x', { uses: null, planUses: null })).toBeNull();
    expect(spendWords('x', { uses: { kind: 'link_posts', used: 3, of: 25 } })).toBe(usesWords('x', { kind: 'link_posts', used: 3, of: 25 }));
    expect(spendWords('x', { uses: { kind: 'link_posts', used: 3, of: 25 }, planUses: { used: 12, of: 150 } })).toBe('Post 12 of your 150 X posts this month, 3 of your 25 with links.');
    expect(spendWords('x', { uses: null, planUses: { used: 12, of: 150 } })).toBe('Post 12 of your 150 X posts this month.');
    expect(spendWords('bluesky', { uses: null, planUses: { used: 4, of: 15 } })).toBe('Post 4 of your 15 posts this month.');
  });

  it('says why a plan leaves an account out, and what to do', () => {
    expect(leftOutSentence('x', { problem: 'needs_plan', until: null }, '@maya')).toBe('X needs a plan, so this will not post there. Post it on your other networks.');
    expect(leftOutSentence('bluesky', { problem: 'plan_used', until: null }, '@maya')).toBe("Your plan's posts for this month are used, so this will not post on Bluesky. Schedule it for next month.");
    expect(leftOutSentence('x', { problem: 'plan_used', until: null }, '@maya')).toBe("Your plan's X posts for this month are used, so this will not post on X. Schedule it for next month.");
    // A month further than the next reset, or no zone: the month by name, in universal time, never "this month".
    expect(leftOutSentence('x', { problem: 'plan_used', until: '2027-03-01T00:00:00.000Z' }, '@maya')).toBe("Your plan's X posts for February (in universal time) are used, so this will not post on X. Schedule it for March or later.");
    expect(leftOutSentence('bluesky', { problem: 'plan_used', until: '2027-01-01T00:00:00.000Z' }, '@maya', false, { zone: 'America/Los_Angeles', now: Date.parse('2026-08-10T12:00:00Z') })).toBe("Your plan's posts for December (in universal time) are used, so this will not post on Bluesky. Schedule it for January or later.");
  });
});
