import { createHmac } from 'node:crypto';
import { createTransport } from 'nodemailer';
import { RULES } from '@builtiz/connectors';
import type { SocialNetwork } from '@builtiz/db';
import type { CallLimits } from '../call-limit.js';
import { cityTime } from '../city-time.js';
import { box, button, emailHtml, link, say, writeEmail, type EmailBlock } from '../email-template.js';
import { nameForEmail } from '../networks/email-name.js';

/** One email. A person's emails are written with `writeEmail` (email-template.ts). Every word follows docs/ui-copy.md. */
export interface Email {
  to: string;
  /** For support replies only. A single verified account address from the database. */
  verifiedReplyTo?: string;
  subject: string;
  text: string;
  /** The line an inbox shows after the subject, and the pieces its HTML is drawn from. Without them the email goes as plain text alone. */
  preview?: string;
  blocks?: EmailBlock[];
  /**
   * An email anyone can make Builtiz send to any address, with no sign-in. A stranger can cause them at
   * will, so they have a budget of their own that no other email shares, and one address gets only a few an hour
   * (`cappedMailer`). Nobody can sign in without them, so they pass that budget's cap when it is reached. `link`:
   * it carries the link the person needs (finish creating the account, reset). `notice`: it only tells them ("you already have an
   * account"). One address's 5 an hour are counted apart for the two, so a stranger who sends notices to an address
   * cannot use up that person's links. Both kinds share the sign-in emails' budget.
   */
  anyoneCanAsk?: 'link' | 'notice';
  /**
   * An email that tells a person their account changed in a way an attacker would want kept quiet (password changed,
   * a new sign-in, an AI assistant connected or allowed more). One address gets a few an hour and a day, counted from the
   * first (a signed-in person can cause them at will); those pass a reached cap, sent, counted and reported.
   */
  security?: 'password' | 'signed-in' | 'assistant-connected' | 'assistant-more' | 'command-line-signed-in';
  /**
   * An email sent to many people in a short time: the welcome on a day of many sign-ups, a change of the terms to
   * everyone. Each of the two uses at most a quarter of the general budget, counted apart, so neither uses up the
   * other or the emails about people's posts.
   */
  toMany?: 'welcome' | 'terms-change';
}

export interface Mailer {
  send(email: Email): Promise<void>;
}

const MAIL_FAILURE_LINES = {
  heldNetwork: '[networks] the email about a held network was not sent; private details omitted',
  reconnect: '[social-accounts] the email about a reconnect was not sent; private details omitted',
  latePosts: '[late-posts] the email about posts that were not posted was not sent; private details omitted',
  signInReminder: '[social-accounts] a reminder before a sign-in ends was not sent; private details omitted',
  accountDeleted: '[delete-account] the email that the account was deleted was not sent; private details omitted',
  failedPosts: '[failed-posts] the email about posts that failed was not sent; private details omitted',
  plan: '[billing] the emails about plans stopped part way; private details omitted',
  payment: '[billing] the email about a failed payment was not sent; private details omitted',
  planEnds: '[billing] the email before a plan ends was not sent; private details omitted',
} as const;

export type MailFailure = keyof typeof MAIL_FAILURE_LINES;

/** A mail transport error can carry an address, SMTP reply or credential. Log only the failed safe step. */
export function mailFailureLine(kind: keyof typeof MAIL_FAILURE_LINES): string {
  return MAIL_FAILURE_LINES[kind];
}

/** Runs a notification step without letting an unknown mail or database failure reach process logs. */
export async function privateMailResult<T>(
  kind: keyof typeof MAIL_FAILURE_LINES,
  fallback: () => T,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch {
    console.error(mailFailureLine(kind));
    return fallback();
  }
}

// Only an explicit negative reply for the single support recipient proves that the message
// wasn't accepted. A dropped connection after DATA can mean the acknowledgment alone was lost.
export class SupportMailRefused extends Error {
  constructor(readonly temporary: boolean) {
    super('The mail server refused the support message.');
    this.name = 'SupportMailRefused';
  }
}

