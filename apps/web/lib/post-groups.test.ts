import type { PostSummary } from '@builtiz/contracts';
import { describe, expect, it } from 'vitest';
import { familyOf, groupMove, groupRows } from './post-groups';

const AT = '2026-11-22T17:00:00.000Z';
const row = (id: string, draftId: string, more: Partial<PostSummary> = {}): PostSummary => ({
  id,
  draftId,
  title: '',
  excerpt: 'Hello',
  state: 'scheduled',
  publishAt: AT,
  postedAt: null,
  network: 'bluesky',
  socialAccount: null,
  url: null,
  problem: null,
  changed: false,
  ...more,
});

const shape = (groups: ReturnType<typeof groupRows<PostSummary>>) => groups.map((group) => [group.draftId, group.rows.map((r) => r.id), group.networks]);

describe('rows grouped into posts as people see them', () => {
  it('one group per draft, time (to the minute) and state family, with a network mark per account', () => {
    const groups = groupRows([row('a1', 'A'), row('a2', 'A', { network: 'linkedin', publishAt: '2026-11-22T17:00:40.000Z' }), row('b1', 'B')]);
    expect(shape(groups)).toEqual([
      ['A', ['a1', 'a2'], ['bluesky', 'linkedin']],
      ['B', ['b1'], ['bluesky']],
    ]);
  });

  it('splits into one item per account when the times or the states differ', () => {
    const groups = groupRows([row('a1', 'A'), row('a2', 'A', { network: 'linkedin', publishAt: '2026-11-22T18:00:00.000Z' }), row('a3', 'A', { network: 'linkedin', state: 'failed' })]);
    expect(shape(groups)).toEqual([
      ['A', ['a1'], ['bluesky']],
      ['A', ['a2'], ['linkedin']],
      ['A', ['a3'], ['linkedin']],
    ]);
  });

  it('keeps posting and checking together, and failed with on hold, but never waiting with failed', () => {
    expect(familyOf('posting')).toBe(familyOf('checking'));
    expect(familyOf('failed')).toBe(familyOf('on_hold'));
    expect(familyOf('scheduled')).not.toBe(familyOf('failed'));
    expect(familyOf('posted')).not.toBe(familyOf('posting'));
  });

  it('a group cut across two pages joins up when the next page arrives, also with another post between its rows', () => {
    const first = [row('a1', 'A'), row('b1', 'B')];
    const second = [row('a2', 'A', { network: 'linkedin' }), row('c1', 'C')];
    expect(shape(groupRows(first))).toEqual([
      ['A', ['a1'], ['bluesky']],
      ['B', ['b1'], ['bluesky']],
    ]);
    expect(shape(groupRows([...first, ...second]))).toEqual([
      ['A', ['a1', 'a2'], ['bluesky', 'linkedin']],
      ['B', ['b1'], ['bluesky']],
      ['C', ['c1'], ['bluesky']],
    ]);
  });

  it('each group has a key of its own that stays the same as rows join it', () => {
    const before = groupRows([row('a1', 'A')])[0]!.key;
    expect(groupRows([row('a1', 'A'), row('a2', 'A', { network: 'linkedin' })])[0]!.key).toBe(before);
  });
});

describe('dragging a Calendar block', () => {
  it('moves every account still waiting in it, and names any that stayed', () => {
    const group = groupRows([row('a1', 'A'), row('a2', 'A', { network: 'linkedin' })])[0]!;
    expect(groupMove(group)).toEqual({ move: group.rows, stay: [] });
    const posting = groupRows([row('p1', 'P', { state: 'posting' })])[0]!;
    expect(groupMove(posting)).toEqual({ move: [], stay: posting.rows });
  });
});
