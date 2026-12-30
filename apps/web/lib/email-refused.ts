import type { Me } from '@builtiz/contracts';

/** Where the person writes to Builtiz. The notice is not shown there: the form has its own words (`refusedReplyWords`). */
const SUPPORT = '/settings/support';

/**
 * The notice while Builtiz's emails to the person's address do not arrive (`Me.emailRefused`), or null. The address may
 * be broken, or fine and marked one email as spam: either way only Builtiz can put it right, so it asks them to write.
 */
export function emailRefusedNotice(me: Pick<Me, 'user' | 'emailRefused' | 'deletionPending'> | null | undefined, path: string | null): { words: string; button: string; href: string } | null {
  if (!me?.emailRefused || path === SUPPORT) return null;
  return {
    words: me.deletionPending
      ? `Emails from Builtiz to ${me.user.email} do not arrive. Write to us with an address that works so we can reply.`
      : `Emails from Builtiz to ${me.user.email} do not arrive, so you would miss news of a failed post or a link to reset your password. Your posts are not affected, and we can fix this if you write to us.`,
    button: 'Write to us',
    href: SUPPORT,
  };
}

/** On the form that writes to Builtiz, in place of "We include your account email so we can reply.": that reply would not arrive. */
export function refusedReplyWords(me: Pick<Me, 'user' | 'emailRefused'> | null | undefined): string | null {
  if (!me?.emailRefused) return null;
  return `Emails from Builtiz to ${me.user.email} do not arrive. Put an address that works in your message, so we can reply.`;
}