function smtpRefusal(error: unknown): SupportMailRefused | undefined {
  if (!(error instanceof Error) || !('responseCode' in error) || !('command' in error) || !('code' in error)) return;
  const { responseCode, command, code } = error;
  if (typeof responseCode !== 'number' || !Number.isInteger(responseCode) || responseCode < 400 || responseCode >= 600) return;
  if ((code === 'EENVELOPE' && (command === 'MAIL FROM' || command === 'RCPT TO' || command === 'DATA')) ||
      (code === 'EMESSAGE' && command === 'DATA')) {
    return new SupportMailRefused(responseCode < 500);
  }
}

/**
 * The mail service is up and did not take this one email: it answered the address or the message with a refusal, for
 * now (4xx, a full mailbox) or for good (5xx, no such address). Not `421`, with which a service closes on everyone.
 */
export function addressRefused(error: unknown): boolean {
  if (!(error instanceof Error) || !('responseCode' in error) || !('command' in error)) return false;
  return (error.command === 'RCPT TO' || error.command === 'DATA') && typeof error.responseCode === 'number' && error.responseCode !== 421;
}

/** The error reports' route for an email the mail service did not take. Sentry's alert rule filters on it. */
export const MAIL_SERVICE_ROUTE = 'mail-service';

/**
 * An email the mail service did not confirm, as the error report carries it: a code of ours, never the service's
 * answer, which can hold an address. `FOR_NOW` is a 4xx answer; `ADDRESS` is one address the service would not take,
 * not the service. `NO_ANSWER` does not say the email was lost: the service may have taken it, and only its answer was.
 * Look at the email's state at the service before sending it again.
 */
export class MailNotSent extends Error {
  constructor(
    readonly code: 'MAIL_ADDRESS_REFUSED' | 'MAIL_REFUSED_FOR_NOW' | 'MAIL_REFUSED' | 'MAIL_SIGN_IN_REFUSED' | 'MAIL_NO_ANSWER' | 'MAIL_NOT_SENT' | 'MAIL_DAILY_QUOTA' | 'MAIL_FAILED',
  ) {
    super('The mail service did not confirm an email.');
    this.name = 'MailNotSent';
  }
}

function mailNotSent(error: unknown): MailNotSent {
  if (error instanceof SupportMailRefused) return new MailNotSent(error.temporary ? 'MAIL_REFUSED_FOR_NOW' : 'MAIL_REFUSED');
  const { code, command, responseCode } = (error ?? {}) as { code?: unknown; command?: unknown; responseCode?: unknown };
  if (code === 'EAUTH') return new MailNotSent('MAIL_SIGN_IN_REFUSED');
  if (command === 'RCPT TO' && addressRefused(error)) return new MailNotSent('MAIL_ADDRESS_REFUSED');
  if (typeof responseCode === 'number' && responseCode >= 400) return new MailNotSent(responseCode < 500 ? 'MAIL_REFUSED_FOR_NOW' : 'MAIL_REFUSED');
  return new MailNotSent(typeof code === 'string' ? 'MAIL_NO_ANSWER' : 'MAIL_NOT_SENT');
}

/**
 * Reports each email the mail service did not take, then fails as before: most callers go on without the email, so
 * nobody would hear that a used-up allowance or a changed password stopped them all. Goes inside `cappedMailer`, so an
 * email held by a cap is not reported here too.
 */
export function reportingMailer(inner: Mailer, report: (failed: MailNotSent) => void): Mailer {
  return {
    async send(email) {
      try {
        await inner.send(email);
      } catch (error) {
        try {
          report(mailNotSent(error));
        } catch {
          // A report is never a reason for the caller to get another error.
        }
        throw error;
      }
    },
  };
}

/**
 * How long one email waits for the mail service, in milliseconds. The library's own (2 minutes to connect, 10 of
 * silence) would hold the worker's sweep, and every post it looks after, behind a service that hangs. A value in
 * SMTP_URL wins (`?socketTimeout=60000`).
 */
