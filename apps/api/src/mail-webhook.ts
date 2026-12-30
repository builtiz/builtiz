import { createHmac, timingSafeEqual } from 'node:crypto';
import { authUsers, type Database } from '@builtiz/db';
import { and, eq, isNull, lt, or, sql } from 'drizzle-orm';
import { raw, type Request, type Response } from 'express';
import { reportError } from './error-reports.js';
import type { SignInConfig } from './sign-in/config.js';
import { MailNotSent } from './sign-in/mailer.js';
import type { MailFailureReporter } from './sign-in/service-mailer.js';

/** Where Resend tells Builtiz what became of its emails: the API's own address, never the web app's proxy. */
export const RESEND_WEBHOOK_PATH = '/api/email/webhook/resend';

/** How far the signing time may be from this clock, either way. Resend signs each try anew. */
const TOLERANCE_SECONDS = 300;

export interface MailWebhookDeps {
  db: Database;
  /** The signing key: the bytes behind the `whsec_` secret Resend shows for the webhook. */
  key: Buffer;
  /** The domain this copy sends from. A Resend account can send for other products too; theirs are left alone. */
  domain: string;
  now?: () => number;
  /** Reports an email Resend could not send. The mailer's own, so repeats of either count against one limit. */
  reportFailure: MailFailureReporter;
}

/** The webhook's settings: on only with email settings and `RESEND_WEBHOOK_SECRET`. A secret in another shape stops the start. */
export function readMailWebhook(env: Record<string, string | undefined>, mail: SignInConfig['mail']): Omit<MailWebhookDeps, 'db' | 'reportFailure'> | undefined {
  const secret = env.RESEND_WEBHOOK_SECRET?.trim();
  if (!secret) return undefined;
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  if (!/^whsec_[A-Za-z0-9+/]+=*$/.test(secret) || key.length < 16) {
    throw new Error('RESEND_WEBHOOK_SECRET is not a signing secret. Copy the one that starts with whsec_ from the webhook in Resend.');
  }
  const domain = mail && domainOf(mail.from);
  if (!domain) throw new Error('RESEND_WEBHOOK_SECRET is set without email settings. Set SMTP_URL and MAIL_FROM too, or remove it.');
  return { key, domain };
}

/** The domain of `Name <who@domain>` or `who@domain`, in lower case. */
function domainOf(from: string): string | undefined {
  return /@([^@\s<>]+)>?\s*$/.exec(from)?.[1]?.toLowerCase();
}

/**
 * Resend's signature, as Svix makes it (https://docs.svix.com/receiving/verifying-payloads/how-manual, read 27 Dec 2026): `svix-signature` holds
 * one or more `v1,<base64>`, separated by spaces, each HMAC-SHA256 of `<svix-id>.<svix-timestamp>.<raw body>`. No SDK:
 * the check is these lines.
 */
