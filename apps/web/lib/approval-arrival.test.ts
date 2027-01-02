import { describe, expect, it } from 'vitest';
import { approvalArrival, approvalEditHref, approvalTarget } from './approval-arrival';
import { nextPlace } from './next-place';

const id = '01234567-89ab-4cde-8012-3456789abcde';
const arrival = (query: string, draftId = id) => approvalArrival(draftId, new URLSearchParams(query));

describe('editor opening from Approvals', () => {
  it('returns to the same approval and opens only the requested step', () => {
    const back = `/approvals#approval-${id}`;
    expect(arrival('from=approvals')).toEqual({ back, chooseAccounts: false });
    expect(arrival('from=approvals&step=accounts')).toEqual({ back, chooseAccounts: true });
  });
  it('never follows a query supplied destination or accepts an ambiguous step', () => {
    expect(arrival('from=https://example.test')).toBeNull();
    expect(arrival('from=approvals&step=accounts&step=other')).toBeNull();
    expect(arrival('from=approvals&step=https://example.test')).toBeNull();
    expect(arrival('from=approvals&from=approvals')).toBeNull();
    expect(arrival('from=approvals', '../../example.test')).toBeNull();
    expect(arrival('from=approvals&back=https://example.test')).toMatchObject({ back: `/approvals#approval-${id}` });
  });
});

it('round trips the action and the exact record without adding destinations', () => {
  for (const chooseAccounts of [true, false]) {
    const url = new URL(approvalEditHref(id, chooseAccounts), 'https://example.test');
    expect(url.pathname).toBe('/drafts/' + id);
    expect(approvalArrival(id, url.searchParams)).toEqual({ chooseAccounts, back: '/approvals#approval-' + id });
  }
});

it('keeps one specific review target across sign-in and existing editor returns', () => {
  const next = nextPlace('/approvals?draft=' + id);
  expect(approvalTarget(new URL(next, 'https://example.test'))).toBe('approval-' + id);
  expect(approvalTarget({ hash: '#approval-' + id, search: '' })).toBe('approval-' + id);
  for (const search of ['', '?draft=bad', '?draft=' + id + '&draft=' + id]) {
    expect(approvalTarget({ hash: '', search })).toBeNull();
  }
});
