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
  scheduledBy: null,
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

  it('joins only rows a block can speak for with one state: its dot, word, note colour and "…" menu come from its first row', () => {
    // On hold offers no "Schedule again" and failed does; posting is blue and checking grey: each its own block.
    expect(familyOf(row('f', 'A', { state: 'failed' }))).not.toBe(familyOf(row('h', 'A', { state: 'on_hold' })));
    expect(familyOf(row('p', 'A', { state: 'posting' }))).not.toBe(familyOf(row('c', 'A', { state: 'checking' })));
    // A post only the person can settle ("Needs you") is not joined with one Builtiz is still checking.
    expect(familyOf(row('c', 'A', { state: 'checking', problem: 'unclear' }))).not.toBe(familyOf(row('c2', 'A', { state: 'checking' })));
    expect(familyOf(row('s', 'A'))).not.toBe(familyOf(row('f', 'A', { state: 'failed' })));
    const groups = groupRows([row('a1', 'A', { state: 'on_hold' }), row('a2', 'A', { network: 'linkedin', state: 'failed' })]);
    expect(shape(groups)).toEqual([
      ['A', ['a1'], ['bluesky']],
      ['A', ['a2'], ['linkedin']],
    ]);
  });

  it('separates uncertain failed deliveries from confirmed failures and never calls an uncertain account not posted', () => {
    const groups = groupRows([
      row('ok', 'A', { network: 'discord', state: 'posted' }),
      row('refusal', 'A', { network: 'linkedin', state: 'failed', problem: 'refused' }),
      row('missing', 'A', { network: 'bluesky', state: 'failed', problem: 'not_found_after_check' }),
      row('person', 'A', { network: 'mastodon', state: 'failed', problem: 'not_on_network' }),
    ]);
    expect(groups.map((group) => group.family)).toEqual(['posted', 'failed', 'failed:uncertain']);
    expect(groups[1]!.partly).toContain('Not posted on LinkedIn.');
    expect(groups[2]!.partly).toContain('Delivery is uncertain on Bluesky and Mastodon.');
    expect(groups[2]!.partly).not.toMatch(/Not posted on Bluesky|Not posted on Mastodon/);
  });

  it('says a draft split into its own items: each item of it knows, so its menu can name its accounts', () => {
    const groups = groupRows([row('a1', 'A'), row('a2', 'A', { network: 'linkedin', state: 'failed' }), row('b1', 'B')]);
    expect(groups.map((group) => group.split)).toEqual([true, true, false]);
  });

  it('a block of the part that did not post says where the post did go, with the words of the post pane', () => {
    const groups = groupRows([row('a1', 'A', { state: 'posted' }), row('a2', 'A', { network: 'linkedin', state: 'failed' }), row('b1', 'B', { state: 'failed' })]);
    expect(groups.map((group) => group.partly)).toEqual([null, 'Posted on Bluesky. Not posted on LinkedIn.', null]);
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
    // Waiting for the plan ahead of its time moves too; any other hold stays.
    const ahead = new Date(Date.now() + 3_600_000).toISOString();
    const held = groupRows([row('h1', 'H', { state: 'on_hold', problem: 'needs_plan', publishAt: ahead, planUntil: '2027-01-14T17:30:00.000Z' }), row('h2', 'H', { network: 'linkedin', state: 'on_hold', problem: 'needs_plan', publishAt: ahead, planUntil: '2027-01-14T17:30:00.000Z' })])[0]!;
    expect(groupMove(held)).toEqual({ move: held.rows, stay: [] });
    const paused = groupRows([row('q1', 'Q', { state: 'on_hold', problem: 'posting_paused', publishAt: ahead })])[0]!;
    expect(groupMove(paused)).toEqual({ move: [], stay: paused.rows });
  });
});