function signedByResend(rawBody: Buffer, headers: Request['headers'], key: Buffer, nowMs: number): boolean {
  const { 'svix-id': id, 'svix-timestamp': time, 'svix-signature': signature } = headers;
  if (typeof id !== 'string' || typeof time !== 'string' || typeof signature !== 'string') return false;
  if (!/^[0-9]{1,12}$/.test(time) || Math.abs(nowMs / 1000 - Number(time)) > TOLERANCE_SECONDS) return false;
  const expected = createHmac('sha256', key).update(`${id}.${time}.`, 'utf8').update(rawBody).digest();
  return signature.split(' ', 8).some((one) => {
    const given = one.startsWith('v1,') ? Buffer.from(one.slice(3), 'base64') : Buffer.alloc(0);
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

/**
 * What an event says of one address: its mail does not arrive, or it does. Or that Resend took an email and then could
 * not send it (`email.failed`), which is about the service and not the person. Nothing: an event that says none of these.
 */
function readEvent(body: Buffer, domain: string): { to: string; at: Date; arrives: boolean } | MailNotSent | undefined {
  let event: { type?: unknown; created_at?: unknown; data?: { from?: unknown; to?: unknown; bounce?: { type?: unknown }; failed?: { reason?: unknown } | null } } | null;
  try {
    event = JSON.parse(body.toString('utf8'));
  } catch {
    return undefined;
  }
  const { type, created_at: createdAt, data } = event ?? {};
  if (type === 'email.failed') {
    if (typeof data?.from !== 'string' || domainOf(data.from) !== domain) return undefined;
    // The one reason Resend names in its docs (read 30 Dec 2026). Any other goes by a code of ours, never its words.
    return new MailNotSent(data.failed?.reason === 'reached_daily_quota' ? 'MAIL_DAILY_QUOTA' : 'MAIL_FAILED');
  }
  // `Permanent` alone: a full mailbox or a slow server (`Transient`) is no reason to tell a person anything.
  const refused = (type === 'email.bounced' && data?.bounce?.type === 'Permanent') || type === 'email.complained' || type === 'email.suppressed';
  if (!refused && type !== 'email.delivered') return undefined;
  // Builtiz writes to one address at a time. An event that names several does not say which one it is about.
  const to = Array.isArray(data?.to) && data.to.length === 1 ? (data.to[0] as unknown) : undefined;
  const at = new Date(typeof createdAt === 'string' ? createdAt : NaN);
  if (typeof to !== 'string' || typeof data?.from !== 'string' || domainOf(data.from) !== domain || Number.isNaN(at.getTime())) return undefined;
  return { to: to.trim().toLowerCase(), at, arrives: !refused };
}

/** Whether emails to a person do not arrive, for a query that reads `auth_users`: the last refusal is later than the last arrival. */
export const emailRefused = sql<boolean>`coalesce(${authUsers.emailRefusedAt} > coalesce(${authUsers.emailArrivedAt}, '-infinity'), false)`;

/**
 * `POST /api/email/webhook/resend`: keeps when a person's address last refused and last took an email from Builtiz
 * (`auth_users.email_refused_at` and `email_arrived_at`), so the app can tell them (`GET /api/me`). Mounted before the
 * JSON body reader and outside the proxy's secret and the signed-in guard, like the payment provider's: the signature,
 * over the raw body, proves who calls. Undefined deps: 404.
 *
 * Refused: the address bounced for good, its owner marked an email as spam, or Resend no longer sends to it. Resend may
 * send an event twice, or two in the wrong order: each time is kept only when it is newer, by the event's own clock, so
 * neither changes the answer. An address with no account is not kept, and no line of the log names one.
 *
 * An email Resend took and then could not send is reported (`mailFailureReporter`) and kept nowhere.
 */
export function mailWebhook(deps: MailWebhookDeps | undefined): (request: Request, response: Response) => void {
  const readRaw = raw({ type: () => true, limit: '100kb' });
  const answer = (response: Response, status: number, message: string) => {
    if (!response.headersSent) response.status(status).json({ message });
  };
  return (request, response) => {
    if (!deps) return answer(response, 404, 'Email events are not turned on for this copy of Builtiz.');
    if (request.method !== 'POST') return answer(response, 405, 'This address takes only POST.');
    // Refused before the body is read, so a caller who is not Resend costs nothing.
    if (!request.headers['svix-signature']) return answer(response, 400, 'The signature does not match.');
    readRaw(request, response, (problem?: unknown) => {
      if (problem) return answer(response, 400, 'The request could not be read.');
      const body: unknown = request.body;
      const rawBody = Buffer.isBuffer(body) ? body : Buffer.alloc(0);
      if (!signedByResend(rawBody, request.headers, deps.key, (deps.now ?? Date.now)())) {
        console.log('[mail] event refused: signature');
        return answer(response, 400, 'The signature does not match.');
      }
      const event = readEvent(rawBody, deps.domain);
      // Signed, and nothing to keep: taken, so Resend does not send it again.
      if (!event) return answer(response, 200, 'Received.');
      if (event instanceof MailNotSent) {
        deps.reportFailure(event);
        return answer(response, 200, 'Received.');
      }
      const last = event.arrives ? authUsers.emailArrivedAt : authUsers.emailRefusedAt;
      deps.db
        .update(authUsers)
        .set(event.arrives ? { emailArrivedAt: event.at } : { emailRefusedAt: event.at })
        .where(and(eq(authUsers.email, event.to), or(isNull(last), lt(last, event.at))))
        .then(() => answer(response, 200, 'Received.'))
        .catch((error: unknown) => {
          reportError(error, { where: 'api', route: `POST ${RESEND_WEBHOOK_PATH}` });
          answer(response, 503, 'Not recorded. Send it again.');
        });
    });
  };
}
