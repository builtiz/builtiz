import { button, say, writeEmail } from './email-template.js';
import { SITE } from './hosted.js';
import type { Email } from './sign-in/mailer.js';

/** A change to a public promise that everyone with an account hears about at least 30 days before it starts. */
export interface TermsChange {
  document: 'terms' | 'privacy';
  /** The day it starts, `YYYY-MM-DD`, counted from its first minute in universal time. */
  startsOn: string;
  /** What changes, one whole sentence each, of at most 25 words. */
  changes: string[];
}

const DOCUMENTS = {
  terms: { name: 'terms', label: 'Read the terms', path: '/terms' },
  privacy: { name: 'privacy policy', label: 'Read the privacy policy', path: '/privacy' },
} as const;

export function termsChangeEmail({ to, document, startsOn, changes }: TermsChange & { to: string; now?: Date }): Email {
  const { name, label, path } = DOCUMENTS[document];
  // Always with the year: the email may be read long after, as the record of what was promised.
  const day = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${startsOn}T00:00:00Z`));
  return writeEmail({
    to,
    toMany: 'terms-change',
    subject: `Builtiz is changing its ${name}`,
    preview: `The change starts on ${day}.`,
    blocks: [
      say(`Builtiz is changing its ${name} on ${day}. If you agree, there is nothing to do.`),
      say('What changes:'),
      ...changes.map(say),
      say(`Read the ${name} in full:`),
      button(label, `${SITE}${path}`),
      say('If you do not agree, you can delete your account before then. Write to privacy@builtiz.com from this address.'),
    ],
  });
}