const MAIL_WAITS = { connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 30_000 } as const;

/**
 * Sends through any mail service that speaks SMTP: Resend on the hosted copy,
 * the self-hoster's own elsewhere. One path for both. `appUrl` is the web app's address with no path, for the HTML.
 */
export function smtpMailer(smtpUrl: string, from: string, appUrl: string): Mailer {
  const transport = createTransport({ url: smtpUrl, ...MAIL_WAITS });
  return {
    async send(email) {
      const html = emailHtml(email, appUrl);
      try {
        await transport.sendMail({
          from, to: email.to, subject: email.subject, text: email.text, ...(html ? { html } : {}),
          ...(email.verifiedReplyTo ? { replyTo: { name: '', address: email.verifiedReplyTo } } : {}),
        });
      } catch (error) {
        if (email.verifiedReplyTo) throw smtpRefusal(error) ?? error;
        throw error;
      }
    },
  };
}

/**
 * Emails this copy of Builtiz sends at most, the API and the worker together. Two budgets, so neither can use up the
 * other: `perHour`/`perDay` for the emails Builtiz sends a person about their account and posts (`EMAIL_MAX_PER_HOUR`,
 * `EMAIL_MAX_PER_DAY`), and `signInPerHour`/`signInPerDay` for the emails anyone can ask for with no sign-in
 * (`EMAIL_SIGN_IN_MAX_PER_HOUR`, `EMAIL_SIGN_IN_MAX_PER_DAY`).
 */
export interface EmailCaps {
  perHour: number;
  perDay: number;
  signInPerHour: number;
  signInPerDay: number;
}
/** Sized so both budgets together sit under the smallest allowance in use, 100 emails a day (the mail service's free plan): the cap reports before the service refuses. */
export const DEFAULT_EMAIL_CAPS: EmailCaps = { perHour: 30, perDay: 50, signInPerHour: 20, signInPerDay: 40 };
/** How many emails of one `Email.toMany` kind go out in an hour and a day: a quarter of the general budget, rounded down, so with fewer than 4 none do. */
export const toManyCaps = (caps: EmailCaps) => ({ perHour: Math.floor(caps.perHour / 4), perDay: Math.floor(caps.perDay / 4) });
/** Emails anyone can ask for (`Email.anyoneCanAsk`) that one address gets in an hour, whoever asks. */
export const EMAILS_TO_ONE_ADDRESS_PER_HOUR = 5;
const HOUR_SECONDS = 3600;

/** Security emails (`Email.security`) that one address gets at most in a day. */
export const SECURITY_EMAILS_TO_ONE_ADDRESS_PER_DAY = 10;
/** What is counted for one address: sign-in links, sign-in notices, security emails by the hour and by the day (that last one is kept a day, `email-to-day:`). */
export type RecipientCount = 'link' | 'notice' | 'security' | 'security-day' | `security-first:${NonNullable<Email['security']>}`;

/**
 * An email address as that count keeps it: a keyed hash, so the table holds no address, deleted when its hour ends
 * (`email-to:` in call-limit.ts). The count is by mailbox: `Ada@x.com ` and `ada@x.com` are one, and so is
 * `ada+anything@x.com`, since mail services deliver a +tag to the same inbox and a stranger could otherwise write one
 * address a thousand ways. Dots stay: only some services read them as nothing. The email is still sent to the address
 * as written.
 */
export function recipientKey(to: string, secret: string, kind: RecipientCount = 'link'): string {
  const address = to.trim().toLowerCase();
  const at = address.lastIndexOf('@');
  const plus = address.indexOf('+');
  // A + after the @ is the domain's; one with nothing before it leaves no mailbox to count by.
  const mailbox = plus > 0 && plus < at ? `${address.slice(0, plus)}${address.slice(at)}` : address;
  return `${kind === 'security-day' || kind.startsWith('security-first:') ? 'email-to-day:' : 'email-to:'}${createHmac('sha256', secret).update(`${kind}\n${mailbox}`).digest('hex')}`;
}

