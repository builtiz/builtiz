import { createHmac, timingSafeEqual } from 'node:crypto';
import { BadRequestException, Body, ConflictException, Controller, HttpCode, Inject, NotFoundException, Post, Req } from '@nestjs/common';
import { assistants, type Database } from '@builtiz/db';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { signedIn, type SignedIn } from './account.js';
import { scheduleForAssistant, type PostingDeps } from './assistant-posting.js';
import { readAssistantDraftReview, reviewAssistantDraftIn } from './assistant-review.js';
import type { SignInConfig } from './sign-in/config.js';
import { DB, SIGN_IN_CONFIG } from './tokens.js';
import { lockReadyMedia } from './media/media.js';

export const ASSISTANT_POSTING = Symbol('ASSISTANT_POSTING');

const REVIEW_CHANGED = 'This review expired or changed. Nothing was scheduled. Open a fresh review and check the post again.';
const REVIEW_TTL_MS = 8 * 60_000;
const requestSchema = z.strictObject({
  draftId: z.uuid(),
  assistant: z.uuid(),
  mode: z.enum(['now', 'schedule']),
  socialAccountIds: z.array(z.uuid()).min(1).max(50),
  revision: z.number().int().positive().optional(),
  publishAt: z.string().max(40).optional(),
  snapshot: z.string().max(120).optional(),
  scope: z.literal('0').optional(),
});

function parse(body: unknown) {
  const input = requestSchema.safeParse(body);
  if (!input.success) throw new BadRequestException("Builtiz couldn't read this review. Nothing was scheduled. Open the review again.");
  return input.data;
}

function mark(secret: string, who: SignedIn, digest: string, ends: string) {
  return createHmac('sha256', secret).update(JSON.stringify(['assistant-review', who.accountId, who.sessionToken, digest, ends])).digest();
}

function openGrant(secret: string, who: SignedIn, token?: string) {
  const parsed = token?.match(/^(\d{13})\.([\w-]{43})\.([\w-]{43})$/);
  if (!parsed) return undefined;
  const [, ends, digest, signature] = parsed;
  const expiresAt = Number(ends);
  if (expiresAt <= Date.now() || !ends || !digest || !signature) return undefined;
  if (!timingSafeEqual(mark(secret, who, digest, ends), Buffer.from(signature, 'base64url'))) return undefined;
  return { digest, expiresAt };
}

@Controller('assistants')
export class AssistantReviewController {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(SIGN_IN_CONFIG) private readonly config: SignInConfig,
    @Inject(ASSISTANT_POSTING) private readonly posting: Omit<PostingDeps, 'db' | 'appUrl'>,
  ) {}

  @Post('review')
  @HttpCode(200)
  async read(@Req() request: object, @Body() body: unknown) {
    const who = signedIn(request);
    const input = parse(body);
    const assistant = await this.ownAssistant(who, input.assistant);
    const review = await readAssistantDraftReview(this.db, this.config.appUrl, assistant, input, input.scope !== '0', this.posting.check);
    if (!review) throw new NotFoundException("Builtiz couldn't find this draft. Nothing was scheduled.");
    if (input.snapshot !== undefined && input.snapshot !== review.snapshot) throw new ConflictException(REVIEW_CHANGED);
    if (!review.ready) return review;
    const ends = String(Date.now() + REVIEW_TTL_MS);
    const signature = mark(this.config.secret, who, review.snapshot, ends).toString('base64url');
    return { ...review, confirmation: `${ends}.${review.snapshot}.${signature}` };
  }

  @Post('confirm-review')
  @HttpCode(200)
  async confirm(@Req() request: object, @Body() body: unknown) {
    const who = signedIn(request);
    const input = parse(body);
    const grant = openGrant(this.config.secret, who, input.snapshot);
    if (!grant) throw new ConflictException(REVIEW_CHANGED);
    const assistant = await this.ownAssistant(who, input.assistant);
    const review = await readAssistantDraftReview(this.db, this.config.appUrl, assistant, input, input.scope !== '0', this.posting.check);
    if (!review?.ready || review.snapshot !== grant.digest) throw new ConflictException(REVIEW_CHANGED);
    const files = [...new Set(review.destinations.flatMap((destination) => destination.media.map((file) => file.id)))];
    const result = await scheduleForAssistant(
      { ...this.posting, db: this.db, appUrl: this.config.appUrl },
      assistant,
      {
        draftId: review.draftId,
        revision: review.revision,
        socialAccountIds: review.destinations.map((destination) => destination.socialAccountId),
        ...(review.publishAt ? { publishAt: review.publishAt } : {}),
      },
      review.mode === 'now',
      async (tx, live) => {
        if (Date.now() >= grant.expiresAt) return { reason: REVIEW_CHANGED, outcome: '' };
        const readyFiles = await lockReadyMedia(tx, who.accountId, files);
        if (readyFiles.length !== files.length) return { reason: REVIEW_CHANGED, outcome: '' };
        const current = await reviewAssistantDraftIn(tx, this.config.appUrl, live, input, input.scope !== '0', this.posting.check);
        if (!current?.ready || current.snapshot !== grant.digest) return { reason: REVIEW_CHANGED, outcome: '' };
        return undefined;
      },
    );
    if (result.refused) throw new ConflictException(result.sentence);
    return { sentence: result.sentence };
  }

  private async ownAssistant(who: SignedIn, id: string) {
    const [row] = await this.db.select({ id: assistants.id, accountId: assistants.accountId, userId: assistants.userId, name: assistants.name, canPost: assistants.canPost })
      .from(assistants)
      .where(and(eq(assistants.accountId, who.accountId), eq(assistants.id, id.toLowerCase()), isNotNull(assistants.connectedAt), isNull(assistants.disconnectedAt)));
    if (!row) throw new NotFoundException("Builtiz couldn't find this AI assistant. Nothing was scheduled.");
    return { ...row, connected: true };
  }
}
