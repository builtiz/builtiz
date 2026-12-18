import { describe, expect, it } from 'vitest';
import { checkKey, leftOutByPlan, leftOutSentence, placesToCheck, spendWords, usesWords } from './schedule-checks';

describe('the check before Schedule', () => {
  it('asks only about connected accounts on a network that counts, with the words and the images each would post', () => {
    const chosen = [
      { id: 'x1', network: 'x' as const, state: 'connected' },
      { id: 'b1', network: 'bluesky' as const, state: 'connected' },
      { id: 'm1', network: 'mastodon' as const, state: 'needs_reconnecting' },
    ];
    expect(placesToCheck(chosen, ['x', 'mastodon'], (network) => `words for ${network}`)).toEqual([{ socialAccountId: 'x1', text: 'words for x', imageCount: 0 }]);
    expect(placesToCheck(chosen, ['x'], () => 'a photo', () => 2)).toEqual([{ socialAccountId: 'x1', text: 'a photo', imageCount: 2 }]);
    // Another number of images asks again: it is part of what the answer is about.
    expect(checkKey('d', [{ socialAccountId: 'x1', text: 'a', imageCount: 1 }], 0)).not.toBe(checkKey('d', [{ socialAccountId: 'x1', text: 'a', imageCount: 0 }], 0));
    expect(placesToCheck(chosen, [], () => '')).toEqual([]);
  });

  it('says why an account is left out, with the fix, and what a post uses of the allowance', () => {
    // The plan's count (plans on): the plan's words, never the account's.
    expect([leftOutByPlan({ problem: 'allowance_used', until: null, planCount: true }), leftOutByPlan({ problem: 'allowance_used', until: null }), leftOutByPlan({ problem: 'plan_used', until: null }), leftOutByPlan({ problem: 'needs_plan', until: null }), leftOutByPlan({ problem: 'daily_cap', until: null }), leftOutByPlan(null)]).toEqual([true, false, true, true, false, false]);
    expect(leftOutSentence('x', { problem: 'allowance_used', until: null, planCount: true }, '@maya')).toBe("Your plan does not cover more X posts with links or images in this post's month, so this will not post on X. Remove the link, or choose a later time.");
    expect(leftOutSentence('x', { problem: 'allowance_used', until: '2026-12-01T00:00:00.000Z', planCount: true }, '@maya', false, { zone: 'America/Los_Angeles', now: Date.parse('2026-11-20T12:00:00.000Z') })).toBe('Your plan does not cover more X posts with links or images until Mon, Nov 30, 4:00 PM, so this will not post on X. Remove the link, or choose a later time.');
    expect(leftOutSentence('x', { problem: 'allowance_used', until: null }, '@maya')).toBe("@maya used all its X posts with links or images for this post's month, so this will not post there. Remove the link, or choose a later time.");
    expect(leftOutSentence('x', { problem: 'daily_cap', until: '2026-11-27T00:00:00.000Z' }, '@maya')).toBe('@maya has no X posts left for that day, so this will not post there. Choose another day.');
    // Counted for its images alone (X counts a post with images as one with a link): why, and posting without them.
    expect(leftOutSentence('x', { problem: 'allowance_used', until: null, images: 'alone' }, '@maya', false, undefined, true)).toBe("@maya used all its X posts with links or images for this post's month, so this will not post there. Post it on X without images, or choose a later time.");
    // A link and images: removing the link alone would not be enough, so both are named.
    expect(leftOutSentence('x', { problem: 'allowance_used', until: null, images: 'and_link' }, '@maya')).toBe("@maya used all its X posts with links or images for this post's month, so this will not post there. Remove the link and post it on X without images, or choose a later time.");
    expect(usesWords('x', { kind: 'link_posts', used: 4, of: 25, images: true })).toBe('This is post 4 of your 25 X posts with links or images.');
    expect(spendWords('x', { uses: { kind: 'link_posts', used: 4, of: 25, images: true }, planUses: { used: 12, of: 150 } })).toBe('Post 12 of your 150 X posts. This is post 4 of your 25 with links or images.');
    expect(usesWords('x', { kind: 'link_posts', used: 4, of: 25 })).toBe('This is post 4 of your 25 X posts with links or images.');
    expect(spendWords('x', { uses: { kind: 'link_posts', used: 25, of: 25 }, planUses: { used: 39, of: 150 } })).toBe('Post 39 of your 150 X posts. This is post 25 of your 25 with links or images.');
    // With the month's end and the zone: the person's own month, by its last moment.
    expect(usesWords('x', { kind: 'link_posts', used: 1, of: 25 }, '2026-12-14T17:30:00.000Z', { zone: 'America/Los_Angeles', now: Date.parse('2026-11-26T18:00:00Z') })).toBe('This is post 1 of your 25 X posts with links or images. The count starts again Mon, Dec 14, 9:30 AM.');
  });

  it('describes the Mastodon allowance as posts with links', () => {
    const uses = { kind: 'link_posts', used: 4, of: 25 } as const;
    expect.soft(leftOutSentence('mastodon', { problem: 'allowance_used', until: null }, '@maya')).toBe("@maya used all its Mastodon posts with links for this post's month, so this will not post there. Remove the link, or choose a later time.");
    expect.soft(usesWords('mastodon', uses)).toBe('This is post 4 of your 25 Mastodon posts with links.');
    expect.soft(spendWords('mastodon', { uses, planUses: { used: 12, of: 15 } })).toBe('Post 12 of your 15 posts. This is post 4 of your 25 with links.');
  });

  it("says when posts come back in the person's own time: X's day in UTC, the person's own month", () => {
    const when = { zone: 'America/Los_Angeles', now: Date.parse('2026-11-26T18:00:00Z') };
    // 4 PM in Los Angeles is midnight UTC: a 5 PM post counts with the next day.
    expect(leftOutSentence('x', { problem: 'daily_cap', until: '2026-11-27T00:00:00.000Z' }, '@maya', false, when)).toBe('@maya has no X posts left until today, 4:00 PM, so this will not post there. Choose a later time.');
    expect(leftOutSentence('x', { problem: 'allowance_used', until: '2026-12-01T00:00:00.000Z' }, '@maya', false, when)).toBe('@maya has no X posts with links or images left until Mon, Nov 30, 4:00 PM, so this will not post there. Remove the link, or choose a later time.');
    expect(leftOutSentence('x', { problem: 'daily_cap', until: '2026-11-27T00:00:00.000Z' }, '@maya', true, when)).toBe('@maya has no X posts left until today, 4:00 PM, so this did not post there. Schedule it for later.');
    // A new account's day is full at 10: said with its reason, so the person knows it grows.
    expect(leftOutSentence('x', { problem: 'daily_cap', until: '2026-11-27T00:00:00.000Z', firstWeekPerDay: 10 }, '@maya', false, when)).toBe('@maya has no X posts left until today, 4:00 PM, so this will not post there. In its first week on Builtiz, @maya posts at most 10 times a day on X. Choose a later time.');
    // With another network chosen, the fix for used-up posts with links or images is an X version without the link.
    expect(leftOutSentence('x', { problem: 'allowance_used', until: '2026-12-01T00:00:00.000Z' }, '@maya', false, when, true)).toBe('@maya has no X posts with links or images left until Mon, Nov 30, 4:00 PM, so this will not post there. Write an X version without the link, or choose a later time.');
    // A full day next week leaves the days before it free: no "until".
    expect(leftOutSentence('x', { problem: 'daily_cap', until: '2026-12-06T00:00:00.000Z' }, '@maya', false, when)).toBe('@maya has no X posts left for that day, so this will not post there. Choose another day.');
    // A month is the person's own, from the sign-up: its end is said however far ahead, and a month that starts
    // later than now is said with its start, so the days before it are plainly free.
    expect(leftOutSentence('x', { problem: 'allowance_used', from: '2027-02-14T17:30:00.000Z', until: '2027-03-14T16:30:00.000Z' }, '@maya', false, when)).toBe('@maya has no X posts with links or images left from Sun, Feb 14, 2027, 9:30 AM to Sun, Mar 14, 2027, 9:30 AM, so this will not post there. Remove the link, or choose an earlier or later time.');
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
    expect(spendWords('x', { uses: { kind: 'link_posts', used: 3, of: 25 }, planUses: { used: 12, of: 150 } })).toBe('Post 12 of your 150 X posts. This is post 3 of your 25 with links or images.');
    expect(spendWords('x', { uses: null, planUses: { used: 12, of: 150 } })).toBe('Post 12 of your 150 X posts.');
    expect(spendWords('bluesky', { uses: null, planUses: { used: 4, of: 15 } })).toBe('Post 4 of your 15 posts.');
    const when = { zone: 'America/Los_Angeles', now: Date.parse('2026-12-10T18:00:00Z') };
    expect(spendWords('x', { uses: { kind: 'link_posts', used: 3, of: 25 }, planUses: { used: 12, of: 150 }, monthUntil: '2026-12-14T17:30:00.000Z' }, when)).toBe('Post 12 of your 150 X posts. This is post 3 of your 25 with links or images. The count starts again Mon, Dec 14, 9:30 AM.');
    expect(spendWords('bluesky', { uses: null, planUses: { used: 4, of: 15 }, monthUntil: '2026-12-11T17:30:00.000Z' }, when)).toBe('Post 4 of your 15 posts. The count starts again tomorrow, 9:30 AM.');
  });

  it('says why a plan leaves an account out, and what to do', () => {
    expect(leftOutSentence('x', { problem: 'needs_plan', until: null }, '@maya')).toBe('X needs a plan, so this will not post there. Post it on your other networks.');
    // No zone: the month is not named in another zone's time.
    expect(leftOutSentence('bluesky', { problem: 'plan_used', until: null }, '@maya')).toBe("Your plan does not cover more posts in this post's month, so this will not post on Bluesky. Choose a later time.");
    expect(leftOutSentence('x', { problem: 'plan_used', until: '2027-03-01T00:00:00.000Z' }, '@maya')).toBe("Your plan does not cover more X posts in this post's month, so this will not post on X. Choose a later time.");
    // The month running now, from the sign-up on the 14th: said to its end in the person's zone, past 31 days too.
    const when = { zone: 'America/Los_Angeles', now: Date.parse('2026-12-10T18:00:00Z') };
    expect(leftOutSentence('x', { problem: 'plan_used', from: '2026-11-14T17:30:00.000Z', until: '2026-12-14T17:30:00.000Z' }, '@maya', false, when)).toBe("Your plan does not cover more X posts until Mon, Dec 14, 9:30 AM, so this will not post on X. Choose a later time.");
    // A month ahead: from its start to its end, never "universal time".
    expect(leftOutSentence('bluesky', { problem: 'plan_used', from: '2027-02-14T17:30:00.000Z', until: '2027-03-14T16:30:00.000Z' }, '@maya', false, when)).toBe("Your plan does not cover more posts from Sun, Feb 14, 2027, 9:30 AM to Sun, Mar 14, 2027, 9:30 AM, so this will not post on Bluesky. Choose an earlier or later time.");
  });

  it('names the account when another chosen account on the same network still posts', () => {
    const when = { zone: 'America/Los_Angeles', now: Date.parse('2026-12-10T18:00:00Z') };
    expect(leftOutSentence('bluesky', { problem: 'plan_used', until: '2026-12-14T17:30:00.000Z' }, '@work', false, when, false, true)).toBe('Your plan does not cover more posts until Mon, Dec 14, 9:30 AM, so @work will not post this on Bluesky. Choose a later time.');
    expect(leftOutSentence('bluesky', { problem: 'plan_used', from: '2027-02-14T17:30:00.000Z', until: '2027-03-14T16:30:00.000Z' }, '@work', false, when, false, true)).toBe('Your plan does not cover more posts from Sun, Feb 14, 2027, 9:30 AM to Sun, Mar 14, 2027, 9:30 AM, so @work will not post this on Bluesky. Choose an earlier or later time.');
    expect(leftOutSentence('bluesky', { problem: 'plan_used', until: null }, '@work', false, undefined, false, true)).toBe("Your plan does not cover more posts in this post's month, so @work will not post this on Bluesky. Choose a later time.");
  });
});
