import { isMe } from '@builtiz/contracts';
import { expect, it } from 'vitest';
import { emailRefusedNotice, refusedReplyWords } from './email-refused';

const me = { user: { id: 'u', email: 'ada@builtiz.test', name: 'Ada' }, accountId: 'a', timeZone: null };

it('says which address does not get emails, on every screen but the one it leads to', () => {
  const notice = emailRefusedNotice({ ...me, emailRefused: true }, '/');
  expect(notice?.words).toContain('ada@builtiz.test');
  expect(notice?.href).toBe('/settings/support');
  expect(emailRefusedNotice({ ...me, emailRefused: true }, '/settings/support')).toBeNull();
});

it('keeps to a banner\'s two sentences, and says posts are not affected', () => {
  const words = emailRefusedNotice({ ...me, emailRefused: true }, '/')?.words ?? '';
  expect(words.match(/\.(\s|$)/g)).toHaveLength(2);
  expect(words).toContain('Your posts are not affected');
});

it('does not promise that posting is unaffected while deletion is pending', () => {
  const notice = emailRefusedNotice({ ...me, deletionPending: true, emailRefused: true }, '/');
  expect(notice?.words).not.toContain('Your posts are not affected');
  expect(notice?.words).toContain('address that works');
  expect(notice?.href).toBe('/settings/support');
});

it('asks for an address that works on the form that writes to Builtiz, only while emails do not arrive', () => {
  expect(refusedReplyWords({ ...me, emailRefused: true })).toBe('Emails from Builtiz to ada@builtiz.test do not arrive. Put an address that works in your message, so we can reply.');
  for (const one of [{ ...me, emailRefused: false }, me, null, undefined]) expect(refusedReplyWords(one)).toBeNull();
});

it('says nothing while emails arrive, while it is not known, or before the person is known', () => {
  for (const one of [{ ...me, emailRefused: false }, me, null, undefined]) expect(emailRefusedNotice(one, '/')).toBeNull();
});

it('reads the answer of an API older than the notice, and refuses one in another shape', () => {
  expect(isMe(me)).toBe(true);
  expect(isMe({ ...me, emailRefused: true })).toBe(true);
  expect(isMe({ ...me, emailRefused: 'yes' })).toBe(false);
});
