import { BadRequestException, Body, ConflictException, Controller, Get, Inject, Put, Req } from '@nestjs/common';
import { isPublishingPreferences, type PublishingPreferences } from '@builtiz/contracts';
import { accounts, inTransaction, postTemplates, publishingPreferences as prefs, savedChoices, type Database, type TxDatabase } from '@builtiz/db';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { currentAccount, notSignedIn } from './account.js';
import { DB } from './tokens.js';

async function load(db: TxDatabase, owner: string): Promise<PublishingPreferences> {
  const [row] = await db.select({ revision: prefs.revision, slots: prefs.slots, setups: prefs.setups })
    .from(prefs).where(eq(prefs.accountId, owner));
  if (!row) return { revision: 0, slots: [], setups: [] };
  if (!isPublishingPreferences(row)) throw new Error('Unreadable publishing preferences');
  return row;
}

@Controller('publishing-preferences')
export class PublishingPreferencesController {
  constructor(@Inject(DB) private readonly db: Database) {}

  @Get()
  read(@Req() request: object) {
    return load(this.db, currentAccount(request));
  }

  @Put()
  async save(@Req() request: object, @Body() body: unknown): Promise<PublishingPreferences> {
    const owner = currentAccount(request);
    if (!isPublishingPreferences(body)) throw new BadRequestException('Check your posting times and setups. Nothing was saved.');
    return inTransaction(this.db, async ({ db }) => {
      const [account] = await db.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, owner)).for('update');
      if (!account) throw notSignedIn();
      const previous = await load(db, owner);
      if (previous.revision !== body.revision) throw new ConflictException('Your settings changed. Reload them before saving again.');
      // A removed template or group may leave a setup to clean up. Preserve its existing references
      // so it cannot block an unrelated edit, but require ownership of every new combination.
      const changed = body.setups.filter(s => !previous.setups.some(old =>
        old.id === s.id && old.templateId === s.templateId && old.groupId === s.groupId));
      if (changed.length) {
        const templates = await db.select({ id: postTemplates.id }).from(postTemplates)
          .where(and(eq(postTemplates.accountId, owner), isNull(postTemplates.deletedAt), inArray(postTemplates.id, changed.map(s => s.templateId)))).for('share');
        const groups = await db.select({ id: savedChoices.id }).from(savedChoices)
          .where(and(eq(savedChoices.accountId, owner), inArray(savedChoices.id, changed.map(s => s.groupId)))).for('share');
        if (changed.some(s => !templates.some(t => t.id === s.templateId) || !groups.some(g => g.id === s.groupId))) {
          throw new ConflictException('Choose an available template and account group. Nothing was saved.');
        }
      }
      const next = { revision: previous.revision + 1, setups: body.setups, slots: body.slots };
      await db.insert(prefs).values({ accountId: owner, ...next }).onConflictDoUpdate({ target: prefs.accountId, set: next });
      return next;
    });
  }
}
