import type { PostSummary } from '@builtiz/contracts';
import { describe, expect, it } from 'vitest';
import { ALL_DESTINATIONS, calendarDestinations, visibleCalendarGroups } from './calendar-filters';
import { groupRows } from './post-groups';

const post = (id: string, draftId: string, more: Partial<PostSummary> = {}): PostSummary => ({
  id, draftId,
  title: 'An update',
  excerpt: 'Hello',
  state: 'scheduled',
  publishAt: '2026-11-22T17:00:00.000Z',
  postedAt: null,
  network: 'bluesky',
  socialAccount: { id: 'creator', network: 'bluesky', handle: 'creator.bsky.social', name: '', state: 'connected' },
  url: null,
  problem: null,
  changed: false,
  scheduledBy: null,
  ...more,
});

const crew: PostSummary['socialAccount'] = { id: 'crew', network: 'discord', handle: '', name: 'Crew', state: 'connected' };
const team: PostSummary['socialAccount'] = { id: 'team', network: 'bluesky', handle: 'team.bsky.social', name: '', state: 'disconnected' };

describe('calendar filters', () => {
  it('retains matched multi-network groups, including the recipients used for move and cancel', () => {
    const groups = groupRows([
      post('a1', 'A'), post('a2', 'A', { network: 'discord', socialAccount: crew }),
      post('b', 'B', { socialAccount: team }),
    ]);
    expect(visibleCalendarGroups(groups, { network: 'discord', account: '' })).toEqual([groups[0]]);
    expect(visibleCalendarGroups(groups, { network: 'bluesky', account: 'creator' })[0]?.rows.map(row => row.id)).toEqual(['a1', 'a2']);
    expect(visibleCalendarGroups(groups, { network: 'bluesky', account: 'team' })).toEqual([groups[1]]);
    expect(visibleCalendarGroups(groups, ALL_DESTINATIONS)).toBe(groups);
  });

  it('retains urgent groups and split delivery details under unrelated filters', () => {
    const groups = groupRows([
      post('a1', 'A', { state: 'posted' }),
      post('a2', 'A', { network: 'discord', socialAccount: crew, state: 'failed', problem: 'refused' }),
      post('hold', 'H', { state: 'on_hold', problem: 'disconnected' }),
      post('check', 'C', { state: 'checking' }),
      post('regular', 'R'),
    ]);
    const visible = visibleCalendarGroups(groups, { network: 'linkedin', account: '' });
    expect(visible.map(group => group.rows[0]?.state)).toEqual(['failed', 'on_hold', 'checking']);
    expect(visible[0]?.partly).toContain('Posted on Bluesky.');
    expect(visible[0]?.split).toBe(true);
  });

  it('offers historical account destinations and the test network without guessing a name', () => {
    const choices = calendarDestinations([], [
      post('old', 'A', { socialAccount: team }),
      post('other', 'B', { network: 'discord', socialAccount: crew }),
      post('test', 'C', { network: 'test', socialAccount: null }),
    ]);
    expect(choices.networks).toEqual(['bluesky', 'discord', 'test']);
    expect(choices.accounts).toEqual([
      { id: 'team', network: 'bluesky', name: '@team.bsky.social' },
      { id: 'crew', network: 'discord', name: 'Crew' },
    ]);
  });

  it('returns no matches when no group matches the selection', () => {
    expect(visibleCalendarGroups(groupRows([post('a', 'A')]), { network: 'linkedin', account: '' })).toEqual([]);
  });
});
