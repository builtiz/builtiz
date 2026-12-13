import { createHmac } from 'node:crypto';
import { createTransport } from 'nodemailer';
import type { CallLimits } from '../call-limit.js';

/** One email, as plain text. Every word in it follows docs/ui-copy.md. */
export interface Email {
  to: string;
  subject: string;
  text: string;
  /**
   * An email anyone can make Builtiz send to any address, with no sign-in. Nobody can sign in without them, so they
   * pass a reached cap; a stranger can aim them, so one address gets only a few an hour (`cappedMailer`). `link`:
   * it carries the link the person needs (confirm, reset). `notice`: it only tells them ("you already have an
   * account"). The two are counted apart, so a stranger who sends notices cannot use up a person's links.
   */
  anyoneCanAsk?: 'link' | 'notice';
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

/** Emails this copy of Builtiz sends at most, the API and the worker together: `EMAIL_MAX_PER_HOUR`, `EMAIL_MAX_PER_DAY`. */
export interface EmailCaps {
  perHour: number;
  perDay: number;
}
/** Sized to sit under the smallest allowance in use, 100 emails a day (the mail service's free plan), so the cap reports before the service refuses. */
export const DEFAULT_EMAIL_CAPS: EmailCaps = { perHour: 40, perDay: 90 };
/** Emails anyone can ask for (`Email.anyoneCanAsk`) that one address gets in an hour, whoever asks. */
export const EMAILS_TO_ONE_ADDRESS_PER_HOUR = 5;
const HOUR_SECONDS = 3600;

/**
 * An email address as that count keeps it: a keyed hash, so the table holds no address, deleted when its hour ends
 * (`email-to:` in call-limit.ts). `Ada@x.com ` and `ada@x.com` are one address; `ada+1@x.com` is another, as the mail
 * service sees it.
 */
export function recipientKey(to: string, secret: string, kind: 'link' | 'notice' = 'link'): string {
  return `email-to:${createHmac('sha256', secret).update(`${kind}\n${to.trim().toLowerCase()}`).digest('hex')}`;
}

/** The caps from the environment. A value that is not a whole number above 0 stops the start: a typo must not mean "no cap". */
export function emailCapsFromEnv(env: Record<string, string | undefined>): EmailCaps {
  const read = (name: string, otherwise: number): number => {
    const value = env[name]?.trim();
    if (!value) return otherwise;
    if (!/^[1-9]\d{0,8}$/.test(value)) throw new Error(`${name} must be a whole number above 0, such as ${otherwise}.`);
    return Number(value);
  };
  return { perHour: read('EMAIL_MAX_PER_HOUR', DEFAULT_EMAIL_CAPS.perHour), perDay: read('EMAIL_MAX_PER_DAY', DEFAULT_EMAIL_CAPS.perDay) };
}

/** Thrown for an email that was not sent because a cap was reached. Every caller already handles a failed send. */
export class EmailCapReached extends Error {
  /** What the error report carries: it sends an error's type and code, never its message (error-reports.ts). */
  readonly code: 'EMAIL_CAP_HOUR' | 'EMAIL_CAP_DAY';
  constructor(readonly window: 'hour' | 'day', readonly cap: number) {
    super(`EMAIL_CAP_REACHED: the cap of ${cap} emails a${window === 'hour' ? 'n hour' : ' day'} was reached`);
    this.name = 'EmailCapReached';
    this.code = window === 'hour' ? 'EMAIL_CAP_HOUR' : 'EMAIL_CAP_DAY';
  }
}

/** Thrown for an email that was not sent because its address already got its few this hour. Never reported: a stranger can cause it at will. */
export class EmailRecipientCapReached extends Error {
  readonly code = 'EMAIL_CAP_RECIPIENT';
  constructor() {
    super(`EMAIL_CAP_REACHED: one address already got ${EMAILS_TO_ONE_ADDRESS_PER_HOUR} sign-in emails this hour`);
    this.name = 'EmailRecipientCapReached';
  }
}

/**
 * A mailer that sends at most `caps.perHour` emails an hour and `caps.perDay` a day, counted in Postgres
 * (call-limit.ts) for every copy of the API and the worker together. A bug or a script that makes Builtiz send
 * without end cannot spend the mail service's allowance or its sender reputation.
 *
 * An email over a cap is never dropped in silence: each one is logged by its subject (Builtiz's own words, never an
 * address), `alarm` is told once per window in each process (the error report, so a person hears), and `send` throws
 * `EmailCapReached` like any failed send. A count that cannot be made (the database did not answer) sends the email:
 * a sign-in email is worth more than the cap.
 *
 * An email anyone can ask for (`Email.anyoneCanAsk`) is held to two other rules (Register, 13 Dec). It passes a
 * reached cap: sent, counted for the day, logged and reported like the rest, because a stranger who fills the cap
 * must not be able to stop everyone signing in. And one address gets `EMAILS_TO_ONE_ADDRESS_PER_HOUR` of them an
 * hour of each kind (links, notices), counted first under `recipientKey`: the ones over it are logged, count nowhere else and are not reported.
 * Without `recipientKey` (the worker, which sends none of these) that count is not made.
 */
export function cappedMailer(
  inner: Mailer,
  limits: CallLimits,
  caps: EmailCaps,
  alarm: (reached: EmailCapReached) => void,
  log: (line: string) => void = console.error,
  recipientKey?: (to: string, kind: 'link' | 'notice') => string,
): Mailer {
  const windows = [
    { window: 'hour', key: 'email-hour', cap: caps.perHour, seconds: HOUR_SECONDS },
    { window: 'day', key: 'email-day', cap: caps.perDay, seconds: 86_400 },
  ] as const;
  const uncounted = (error: unknown) => log(`[mail] the count of emails could not be made, so the email is sent uncounted: ${error instanceof Error ? error.message.slice(0, 200) : 'unknown'}`);
  return {
    async send(email) {
      if (email.anyoneCanAsk && recipientKey) {
        let allowed = true;
        try {
          allowed = (await limits.take(recipientKey(email.to, email.anyoneCanAsk), EMAILS_TO_ONE_ADDRESS_PER_HOUR, HOUR_SECONDS)).allowed;
        } catch (error) {
          uncounted(error);
        }
        if (!allowed) {
          log(`[mail] NOT SENT, one address already got ${EMAILS_TO_ONE_ADDRESS_PER_HOUR} sign-in emails this hour: "${email.subject}"`);
          throw new EmailRecipientCapReached();
        }
      }
      let past: string | undefined;
      for (const { window, key, cap, seconds } of windows) {
        const told = limits.refused(key) !== undefined;
        let allowed = true;
        try {
          allowed = (await limits.take(key, cap, seconds)).allowed;
        } catch (error) {
          uncounted(error);
        }
        if (allowed) continue;
        const reached = new EmailCapReached(window, cap);
        const which = `the cap of ${cap} emails a${window === 'hour' ? 'n hour' : ' day'} was reached`;
        if (!told) alarm(reached);
        if (email.anyoneCanAsk) {
          past ??= which;
          continue;
        }
        log(`[mail] NOT SENT, ${which}: "${email.subject}"`);
        throw reached;
      }
      if (past) log(`[mail] sent past the cap, a person cannot sign in without it; ${past}: "${email.subject}"`);
      await inner.send(email);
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
/** The lines both assistant emails share: who it is, what it may do, and what to do if it was not the person. */
function assistantLines(input: { name: string; address: string; canPost: boolean; settingsLink: string }): string {
  return `Name: ${input.name}\nConnects through: ${input.address}\n\n${
    input.canPost ? 'It may write drafts. It may schedule or post one only after you confirm in the chat.' : 'It may write drafts only.'
  }\n\nIf this was not you, disconnect it in Settings, under AI assistants:\n\n${input.settingsLink}\n\nThen sign out of your other devices there, and change your password if you have one.`;
}

export const emails = {
  confirm: (to: string, link: string): Email => ({
    to,
    anyoneCanAsk: 'link',
    subject: 'Confirm your email for Builtiz',
    text: `Open this link to confirm your email and finish creating your Builtiz account:\n\n${link}\n\nThe link works for 24 hours. If you did not create a Builtiz account, you can ignore this email.`,
  }),
  resetPassword: (to: string, link: string): Email => ({
    to,
    anyoneCanAsk: 'link',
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
    // Sent when the assistant's app collects its first key after Allow, so it is connected (Register, 9 Dec, 19).
    subject: 'An AI assistant connected to Builtiz',
    // Builtiz's own words first; the assistant's name and address, which come from outside, only on their own lines.
    text: `An AI assistant connected to your Builtiz account.\n\n${assistantLines(input)}`,
  }),
  assistantMayDoMore: (to: string, input: { name: string; address: string; canPost: boolean; settingsLink: string }): Email => ({
    to,
    // Sent at Allow for an assistant already connected: what it may do changes at once.
    subject: 'An AI assistant may do more in Builtiz',
    text: `An AI assistant on your Builtiz account may now do more.\n\n${assistantLines(input)}`,
  }),
  alreadyHaveAccount: (to: string, signInLink: string): Email => ({
    to,
    anyoneCanAsk: 'notice',
    subject: 'You already have a Builtiz account',
    text: `Someone tried to create a Builtiz account with this email. You already have one, so nothing changed.\n\nSign in here:\n\n${signInLink}\n\nIf you forgot your password, choose "Forgot password?" on that screen.`,
  }),
};
