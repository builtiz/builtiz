import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Inject, Param, Put, Req } from '@nestjs/common';
import { DRAFT_TEXT_MAX, POST_TEMPLATE_NAME_MAX, POST_TEMPLATES_MAX, type PostTemplateDelete, type PostTemplateResponse, type PostTemplates } from '@builtiz/contracts';
import type { Database } from '@builtiz/db';
import { currentAccount, notSignedIn } from './account.js';
import { deletePostTemplate, listPostTemplates, savePostTemplate } from './post-templates.js';
import { DB } from './tokens.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isStorableText = (value: unknown): value is string => typeof value === 'string' && !/\p{Surrogate}/u.test(value) && !value.includes('\u0000');

function parseTemplate(body: unknown): { name: string; text: string } {
  const fields = typeof body === 'object' && body !== null && !Array.isArray(body) ? body as Record<string, unknown> : undefined;
  if (!fields || !isStorableText(fields.name) || !fields.name.trim()) {
    throw new BadRequestException('Give the template a name. Nothing was saved.');
  }
  const name = fields.name.trim();
  if (Array.from(name).length > POST_TEMPLATE_NAME_MAX) {
    throw new BadRequestException(`A template can have a name of at most ${POST_TEMPLATE_NAME_MAX} characters. Nothing was saved.`);
  }
  if (!isStorableText(fields.text) || !fields.text.trim()) {
    throw new BadRequestException('Give the template some words. Nothing was saved.');
  }
  if (Array.from(fields.text).length > DRAFT_TEXT_MAX) {
    throw new BadRequestException(`A template can have at most ${DRAFT_TEXT_MAX.toLocaleString('en-US')} characters. Nothing was saved.`);
  }
  return { name, text: fields.text };
}

@Controller('post-templates')
export class PostTemplatesController {
  constructor(@Inject(DB) private readonly db: Database) {}

  @Get()
  async list(@Req() request: object): Promise<PostTemplates> {
    return { templates: await listPostTemplates(this.db, currentAccount(request)) };
  }

  @Put(':id')
  @HttpCode(200)
  async save(@Req() request: object, @Param('id') id: string, @Body() body: unknown): Promise<PostTemplateResponse> {
    if (!UUID.test(id)) throw new BadRequestException("Builtiz couldn't read the template's id. Nothing was saved.");
    const result = await savePostTemplate(this.db, currentAccount(request), id.toLowerCase(), parseTemplate(body));
    switch (result.kind) {
      case 'saved':
        return { template: result.template };
      case 'name_taken':
        throw new ConflictException('Another template already has this name. Nothing was saved. Choose another name.');
      case 'too_many':
        throw new ConflictException(`You have ${POST_TEMPLATES_MAX} saved templates, the most Builtiz keeps. Nothing was saved. Delete one to save another.`);
      case 'id_taken':
        throw new ConflictException('This template was changed or removed. Nothing was saved. Reload your templates before saving again.');
      case 'account_gone':
        throw notSignedIn();
    }
  }

  @Delete(':id')
  @HttpCode(200)
  async delete(@Req() request: object, @Param('id') id: string): Promise<PostTemplateDelete> {
    if (!UUID.test(id)) throw new BadRequestException("Builtiz couldn't read the template's id. Nothing was changed.");
    await deletePostTemplate(this.db, currentAccount(request), id.toLowerCase());
    return { deleted: true };
  }
}
