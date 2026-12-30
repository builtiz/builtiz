import { isMe, type Me } from '@builtiz/contracts';
import { expect, it } from 'vitest';
import { deletionPendingNotice } from './deletion-pending';

const me: Me = { user: { id: 'u', email: 'ada@builtiz.test', name: 'Ada' }, accountId: 'a', timeZone: null };

it('explains what the confirmed deletion does to all future posts and where to get help', () => {
  const shown = deletionPendingNotice({ ...me, deletionPending: true }, '/calendar');
  expect(shown?.words).toContain('Scheduled posts will stay paused');
  expect(shown?.words).toContain('already being sent may still appear');
  expect(shown?.href).toBe('/settings/support');
  expect(deletionPendingNotice({ ...me, deletionPending: true }, '/settings/support')?.href).toBeNull();
});

it('keeps the usual app unchanged until a deletion request is confirmed', () => {
  for (const value of [me, { ...me, deletionPending: false }, null, undefined]) expect(deletionPendingNotice(value, '/calendar')).toBeNull();
});

it('accepts current and older API replies and refuses an invalid deletion flag', () => {
  expect(isMe(me)).toBe(true);
  expect(isMe({ ...me, deletionPending: true })).toBe(true);
  expect(isMe({ ...me, deletionPending: false })).toBe(true);
  expect(isMe({ ...me, deletionPending: 'yes' })).toBe(false);
});
