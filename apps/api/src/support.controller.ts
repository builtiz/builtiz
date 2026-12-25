import { createHmac } from 'node:crypto';
import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, HttpCode, HttpException,
  HttpStatus, Inject, Post, Req, Res, ServiceUnavailableException,
} from '@nestjs/common';
import { authUsers, memberships, type Database } from '@builtiz/db';
import { and, eq, sql } from 'drizzle-orm';
import type { Response } from 'express';
import { z } from 'zod';
import { signedIn } from './account.js';
import { callLimitsOf } from './call-limit.js';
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
    const [user] = await this.db.select({ email: authUsers.email, verified: authUsers.emailVerified }).from(authUsers)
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
    // An opaque receipt for this attempt. The HMAC uses a separate domain from the dedupe key.
    // Use the database epoch so the receipt survives restarts and time zone changes.
    const receiptOf = (epoch: string) => `sup_${hash(['support-receipt', key, epoch]).slice(0, 32)}`;
    const uncertain = (receipt?: string) => new ConflictException({
      code: 'support_unconfirmed', message: WAIT, ...(receipt ? { reference: receipt } : {}),
    });
    // Use the existing short-lived counter table. Here 0 is a known-unsent claim whose delete failed,
    // 1 means reserved or uncertain, and 2 means the mailer returned successfully. The database claim
    // survives a server restart and concurrent clicks.
    const claim = await this.db.execute<{ mark: string; epoch: string }>(sql`
      insert into call_limits (key, window_started_at, calls) values (${key}, now(), 1)
      on conflict (key) do update set window_started_at = now(), calls = 1
      where call_limits.calls = 0
         or call_limits.window_started_at <= now() - make_interval(secs => ${HOUR})
      returning window_started_at::text as mark, extract(epoch from window_started_at)::text as epoch`);
    const reservation = claim.rows[0];
    if (!reservation) {
      const prior = await this.db.execute<{ calls: number; epoch: string }>(sql`
        select calls, extract(epoch from window_started_at)::text as epoch from call_limits where key = ${key}`);
      const previous = prior.rows[0];
      if (!previous) throw uncertain();
      const receipt = receiptOf(previous.epoch);
      response.setHeader('X-Builtiz-Reference', receipt);
      if (previous.calls === 2) return ACCEPTED;
      throw uncertain(receipt);
    }

    const { mark, epoch } = reservation;
    const receipt = receiptOf(epoch);
    const recordUncertainty = (stage: 'transport' | 'recording' | 'release_recording') => {
      console.warn(JSON.stringify({ event: 'support_send', reference: receipt, outcome: 'uncertain', stage }));
      response.setHeader('X-Builtiz-Reference', receipt);
      return uncertain(receipt);
    };
    const release = async () => {
      try {
        await this.db.execute(sql`delete from call_limits where key = ${key} and window_started_at = ${mark}::timestamptz`);
      } catch {
        // Keep a truthful, immediately reclaimable state if deleting the known-unsent claim fails.
        // Do not include database errors: they can contain private connection or query details.
        try {
          await this.db.execute(sql`
            update call_limits set calls = 0
            where key = ${key} and window_started_at = ${mark}::timestamptz and calls = 1`);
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
        text: [`Support reference: ${receipt}`, `Reply email: ${user.email}`, ...(reference ? [`Reference: ${reference}`] : []), '', message].join('\n'),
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
      await this.db.execute(sql`update call_limits set calls = 2 where key = ${key} and window_started_at = ${mark}::timestamptz`);
    } catch {
      // A successful handoff followed by a database failure must still suppress resends.
      throw recordUncertainty('recording');
    }
    response.setHeader('X-Builtiz-Reference', receipt);
    return ACCEPTED;
  }
}
