import { createHmac } from 'node:crypto';
import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, HttpCode, HttpException,
  HttpStatus, Inject, Post, Req, Res, ServiceUnavailableException,
} from '@nestjs/common';
import { authUsers, inTransaction, memberships, type Database, type TxDatabase } from '@builtiz/db';
import { and, eq, sql } from 'drizzle-orm';
import type { Response } from 'express';
import { z } from 'zod';
import { signedIn } from './account.js';
import { callLimitsOf } from './call-limit.js';
import { emailRefused } from './mail-webhook.js';
import type { SignInConfig } from './sign-in/config.js';
import { EmailCapReached, SupportMailCounterUnavailable, SupportMailRefused, type Mailer } from './sign-in/mailer.js';
import { DB, MAILER, SIGN_IN_CONFIG } from './tokens.js';

export const SUPPORT_ENABLED = Symbol('SUPPORT_ENABLED');
const SUPPORT_ADDRESS = 'hello@builtiz.com';
const TOPICS = ['Help', 'Bug report', 'Billing', 'Feedback', 'Feature request'] as const;
const HOUR = 3600;
const ACCOUNT_LIMIT = 3;
const TOTAL_LIMIT = 6;
const ACCEPTED = { accepted: true } as const;
const UNAVAILABLE = { code: 'support_unavailable', message: 'Support messages are unavailable here. Email hello@builtiz.com for help.' };
const REPLY_ADDRESS = z.email();
const WAIT = 'Builtiz could not confirm that your message was sent. If you email hello@builtiz.com, let us know you used this form.';
const LIMITED = 'Builtiz did not send this message because the sending limit was reached. Try again later, or email hello@builtiz.com.';

export function supportMessage(body: unknown) {
  const fields = typeof body === 'object' && body !== null && !Array.isArray(body) ? body as Record<string, unknown> : {};
  const topic = TOPICS.find((value) => value === fields.topic);
  if (!topic) throw new BadRequestException('Choose a support topic.');
  const message = typeof fields.message === 'string' ? fields.message.replace(/\r\n?/g, '\n').trim() : '';
  if (!message || message.length > 2000 || /\p{Cc}/u.test(message.replace(/[\n\t]/g, ''))) {
    throw new BadRequestException('Write a message between 1 and 2,000 characters.');
  }
  const reference = typeof fields.reference === 'string' ? fields.reference.trim() : '';
  if ((fields.reference !== undefined && typeof fields.reference !== 'string') ||
      reference.length > 120 || /\p{Cc}/u.test(reference)) {
    throw new BadRequestException('Keep the reference to one line of up to 120 characters.');
  }
  return { topic, message, reference };
}

