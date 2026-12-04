import { createTransport } from 'nodemailer';

/** One email, as plain text. Every word in it follows docs/ui-copy.md. */
export interface Email {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  send(email: Email): Promise<void>;
}

/**
 * Sends through any mail service that speaks SMTP: Resend on the hosted copy,
 * the self-hoster's own elsewhere. One path for both.
 */
export function smtpMailer(smtpUrl: string, from: string): Mailer {
  const transport = createTransport(smtpUrl);
  return {
    async send(email) {
      await transport.sendMail({ from, to: email.to, subject: email.subject, text: email.text });
    },
  };
}

/** Keeps what it was asked to send. For tests, and for a copy with no mail settings (where nothing asks it to send). */
export function memoryMailer(): Mailer & { sent: Email[] } {
  const sent: Email[] = [];
  return {
    sent,
    async send(email) {
      sent.push(email);
    },
  };
}

/** The emails sign-in sends. Whole sentences, no text from outside in a subject. */
export const emails = {
  confirm: (to: string, link: string): Email => ({
    to,
    subject: 'Confirm your email for Builtiz',
    text: `Open this link to confirm your email and finish creating your Builtiz account:\n\n${link}\n\nThe link works for 24 hours. If you did not create a Builtiz account, you can ignore this email.`,
  }),
  resetPassword: (to: string, link: string): Email => ({
    to,
    subject: 'Reset your Builtiz password',
    text: `Open this link to choose a new password for Builtiz:\n\n${link}\n\nThe link works once, for 1 hour. If you did not ask for it, you can ignore this email. Your password stays the same.`,
  }),
  /** `assistants`: how many AI assistants the change disconnected. They are named in a sentence of their own only when there were any. */
  passwordChanged: (to: string, assistants = 0): Email => ({
    to,
    subject: 'Your Builtiz password changed',
    text: `Your Builtiz password was changed, and Builtiz signed out your other devices.${
      assistants === 1 ? ' It also disconnected your AI assistant.' : assistants > 1 ? ` It also disconnected your ${assistants} AI assistants.` : ''
    }\n\nIf you did not change it, reset your password now from the sign-in screen.${
      assistants > 0 ? ' To use an assistant again, connect Builtiz again from it.' : ''
    }`,
  }),
  /**
   * A security email, like "your password changed": an AI assistant was connected to the account. The assistant's
   * name comes from outside, so it is never in the subject (docs/ui-copy.md rule 15).
   */
  assistantConnected: (to: string, input: { name: string; address: string; canPost: boolean; settingsLink: string }): Email => ({
    to,
    subject: 'An AI assistant was connected to your Builtiz account',
    text: `${input.name} (${input.address}) was connected to your Builtiz account. ${
      input.canPost ? 'It may schedule or post after you confirm in the chat.' : 'It may write drafts only.'
    }\n\nIf this was not you, disconnect it now in Settings, then change your password:\n\n${input.settingsLink}`,
  }),
  alreadyHaveAccount: (to: string, signInLink: string): Email => ({
    to,
    subject: 'You already have a Builtiz account',
    text: `Someone tried to create a Builtiz account with this email. You already have one, so nothing changed.\n\nSign in here:\n\n${signInLink}\n\nIf you forgot your password, choose "Forgot password?" on that screen.`,
  }),
};