/** The caps from the environment. A value that is not a whole number above 0 stops the start: a typo must not mean "no cap". */
export function emailCapsFromEnv(env: Record<string, string | undefined>): EmailCaps {
  const read = (name: string, otherwise: number): number => {
    const value = env[name]?.trim();
    if (!value) return otherwise;
    if (!/^[1-9]\d{0,8}$/.test(value)) throw new Error(`${name} must be a whole number above 0, such as ${otherwise}.`);
    return Number(value);
  };
  return {
    perHour: read('EMAIL_MAX_PER_HOUR', DEFAULT_EMAIL_CAPS.perHour),
    perDay: read('EMAIL_MAX_PER_DAY', DEFAULT_EMAIL_CAPS.perDay),
    signInPerHour: read('EMAIL_SIGN_IN_MAX_PER_HOUR', DEFAULT_EMAIL_CAPS.signInPerHour),
    signInPerDay: read('EMAIL_SIGN_IN_MAX_PER_DAY', DEFAULT_EMAIL_CAPS.signInPerDay),
  };
}

/** Thrown for an email that was not sent because a cap was reached. Every caller already handles a failed send. */
export class EmailCapReached extends Error {
  /** What the error report carries: it sends an error's type and code, never its message (error-reports.ts). */
  readonly code: `EMAIL_CAP_${'' | 'SIGN_IN_' | 'SUPPORT_' | 'WELCOME_' | 'TERMS_CHANGE_'}${'HOUR' | 'DAY'}`;
  constructor(readonly window: 'hour' | 'day', readonly cap: number, readonly budget: 'all' | 'sign-in' | 'support' | NonNullable<Email['toMany']> = 'all') {
    super(`EMAIL_CAP_REACHED: the cap of ${cap} ${budget === 'all' ? '' : budget + ' '}emails a${window === 'hour' ? 'n hour' : ' day'} was reached`);
    this.name = 'EmailCapReached';
    this.code = `EMAIL_CAP_${({ all: '', 'sign-in': 'SIGN_IN_', support: 'SUPPORT_', welcome: 'WELCOME_', 'terms-change': 'TERMS_CHANGE_' } as const)[budget]}${window === 'hour' ? 'HOUR' : 'DAY'}`;
  }
}

