import { button, link, say, writeEmail } from './email-template.js';
import { SITE } from './hosted.js';
import { privateMailResult, type Email, type Mailer } from './sign-in/mailer.js';

export interface AccountDeleted {
  to: string;
  /** The copy Builtiz runs (`isHosted`). Its public page says what stays; another copy's operator keeps their own backups. */
  hosted: boolean;
  /** The account had social accounts connected. */
  networks: boolean;
}

/**
 * The email the public pages promise when a deletion is done. It says what stays, since the person can no longer open
 * Builtiz to find out. On another copy it has no button: the account is gone, and nothing there is about it.
 */
export function accountDeletedEmail({ to, hosted, networks }: AccountDeleted): Email {
  const stays = `${SITE}/data-deletion#stays`;
  return writeEmail({
    to,
    subject: 'Your Builtiz account was deleted',
    preview: 'Posts already on your networks stay there.',
    blocks: [
      say('Builtiz deleted your account and everything in it.'),
      say('Posts already on your networks stay there. To remove one, delete it on that network.'),
      ...(!hosted
        ? networks
          ? [say("If you allowed Builtiz on a network, you can remove it in that network's settings.")]
          : []
        : networks
          ? [
              say('To remove Builtiz from a network too, follow the steps for it:'),
              button('Open the steps', `${SITE}/data-deletion#networks`),
              say('Builtiz\'s own backups of your data are gone within 7 days. This page lists everything that stays:'),
              link('See what stays', stays),
            ]
          : [say('Builtiz\'s own backups of your data are gone within 7 days. This page lists everything that stays:'), button('See what stays', stays)]),
    ],
  });
}

/** Sends it. Answers false when it did not go, never throwing: the account is already gone, so the person is told by hand. */
export async function emailAccountDeleted(mailer: Mailer, deleted: AccountDeleted): Promise<boolean> {
  return privateMailResult('accountDeleted', () => false, async () => {
    await mailer.send(accountDeletedEmail(deleted));
    return true;
  });
}