@Controller('support')
export class SupportController {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(MAILER) private readonly mailer: Mailer,
    @Inject(SIGN_IN_CONFIG) private readonly config: SignInConfig,
    @Inject(SUPPORT_ENABLED) private readonly enabled: boolean,
  ) {}

  @Post()
  @HttpCode(202)
  async send(@Req() request: object, @Body() body: unknown, @Res({ passthrough: true }) response: Response) {
    const { accountId, userId } = signedIn(request);
    if (!this.enabled || !this.config.mail) throw new ServiceUnavailableException(UNAVAILABLE);
    const { topic, message, reference } = supportMessage(body);
    const [user] = await this.db.select({ email: authUsers.email, verified: authUsers.emailVerified, emailRefused }).from(authUsers)
      .innerJoin(memberships, eq(memberships.userId, authUsers.id))
      .where(and(eq(authUsers.id, userId), eq(memberships.accountId, accountId)));
    if (!user) throw new ForbiddenException('This account is no longer available. Nothing was sent.');
    if (!user.verified) throw new ForbiddenException({
      code: 'support_email_unverified',
      message: 'Confirm your account email before sending a support message. You can also email hello@builtiz.com.',
    });
    // The reply address is a single verified mailbox. Never interpret request fields as mail headers.
    if (!REPLY_ADDRESS.safeParse(user.email).success) throw new ServiceUnavailableException(UNAVAILABLE);

    const hash = (input: unknown) => createHmac('sha256', this.config.secret).update(JSON.stringify(input)).digest('hex');
    const key = `support-message:${hash([accountId, userId, user.email, topic, message, reference])}`;
    const handoffKey = `support-handoff:${hash(['support-handoff', key])}`;
    const markers = [handoffKey, key];
    // An opaque receipt for this attempt. The HMAC uses a separate domain from the dedupe key.
    // Use the database epoch so the receipt survives restarts and time zone changes.
    const receiptOf = (epoch: string) => `sup_${hash(['support-receipt', key, epoch]).slice(0, 32)}`;
    const uncertain = (receipt?: string) => new ConflictException({
      code: 'support_unconfirmed', message: WAIT, ...(receipt ? { reference: receipt } : {}),
    });
    // Reserve two opaque markers in one transaction. Either can suppress duplicate handoffs if
    // the other disappears while the mailer is running. Always acquire them in the same order.
    // Both use 0 for known unsent, 1 for reserved or uncertain, and 2 for a recorded handoff.
    const reserve = async (db: TxDatabase, marker: string) => db.execute<{ mark: string; epoch: string }>(sql`
      insert into call_limits (key, window_started_at, calls) values (${marker}, now(), 1)
      on conflict (key) do update set window_started_at = now(), calls = 1
      where call_limits.calls = 0
         or call_limits.window_started_at <= now() - make_interval(secs => ${HOUR})
      returning window_started_at::text as mark, extract(epoch from window_started_at)::text as epoch`);
    const readMarker = async (db: TxDatabase, marker: string) => (await db.execute<{ calls: number; epoch: string; mark: string }>(sql`
      select calls, extract(epoch from window_started_at)::text as epoch, window_started_at::text as mark
      from call_limits where key = ${marker}`)).rows[0];
    const claim = await inTransaction(this.db, async ({ db }) => {
      const handoff = (await reserve(db, handoffKey)).rows[0];
      if (!handoff) return { previous: await readMarker(db, handoffKey) };
      const reservation = (await reserve(db, key)).rows[0];
      if (reservation) return { reservation };
      // An older API version may have left a reservation without the second marker.
      // Preserve its state and reference instead of treating it as a new handoff.
      const previous = await readMarker(db, key);
      if (!previous) throw uncertain();
      await db.execute(sql`
        update call_limits set window_started_at = ${previous.mark}::timestamptz, calls = ${previous.calls}
        where key = ${handoffKey}`);
      return { previous };
    });
    if (!claim.reservation) {
      const previous = claim.previous;
      if (!previous) throw uncertain();
      const receipt = receiptOf(previous.epoch);
      response.setHeader('X-Builtiz-Reference', receipt);
      if (previous.calls === 2) return ACCEPTED;
      throw uncertain(receipt);
    }

    const { mark, epoch } = claim.reservation;
    const receipt = receiptOf(epoch);
    const recordUncertainty = (stage: 'transport' | 'recording' | 'release_recording') => {
      console.warn(JSON.stringify({ event: 'support_send', reference: receipt, outcome: 'uncertain', stage }));
      response.setHeader('X-Builtiz-Reference', receipt);
      return uncertain(receipt);
    };
    const release = async () => {
      try {
        await inTransaction(this.db, async ({ db }) => {
          for (const marker of markers) {
            await db.execute(sql`delete from call_limits where key = ${marker} and window_started_at = ${mark}::timestamptz`);
          }
        });
      } catch {
        // Keep a truthful, immediately reclaimable state if deleting the known-unsent claim fails.
        // Do not include database errors: they can contain private connection or query details.
        try {
          await inTransaction(this.db, async ({ db }) => {
            for (const marker of markers) {
              await db.execute(sql`
                update call_limits set calls = 0
                where key = ${marker} and window_started_at = ${mark}::timestamptz and calls = 1`);
            }
          });
          console.warn(JSON.stringify({ event: 'support_send', reference: receipt, outcome: 'release_recovered' }));
        } catch {
          // If both writes fail, preserve the reservation so another request cannot race this one.
          throw recordUncertainty('release_recording');
        }
      }
    };
    const limited = (seconds?: number) => {
      if (seconds !== undefined) response.setHeader('Retry-After', String(seconds));
      return new HttpException(LIMITED, HttpStatus.TOO_MANY_REQUESTS);
    };
    try {
      const limits = callLimitsOf(this.db);
      const account = await limits.take(`support-account:${hash(accountId)}`, ACCOUNT_LIMIT, HOUR);
      if (!account.allowed) throw limited(account.retryAfterSeconds);
      const all = await limits.take('support-all', TOTAL_LIMIT, HOUR);
      if (!all.allowed) throw limited(all.retryAfterSeconds);
    } catch (error) {
      // No call to the mailer has happened yet, so another attempt cannot double-send.
      await release();
      throw error;
    }

    console.info(JSON.stringify({ event: 'support_send', reference: receipt, outcome: 'sending' }));
    try {
      await this.mailer.send({
        to: SUPPORT_ADDRESS,
        verifiedReplyTo: user.email,
        subject: `Builtiz support · ${topic}`,
        text: [`Support reference: ${receipt}`, `Reply email: ${user.email}`, ...(user.emailRefused ? ['Emails to this address do not arrive: look for another one in the message.'] : []), ...(reference ? [`Reference: ${reference}`] : []), '', message].join('\n'),
      });
    } catch (error) {
      if (error instanceof EmailCapReached) {
        // The capped mailer throws this before calling its inner transport.
        await release();
        console.info(JSON.stringify({ event: 'support_send', reference: receipt, outcome: 'not_sent', stage: 'mail_cap' }));
        throw limited();
      }
      if (error instanceof SupportMailCounterUnavailable || error instanceof SupportMailRefused) {
        // The budget check stopped the send or SMTP explicitly refused it. Preserve rate limits.
        await release();
        const stage = error instanceof SupportMailRefused ? 'mail_refused' : 'mail_counter';
        console.info(JSON.stringify({ event: 'support_send', reference: receipt, outcome: 'not_sent', stage }));
        if (error instanceof SupportMailRefused && !error.temporary) throw new ServiceUnavailableException(UNAVAILABLE);
        throw new ServiceUnavailableException({
          code: 'support_retryable',
          message: 'Nothing was sent. Try again in a moment or email hello@builtiz.com for help.',
        });
      }
      throw recordUncertainty('transport');
    }

    // The transport accepted the message. Delivery to the recipient's inbox can still fail.
    console.info(JSON.stringify({ event: 'support_send', reference: receipt, outcome: 'handed_off' }));
    try {
      await inTransaction(this.db, async ({ db }) => {
        for (const marker of markers) {
          const saved = await db.execute(sql`
            update call_limits set calls = 2
            where key = ${marker} and window_started_at = ${mark}::timestamptz and calls = 1
            returning 1`);
          // A skipped write or lost marker leaves the surviving reservation uncertain.
          if (saved.rows.length !== 1) throw new Error('Support handoff was not recorded');
        }
      });
    } catch {
      // A successful handoff followed by a database failure must still suppress resends.
      throw recordUncertainty('recording');
    }
    response.setHeader('X-Builtiz-Reference', receipt);
    return ACCEPTED;
  }
}