/** A support mail budget could not be checked. The transport was never called. */
export class SupportMailCounterUnavailable extends Error {
  constructor() {
    super('Support mail budget could not be checked.');
    this.name = 'SupportMailCounterUnavailable';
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
 * A mailer with two budgets, counted in Postgres (call-limit.ts) for every copy of the API and the worker together.
 * A bug or a script that makes Builtiz send without end cannot spend the mail service's allowance or its sender
 * reputation, and a stranger who asks for sign-in emails cannot use up the emails Builtiz owes its people, or the
 * other way round.
 *
 * - An email anyone can ask for (`Email.anyoneCanAsk`) counts under `email-sign-in-hour` and `email-sign-in-day`,
 *   against `caps.signInPerHour` and `caps.signInPerDay`, and passes them when reached: sent, counted until the cap
 *   is reached, reported. The cap tells a person a flood is on; it never spends the other emails' budget. Before that, one address gets
 *   `EMAILS_TO_ONE_ADDRESS_PER_HOUR` an hour of each kind (links, notices), counted under `recipientKey`: the ones
 *   over it are logged, count nowhere else and are not reported, since a stranger can cause them at will. Without
 *   `recipientKey` (the worker, which sends none of these) that count is not made.
 * - Direct support submissions first have to fit a fifth of each general limit (6/hour and 10/day by
 *   default). No extra capacity is added. With fewer than five slots, all are reserved for ordinary mail.
 *   Support is optional, so unlike account recovery it must never send uncounted.
 * - The welcome and a change of the terms (`Email.toMany`) first have to fit a quarter of each general limit (7/hour
 *   and 12/day by default), each counted apart, so a day of many sign-ups leaves the rest for people's posts.
 * - Every other email, including admitted support submissions, counts under `email-hour` and `email-day`, against `caps.perHour` and `caps.perDay`.
 * - A security email (`Email.security`) is counted by address from the first one, under `recipientKey`:
 *   the first of each kind in a day always goes, then `EMAILS_TO_ONE_ADDRESS_PER_HOUR` an hour and
 *   `SECURITY_EMAILS_TO_ONE_ADDRESS_PER_DAY` a day for all kinds together, since a signed-in person can cause them
 *   in a loop. The ones over it are logged, count nowhere else and are not reported. The ones
 *   within it pass a reached cap: sent, counted until the cap is reached, reported. Without `recipientKey` (the
 *   worker, which sends none) it is an email like any other.
 *
 * An email over a cap is never dropped in silence: each one is logged by its subject (Builtiz's own words, never an
 * address), `alarm` is told once per window in each process (the error report, so a person hears), and `send` throws
 * `EmailCapReached` like any failed send. If counting fails, only support is held.
 */
export function cappedMailer(
  inner: Mailer,
  limits: CallLimits,
  caps: EmailCaps,
  alarm: (reached: EmailCapReached) => void,
  log: (line: string) => void = console.error,
  recipientKey?: (to: string, kind: RecipientCount) => string,
): Mailer {
  const budgets = {
    all: [
      { window: 'hour', key: 'email-hour', cap: caps.perHour, seconds: HOUR_SECONDS },
      { window: 'day', key: 'email-day', cap: caps.perDay, seconds: 86_400 },
    ],
    support: [
      { window: 'hour', key: 'email-support-hour', cap: Math.floor(caps.perHour / 5), seconds: HOUR_SECONDS },
      { window: 'day', key: 'email-support-day', cap: Math.floor(caps.perDay / 5), seconds: 86_400 },
    ],
    welcome: [
      { window: 'hour', key: 'email-welcome-hour', cap: toManyCaps(caps).perHour, seconds: HOUR_SECONDS },
      { window: 'day', key: 'email-welcome-day', cap: toManyCaps(caps).perDay, seconds: 86_400 },
    ],
    'terms-change': [
      { window: 'hour', key: 'email-terms-change-hour', cap: toManyCaps(caps).perHour, seconds: HOUR_SECONDS },
      { window: 'day', key: 'email-terms-change-day', cap: toManyCaps(caps).perDay, seconds: 86_400 },
    ],
    'sign-in': [
      { window: 'hour', key: 'email-sign-in-hour', cap: caps.signInPerHour, seconds: HOUR_SECONDS },
      { window: 'day', key: 'email-sign-in-day', cap: caps.signInPerDay, seconds: 86_400 },
    ],
  } as const;
  const uncounted = (_error: unknown) => log('[mail] the count of emails could not be made, so the email is sent uncounted; private details omitted');
  return {
    async send(email) {
      const support = email.verifiedReplyTo !== undefined;
      if (support && (email.anyoneCanAsk || email.security)) throw new Error('Support cannot use a sign-in or security exemption.');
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
      if (email.security && recipientKey) {
        // From the first one, not only at a cap: a signed-in person can cause these in a loop (change the password
        // again and again), and the ones over the count must not spend the budget everyone's emails share.
        const within = async (kind: RecipientCount, most: number, seconds: number) =>
          limits.take(recipientKey(email.to, kind), most, seconds).then(
            (taken) => taken.allowed,
            (error: unknown) => {
              uncounted(error);
              return true;
            },
          );
        // The first of each kind in a day always goes, apart from the count below: "an AI assistant connected" is
        // the alarm for a takeover, so nobody may silence it by using the count up with password changes first.
        const first = await limits.take(recipientKey(email.to, `security-first:${email.security}`), 1, 86_400).then(
          (taken) => taken.allowed,
          () => false,
        );
        const allowed = first || ((await within('security', EMAILS_TO_ONE_ADDRESS_PER_HOUR, HOUR_SECONDS)) && (await within('security-day', SECURITY_EMAILS_TO_ONE_ADDRESS_PER_DAY, 86_400)));
        if (!allowed) {
          log(`[mail] NOT SENT, one address already got its security emails for now (${EMAILS_TO_ONE_ADDRESS_PER_HOUR} an hour, ${SECURITY_EMAILS_TO_ONE_ADDRESS_PER_DAY} a day): "${email.subject}"`);
          throw new EmailRecipientCapReached();
        }
      }
      // Check the smaller share first so a refused email cannot spend an ordinary mail slot. Use separate
      // keys because the shared counter caches a refusal for the whole window, across mail types.
      const share = support ? 'support' : email.toMany;
      if (share) {
        for (const { window, key, cap, seconds } of budgets[share]) {
          const told = limits.refused(key) !== undefined;
          const count = await limits.take(key, cap, seconds).catch((error: unknown) => {
            if (support) throw new SupportMailCounterUnavailable();
            uncounted(error);
            return { allowed: true };
          });
          if (count.allowed) continue;
          const reached = new EmailCapReached(window, cap, share);
          if (!told) alarm(reached);
          log(`[mail] NOT SENT, ${share} reached its cap of ${cap} per ${window}`);
          throw reached;
        }
      }
      const budget = email.anyoneCanAsk ? 'sign-in' : 'all';
      let past: string | undefined;
      for (const { window, key, cap, seconds } of budgets[budget]) {
        const told = limits.refused(key) !== undefined;
        let allowed = true;
        try {
          allowed = (await limits.take(key, cap, seconds)).allowed;
        } catch (error) {
          if (support) throw new SupportMailCounterUnavailable();
          uncounted(error);
        }
        if (allowed) continue;
        const reached = new EmailCapReached(window, cap, budget);
        const which = `the cap of ${cap} ${budget === 'all' ? '' : budget + ' '}emails a${window === 'hour' ? 'n hour' : ' day'} was reached`;
        if (!told) alarm(reached);
        // Nobody can sign in without these, and one address already gets only a few an hour (above): sent past
        // their own cap, which is there to report a flood, not to lock everyone out (Register 13 Dec).
        if (email.anyoneCanAsk) {
          past ??= which;
          continue;
        }
        // Already counted by address (above), so no loop of them can come through here.
        if (email.security && recipientKey) {
          past ??= which;
          continue;
        }
        log(`[mail] NOT SENT, ${which}: "${email.subject}"`);
        throw reached;
      }
      if (past) log(`[mail] sent past the cap, ${email.security ? 'a security email' : 'a person cannot sign in without it'}; ${past}: "${email.subject}"`);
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

/** The pieces both assistant emails share: who it is, what it may do, and what to do if it was not the person. */
function aboutAssistant(input: { name: string; address: string; canPost: boolean; settingsLink: string }): EmailBlock[] {
  return [
    box(`Name: ${input.name}\nConnects through: ${input.address}`),
    say(
      input.canPost
        ? 'It can see connected accounts, read posts and edit drafts. It can schedule, post and unschedule only on accounts you choose. Builtiz tells chat assistants to ask you first but cannot check what you agreed to in chat.'
        : 'It can see connected accounts, read posts and edit drafts. It cannot schedule or post.',
    ),
    say('If this was not you, disconnect it in Settings, under AI assistants:'),
    button('Open AI assistants', input.settingsLink),
    say('Then sign out of your other devices there, and change your password if you have one.'),
  ];
}

/**
 * After a takeover (an account made before 16 Dec whose email was never confirmed, taken back by its email's owner):
 * what the account already held, which may have been someone else's. A handle or name comes from outside: only a
 * plain one is written, with its whitespace collapsed, as networks/reconnect-email.ts names an account.
 */
interface Kept {
  socialAccounts: Array<{ network: SocialNetwork; handle: string; name: string }>;
  posts: number;
}

const SHOWN_ACCOUNTS = 10;

export function accountForEmail(account: Kept['socialAccounts'][number]): string {
  const handle = account.handle.normalize('NFKC').replace(/\s+/g, '').slice(0, 80);
  const who = /^@?[\p{L}\p{N}._:@-]+$/u.test(handle) ? handle : (nameForEmail(account.name) ?? 'an account');
  return `${RULES[account.network].name}: ${who}`;
}

function aboutKept(kept: Kept | undefined, appUrl: string): EmailBlock[] {
  if (!kept || (kept.socialAccounts.length === 0 && kept.posts === 0)) return [];
  const shown = kept.socialAccounts.slice(0, SHOWN_ACCOUNTS).map(accountForEmail);
  const more = kept.socialAccounts.length - shown.length;
  const check = [shown.length > 0 ? 'disconnect it on the Social accounts page' : '', kept.posts > 0 ? `check ${kept.posts === 1 ? 'it' : 'them'} in Calendar` : ''].filter(Boolean).join(', and ');
  const posts = kept.posts > 0 ? `It has ${kept.posts === 1 ? '1 post' : `${kept.posts} posts`} scheduled or on hold. ` : '';
  return [
    say(`This account was made before its email was confirmed, so someone else may have set it up.${shown.length > 0 ? ' It already had these social accounts connected:' : ''}`),
    ...(shown.length > 0 ? [box(`${shown.join('\n')}${more > 0 ? `\nand ${more} more` : ''}`)] : []),
    say(`${posts}If any of this is not yours, ${check}:`),
    ...(shown.length > 0 ? [link('Open Social accounts', `${appUrl}/social-accounts`)] : []),
    ...(kept.posts > 0 ? [link('Open Calendar', `${appUrl}/calendar`)] : []),
  ];
}

/** The emails sign-in sends. Whole sentences, no text from outside in a subject or a preview. `appUrl` is the web app's address with no path. */
export const emails = {
  /** Create account's link (sign-up-by-link.ts): the account is made when the password is chosen there. */
  finishSignUp: (to: string, finishLink: string): Email =>
    writeEmail({
      to,
      anyoneCanAsk: 'link',
      subject: 'Finish creating your Builtiz account',
      preview: 'Choose your password. The link works once, for 24 hours.',
      blocks: [
        say('Choose your password to finish creating your Builtiz account:'),
        button('Choose your password', finishLink),
        say('The link works once, for 24 hours.'),
        say('If you did not ask for a Builtiz account, you can ignore this email. Nothing is created until the password is chosen.'),
      ],
    }),
  /** Once, when the account is made. What to do first, and nothing else: it sells nothing, so it needs no way to unsubscribe. */
  welcome: (to: string, appUrl: string): Email =>
    writeEmail({
      to,
      toMany: 'welcome',
      subject: 'Your Builtiz account is ready',
      preview: 'Connect a social account, then schedule your first post.',
      blocks: [
        say('Your account is ready, and uses this email address.'),
        say('Start by connecting a social account, so Builtiz has somewhere to post:'),
        button('Connect an account', `${appUrl}/social-accounts`),
        say('Then write a post and pick its time. Nothing is posted until you schedule it.'),
      ],
    }),
  resetPassword: (to: string, resetLink: string): Email =>
    writeEmail({
      to,
      anyoneCanAsk: 'link',
      subject: 'Reset your Builtiz password',
      preview: 'Choose a new password. The link works once, for 1 hour.',
      blocks: [
        say('Choose a new password for your Builtiz account:'),
        button('Choose a new password', resetLink),
        say('The link works once, for 1 hour.'),
        say('If you did not ask for it, you can ignore this email. Your password stays the same.'),
      ],
    }),
  /** `assistants`: how many AI assistants the change disconnected. They are named in a sentence of their own only when there were any. */
  passwordChanged: (to: string, appUrl: string, assistants = 0, kept?: Kept): Email =>
    writeEmail({
      to,
      security: 'password',
      subject: 'Your Builtiz password changed',
      preview: 'If you did not change it, reset your password now.',
      blocks: [
        say(
          `Your Builtiz password was changed, and Builtiz signed out your other devices.${
            assistants === 1
              ? ' It also disconnected your AI assistant. To use it again, connect Builtiz again from it.'
              : assistants > 1
                ? ` It also disconnected your ${assistants} AI assistants. To use one again, connect Builtiz again from it.`
                : ''
          }`,
        ),
        ...aboutKept(kept, appUrl),
        say('If you did not change it, reset your password now:'),
        button('Reset your password', `${appUrl}/forgot-password`),
      ],
    }),
  /** A security email: a sign-in on a browser and system the person is not signed in on (`newSignIn`, devices.ts). It says what happened, never that Builtiz has not seen the device. */
  newSignIn: (to: string, input: { browser: string; system: string; at: Date; timeZone: string | null; appUrl: string; now?: Date }): Email =>
    writeEmail({
      to,
      security: 'signed-in',
      subject: 'New sign-in to your Builtiz account',
      preview: 'If this was not you, reset your password now.',
      blocks: [
        say(`Your Builtiz account was signed in to with ${input.browser === 'A browser' ? 'a browser' : input.browser} on ${input.system}, on ${cityTime(input.at, input.timeZone, input.now)}.`),
        say('If this was you, there is nothing to do.'),
        say('If it was not, reset your password. That signs out every device:'),
        button('Reset your password', `${input.appUrl}/forgot-password`),
        say('If you also sign in with Google, GitHub or another network, change your password there too.'),
      ],
    }),
  /**
   * A security email, like "your password changed": an AI assistant was allowed on the account. The assistant's
   * name comes from outside, so it is never in the subject (docs/ui-copy.md rule 15).
   */
  assistantConnected: (to: string, input: { name: string; address: string; canPost: boolean; settingsLink: string }): Email =>
    writeEmail({
      to,
      security: 'assistant-connected',
      // Sent when the assistant's app collects its first key after Allow, so it is connected (Register, 9 Dec, 19).
      subject: 'An AI assistant connected to Builtiz',
      preview: 'If this was not you, disconnect it now.',
      // Builtiz's own words first; the assistant's name and address, which come from outside, only on their own lines.
      blocks: [say('An AI assistant connected to your Builtiz account.'), ...aboutAssistant(input)],
    }),
  assistantMayDoMore: (to: string, input: { name: string; address: string; canPost: boolean; settingsLink: string }): Email =>
    writeEmail({
      to,
      security: 'assistant-more',
      // Sent at Allow for an assistant already connected: what it may do changes at once.
      subject: 'An AI assistant may do more in Builtiz',
      preview: 'If this was not you, disconnect it now.',
      blocks: [say('An AI assistant on your Builtiz account may now do more.'), ...aboutAssistant(input)],
    }),
  /**
   * A security email: another computer signed in to Builtiz's command line, already connected on the account. Every
   * computer shares one "Command line", so without this a code someone sent the person, typed and allowed, is silent.
   */
  commandLineSignedIn: (to: string, input: { settingsLink: string; mayDoMore?: boolean }): Email =>
    writeEmail({
      to,
      security: 'command-line-signed-in',
      subject: "A computer signed in to Builtiz's command line",
      preview: 'If this was not you, disconnect it now.',
      blocks: [
        say(
          `A computer signed in to Builtiz's command line on your account, with a code you allowed.${
            input.mayDoMore ? ' It may now do more than before, on every computer signed in.' : ''
          }`,
        ),
        say('If you did not run builtiz login yourself, someone else may have sent you that code. Disconnect "Command line" in Settings, under AI assistants:'),
        button('Open AI assistants', input.settingsLink),
      ],
    }),
  alreadyHaveAccount: (to: string, appUrl: string): Email =>
    writeEmail({
      to,
      anyoneCanAsk: 'notice',
      subject: 'You already have a Builtiz account',
      preview: 'Nothing changed. Sign in, or reset your password.',
      blocks: [
        say('Someone tried to create a Builtiz account with this email. You already have one, so nothing changed.'),
        say('Sign in here:'),
        button('Sign in', `${appUrl}/sign-in`),
        say('If you forgot your password, reset it:'),
        link('Reset your password', `${appUrl}/forgot-password`),
      ],
    }),
};
