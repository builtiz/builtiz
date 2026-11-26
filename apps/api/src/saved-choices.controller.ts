import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Inject, NotFoundException, Param, Put, Req } from '@nestjs/common';
import { SAVED_CHOICE_NAME_MAX, SAVED_CHOICES_MAX, type SavedChoice, type SavedChoices } from '@builtiz/contracts';
import type { Database } from '@builtiz/db';
import { currentAccount } from './account.js';
import { refusalSentence } from './networks/schedule-checks.js';
import { deleteSavedChoice, listSavedChoices, saveChoice } from './saved-choices.js';
import { DB } from './tokens.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The most social accounts one choice can hold: the same bound as a draft's choice. */
const SOCIAL_ACCOUNTS_MAX = 50;

function notFound(): NotFoundException {
  return new NotFoundException("Builtiz couldn't find this saved choice. It may have been deleted.");
}

/** Text the database can hold as it is: well formed, with no NUL character. */
const isStorableText = (value: unknown): value is string => typeof value === 'string' && !/\p{Surrogate}/u.test(value) && !value.includes('\u0000');

/** Reads `name` and `socialAccountIds`. The name is trimmed; an account chosen twice counts once. */
function parseChoice(body: unknown): { name: string; socialAccountIds: string[] } {
  const fields = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : undefined;
  if (!fields || !isStorableText(fields.name)) {
    throw new BadRequestException("Builtiz couldn't read the choice's name. Nothing was saved. Send `name` as text.");
  }
  const name = fields.name.trim();
  if (name === '') throw new BadRequestException('Give the choice a name. Nothing was saved.');
  if (Array.from(name).length > SAVED_CHOICE_NAME_MAX) {
    throw new BadRequestException(`A saved choice can have a name of at most ${SAVED_CHOICE_NAME_MAX} characters. Nothing was saved.`);
  }
  const ids = fields.socialAccountIds;
  if (!Array.isArray(ids) || ids.length > SOCIAL_ACCOUNTS_MAX || !ids.every((value) => typeof value === 'string' && UUID.test(value))) {
    throw new BadRequestException("Builtiz couldn't read which social accounts you chose. Nothing was saved. Send `socialAccountIds` as a list of your social accounts' ids.");
  }
  if (ids.length === 0) throw new BadRequestException('Choose at least 1 social account to save a choice. Nothing was saved.');
  return { name, socialAccountIds: [...new Set((ids as string[]).map((id) => id.toLowerCase()))] };
}

@Controller('saved-choices')
export class SavedChoicesController {
  constructor(@Inject(DB) private readonly db: Database) {}

  /** The account's saved choices, oldest first. */
  @Get()
  async list(@Req() request: object): Promise<SavedChoices> {
    return { savedChoices: await listSavedChoices(this.db, currentAccount(request)) };
  }

  /** Saves a choice under the caller's id, or replaces its name and social accounts. Safe to send twice. */
  @Put(':id')
  @HttpCode(200)
  async save(@Req() request: object, @Param('id') id: string, @Body() body: unknown): Promise<SavedChoice> {
    const accountId = currentAccount(request);
    if (!UUID.test(id)) throw notFound();
    const input = parseChoice(body);
    const result = await saveChoice(this.db, accountId, id.toLowerCase(), input);
    switch (result.kind) {
      case 'saved':
        return result.choice;
      case 'unknown_social_account':
        throw new BadRequestException('One of those social accounts is not connected. Nothing was saved.');
      case 'two_on_one':
        throw new BadRequestException(refusalSentence(result, 'Nothing was saved.'));
      case 'name_taken':
        throw new ConflictException('Another saved choice already has this name. Nothing was saved. Choose another name.');
      case 'too_many':
        throw new ConflictException(`You have ${SAVED_CHOICES_MAX} saved choices, the most Builtiz keeps. Nothing was saved. Delete one to save another.`);
      case 'id_taken':
        // Another account's choice: answered like a missing one, so nothing says it exists.
        throw notFound();
    }
  }

  @Delete(':id')
  @HttpCode(204)
  async delete(@Req() request: object, @Param('id') id: string): Promise<void> {
    const accountId = currentAccount(request);
    if (!UUID.test(id) || !(await deleteSavedChoice(this.db, accountId, id.toLowerCase()))) throw notFound();
  }
}
