import { describe, expect, it } from 'vitest';
import { FIRST_POST_GOALS, firstPostHelpAvailable } from './first-post-help';

const noDrafts = { stale: false, status: 'ready', total: 0 } as const;
const noPosts = { scheduled: 0, posted: 0, failed: 0 };

describe('first post guidance', () => {
  it('waits for a confirmed empty workspace', () => {
    expect(firstPostHelpAvailable(noDrafts, noPosts)).toBe(true);
    expect(firstPostHelpAvailable({ stale: false, status: 'loading', total: 0 }, noPosts)).toBe(false);
    expect(firstPostHelpAvailable({ stale: false, status: 'failed', total: null }, noPosts)).toBe(false);
    expect(firstPostHelpAvailable({ stale: false, status: 'turned_off', total: null }, noPosts)).toBe(false);
    expect(firstPostHelpAvailable({ stale: false, status: 'ready', total: null }, noPosts)).toBe(false);
    expect(firstPostHelpAvailable({ ...noDrafts, stale: true }, noPosts)).toBe(false);
    expect(firstPostHelpAvailable(noDrafts, null)).toBe(false);
  });

  it('does not interrupt someone who already has a draft or a post in any state', () => {
    expect(firstPostHelpAvailable({ ...noDrafts, total: 1 }, noPosts)).toBe(false);
    for (const state of ['scheduled', 'posted', 'failed']) {
      expect(firstPostHelpAvailable(noDrafts, { ...noPosts, [state]: 1 })).toBe(false);
    }
  });

  it('provides a distinct editable starter and first action for every goal', () => {
    expect(FIRST_POST_GOALS).toHaveLength(3);
    expect(new Set(FIRST_POST_GOALS.map((goal) => goal.starter)).size).toBe(3);
    for (const goal of FIRST_POST_GOALS) {
      expect(goal.starter).not.toMatch(/\[[^\]]+\]/);
      expect(goal.bluesky.length).toBeLessThanOrEqual(300);
      expect(goal.bluesky).not.toBe(goal.linkedin);
      expect(goal.linkedin).not.toBe(goal.starter);
      expect(goal.next).toContain('account');
    }
  });
});
