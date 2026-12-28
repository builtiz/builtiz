import { isMe } from '@builtiz/contracts';
import { expect, it } from 'vitest';
import { emailRefusedNotice } from './email-refused';

const me = { user: { id: 'u', email: 'ada@builtiz.test', name: 'Ada' }, accountId: 'a', timeZone: null };

it('says which address does not get emails, on every screen but the one it leads to', () => {
  const notice = emailRefusedNotice({ ...me, emailRefused: true }, '/');
  expect(notice?.words).toContain('ada@builtiz.test');
  expect(notice?.href).toBe('/settings/support');
  expect(emailRefusedNotice({ ...me, emailRefused: true }, '/settings/support')).toBeNull();
});

it('says nothing while emails arrive, while it is not known, or before the person is known', () => {
  for (const one of [{ ...me, emailRefused: false }, me, null, undefined]) expect(emailRefusedNotice(one, '/')).toBeNull();
});

it('reads the answer of an API older than the notice, and refuses one in another shape', () => {
  expect(isMe(me)).toBe(true);
  expect(isMe({ ...me, emailRefused: true })).toBe(true);
  expect(isMe({ ...me, emailRefused: 'yes' })).toBe(false);
});
