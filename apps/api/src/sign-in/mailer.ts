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
      assistants === 1
        ? ' It also disconnected your AI assistant. To use it again, connect Builtiz again from it.'
        : assistants > 1
          ? ` It also disconnected your ${assistants} AI assistants. To use one again, connect Builtiz again from it.`
          : ''
    }\n\nIf you did not change it, reset your password now from the sign-in screen.`,
  }),
  /**
   * A security email, like "your password changed": an AI assistant was allowed on the account. The assistant's
   * name comes from outside, so it is never in the subject (docs/ui-copy.md rule 15).
   */
  assistantConnected: (to: string, input: { name: string; address: string; canPost: boolean; settingsLink: string }): Email => ({
    to,
    // Sent at Allow, before the app collects its sign-in: "allowed" is true even if the app then fails.
    subject: 'An AI assistant was allowed to use Builtiz',
    // Builtiz's own words first; the assistant's name and address, which come from outside, only on their own lines.
    text: `An AI assistant was allowed to use your Builtiz account, or was allowed to do more.\n\nName: ${input.name}\nConnects through: ${input.address}\n\n${
      input.canPost ? 'It may write drafts. It may schedule or post one only after you confirm in the chat.' : 'It may write drafts only.'
    }\n\nIf this was not you, disconnect it in Settings, under AI assistants:\n\n${input.settingsLink}\n\nIf it is not listed there, it did not finish connecting and can't use Builtiz.\n\nIn both cases, sign out of your other devices there, and change your password if you have one.`,
  }),
  alreadyHaveAccount: (to: string, signInLink: string): Email => ({
    to,
    subject: 'You already have a Builtiz account',
    text: `Someone tried to create a Builtiz account with this email. You already have one, so nothing changed.\n\nSign in here:\n\n${signInLink}\n\nIf you forgot your password, choose "Forgot password?" on that screen.`,
  }),
};
