import type { Me } from '@builtiz/contracts';

/** Where the person writes to Builtiz. The notice is not shown there: they are already doing what it asks. */
const SUPPORT = '/settings/support';

/**
 * The notice while Builtiz's emails to the person's address do not arrive (`Me.emailRefused`), or null. The address
 * cannot be changed in the app, so it asks for one that works.
 */
export function emailRefusedNotice(me: Pick<Me, 'user' | 'emailRefused'> | null | undefined, path: string | null): { words: string; button: string; href: string } | null {
  if (!me?.emailRefused || path === SUPPORT) return null;
  return {
    words: `Emails from Builtiz to ${me.user.email} do not arrive. You would miss news of a failed post, or a link to reset your password. Write to us with an address that works.`,
    button: 'Write to us',
    href: SUPPORT,
  };
}
