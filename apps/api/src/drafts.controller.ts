import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { DRAFT_TEXT_MAX, DRAFT_TITLE_MAX, type Database } from '@builtiz/db';
import { currentAccount } from './account.js';
import type { DraftPage, Draft } from '@builtiz/contracts';
import { countDrafts, createDraft, decodeCursor, deleteDraft, listDrafts, readDraft, restoreDraft, saveDraft } from './drafts.js';
import { DB } from './tokens.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The largest number the `revision` column holds. A larger one cannot name a real save. */
const REVISION_MAX = 2_147_483_647;
const TEXT_MAX_WORDS = DRAFT_TEXT_MAX.toLocaleString('en-US');

/** Text the database can hold as it is: a string, well formed, with no NUL character. */
function isStorableText(value: unknown): value is string {
  // With the `u` flag a surrogate matches only when it stands alone, which is half a character.
  return typeof value === 'string' && !/\p{Surrogate}/u.test(value) && !value.includes('\u0000');
}

/** Counted as the database counts them, so an emoji is 1 or more, never a half. */
const characters = (value: string) => Array.from(value).length;

function notFound(): NotFoundException {
  return new NotFoundException("Builtiz couldn't find this draft. It may have been deleted.");
}

/** Reads `title` and `text` from a request. Both are optional; a wrong type or an over-long value is refused. */
function parseContent(body: unknown): { fields: Record<string, unknown>; title?: string; text?: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new BadRequestException(
      'The request had no draft in it, so nothing was saved. Send the draft as a JSON object with `title` and `text`.',
    );
  }
  const fields = body as Record<string, unknown>;
  const { title, text } = fields;
  if ((title !== undefined && !isStorableText(title)) || (text !== undefined && !isStorableText(text))) {
    throw new BadRequestException("Builtiz couldn't read the draft, so nothing was saved. Send `title` and `text` as text.");
  }
  if (title !== undefined && characters(title) > DRAFT_TITLE_MAX) {
    throw new BadRequestException(`The title can have at most ${DRAFT_TITLE_MAX} characters. Nothing was saved.`);
  }
  if (text !== undefined && characters(text) > DRAFT_TEXT_MAX) {
    throw new BadRequestException(`The draft text can have at most ${TEXT_MAX_WORDS} characters. Nothing was saved.`);
  }
  return { fields, ...(title !== undefined ? { title } : {}), ...(text !== undefined ? { text } : {}) };
}

@Controller('drafts')
export class DraftsController {
  constructor(@Inject(DB) private readonly db: Database) {}

  /**
   * One page of the drafts, newest edit first. `?q=` keeps only drafts whose
   * title or text holds those words. `?after=` (the `next` of the page before)
   * reads the following page. `total` counts every draft either way.
   */
  @Get()
  async list(@Req() request: object, @Query('q') q: unknown, @Query('after') after: unknown): Promise<DraftPage> {
    const account = currentAccount(request);
    const cursor = typeof after === 'string' && after !== '' ? decodeCursor(after) : undefined;
    if (after !== undefined && after !== '' && !cursor) {
      throw new BadRequestException("Builtiz couldn't read where the last page ended. Send `after` as the `next` value from the page before.");
    }
    const [page, total] = await Promise.all([
      listDrafts(this.db, account, { search: typeof q === 'string' ? q : '', ...(cursor ? { after: cursor } : {}) }),
      // Every draft of the account, so a count on screen stays right while a search is shown.
      countDrafts(this.db, account),
    ]);
    return { ...page, total };
  }

  /**
   * Saves a new draft. The caller may send its own `id` (a UUID): sending the
   * same request again then answers the first draft instead of making a second.
   */
  @Post()
  async create(@Req() request: object, @Body() body: unknown, @Res({ passthrough: true }) response: { status(code: number): unknown }): Promise<Draft> {
    const { fields, title, text } = parseContent(body);
    const { id } = fields;
    if (id !== undefined && (typeof id !== 'string' || !UUID.test(id))) {
      throw new BadRequestException("Builtiz couldn't read the draft's `id`, so nothing was saved. Send a UUID, or send no `id`.");
    }
    const result = await createDraft(this.db, currentAccount(request), {
      ...(id !== undefined ? { id: id.toLowerCase() } : {}),
      ...(title !== undefined ? { title } : {}),
      ...(text !== undefined ? { text } : {}),
    });
    if (result.kind === 'taken') {
      throw new ConflictException('Another draft already uses this `id`. Nothing was saved. Send a new `id`, or send no `id`.');
    }
    if (result.kind === 'existing') response.status(200);
    return result.draft;
  }

  @Get(':id')
  async read(@Req() request: object, @Param('id') id: string): Promise<Draft> {
    const draft = UUID.test(id) ? await readDraft(this.db, currentAccount(request), id) : undefined;
    if (!draft) throw notFound();
    return draft;
  }

  /** Saves a new title, a new text, or both. `revision` is the number from the caller's last read of the draft. */
  @Patch(':id')
  async update(@Req() request: object, @Param('id') id: string, @Body() body: unknown): Promise<Draft> {
    const { fields, title, text } = parseContent(body);
    const { revision } = fields;
    if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1 || revision > REVISION_MAX) {
      throw new BadRequestException(
        'The request did not say which save of the draft it changes, so nothing was saved. Send `revision` as the number from your last read.',
      );
    }
    if (!UUID.test(id)) throw notFound();
    const result = await saveDraft(this.db, currentAccount(request), id, {
      revision,
      ...(title !== undefined ? { title } : {}),
      ...(text !== undefined ? { text } : {}),
    });
    if (result.kind === 'not_found') throw notFound();
    if (result.kind === 'changed_elsewhere') {
      throw new ConflictException(
        'This draft was changed somewhere else after you opened it. Your changes were not saved. Read the draft again, then save.',
      );
    }
    return result.draft;
  }

  /** Undoes a delete: the draft is back in the list as it was. */
  @Post(':id/restore')
  @HttpCode(200)
  async restore(@Req() request: object, @Param('id') id: string): Promise<Draft> {
    const draft = UUID.test(id) ? await restoreDraft(this.db, currentAccount(request), id) : undefined;
    if (!draft) throw notFound();
    return draft;
  }

  @Delete(':id')
  @HttpCode(204)
  async delete(@Req() request: object, @Param('id') id: string): Promise<void> {
    const result = UUID.test(id) ? await deleteDraft(this.db, currentAccount(request), id) : 'not_found';
    if (result === 'not_found') throw notFound();
    if (result === 'scheduled') {
      throw new ConflictException('This draft is scheduled, so it was not deleted. Move it to drafts first, then delete it.');
    }
  }
}
