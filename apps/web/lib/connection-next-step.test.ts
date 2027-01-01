import { expect, it } from 'vitest';
import { connectionNextStep } from './connection-next-step';

const empty = { stale: false, status: 'ready' as const, drafts: [], total: 0, approvals: 0 };
const counts = { scheduled: 0, posted: 0, failed: 0 };
const draft = { id: 'mine', title: '', excerpt: '', updatedAt: '' };

it('offers a first post or resumes the only draft without selecting any destination', () => {
  expect(connectionNextStep(empty, counts)?.href).toBe('/drafts/new');
  expect(connectionNextStep({ ...empty, total: 1, drafts: [draft] }, counts)?.href).toBe('/drafts/mine');
  expect(connectionNextStep({ ...empty, total: 2, drafts: [draft] }, counts)).toBeNull();
});

it('does not start a first post when history is unknown, a review is pending or posts exist', () => {
  expect(connectionNextStep({ ...empty, stale: true }, counts)).toBeNull();
  expect(connectionNextStep(empty, null)).toBeNull();
  for (const status of ['loading', 'failed', 'turned_off'] as const) expect(connectionNextStep({ ...empty, status }, counts)).toBeNull();
  for (const approvals of [null, 1]) expect(connectionNextStep({ ...empty, approvals }, counts)).toBeNull();
  for (const state of Object.keys(counts)) expect(connectionNextStep(empty, { ...counts, [state]: 1 })).toBeNull();
});
