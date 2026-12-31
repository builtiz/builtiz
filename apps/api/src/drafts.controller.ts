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
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { DRAFT_TEXT_MAX, DRAFT_TITLE_MAX, type Database } from '@builtiz/db';
import { sendEvent } from '@builtiz/analytics';
import { currentAccount } from './account.js';
import { countApprovals } from './approvals.js';
import { DETAILED_NETWORKS, DRAFT_MEDIA_MAX, MEDIA_DESCRIPTION_MAX, SOCIAL_NETWORKS, type DraftPage, type Draft, type SocialNetwork } from '@builtiz/contracts';
import { TIKTOK_PHOTO_TITLE_MAX, TIKTOK_SEEN_FOR_MAX, TIKTOK_VISIBILITIES, YOUTUBE_TITLE_MAX } from '@builtiz/connectors/rules';
import type { MediaChange, MediaChoiceChange } from './media/draft-media.js';
import { refusalSentence } from './networks/schedule-checks.js';
import { type DraftChange, chooseSocialAccounts, countDrafts, createDraft, decodeCursor, deleteDraft, listDrafts, readDraft, restoreDraft, saveDraft } from './drafts.js';
import { characters, isStorableText } from './draft-input.js';
import type { Networks } from './networks/social-accounts.js';
import { withPlanUntil } from './posts.js';
import { DB, NETWORKS } from './tokens.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The largest number the `revision` column holds. A larger one cannot name a real save. */
const REVISION_MAX = 2_147_483_647;
const TEXT_MAX_WORDS = DRAFT_TEXT_MAX.toLocaleString('en-US');


function notFound(): NotFoundException {
  return new NotFoundException("Builtiz couldn't find this draft. It may have been deleted.");
}

type VersionChange = Partial<Record<SocialNetwork, string | null>>;

/** Reads `versions`: a network's own words, or `null` to post the shared words there again. */
function parseVersions(value: unknown): VersionChange | undefined {
  if (value === undefined) return undefined;
  const send = "Send `versions` as an object with a network's words, like `{ \"bluesky\": \"…\" }`, or `null` to use the shared words.";
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new BadRequestException(`Builtiz couldn't read the versions. ${send} Nothing was saved.`);
  const versions: VersionChange = {};
  for (const [network, text] of Object.entries(value)) {
    if (!(SOCIAL_NETWORKS as readonly string[]).includes(network)) throw new BadRequestException(`Builtiz has no network called ${JSON.stringify(network.slice(0, 40))}. ${send} Nothing was saved.`);
    if (text !== null && !isStorableText(text)) throw new BadRequestException(`Builtiz couldn't read the versions. ${send} Nothing was saved.`);
    if (text !== null && characters(text) > DRAFT_TEXT_MAX) throw new BadRequestException(`A version can have at most ${TEXT_MAX_WORDS} characters. Nothing was saved.`);
    versions[network as SocialNetwork] = text;
  }
  return versions;
}

/** Reads `formatted`: only `true`, sent with the first press of Bold or Italic. */
function parseFormatted(value: unknown): true | undefined {
  if (value === undefined || value === false) return undefined;
  if (value !== true) throw new BadRequestException("Builtiz couldn't read `formatted`. Send `true` once Bold or Italic is used in the words, or leave it out. Nothing was saved.");
  return true;
}

/** Reads `formattedVersions`: the networks whose own words use Bold or Italic. */
function parseFormattedVersions(value: unknown): SocialNetwork[] | undefined {
  if (value === undefined) return undefined;
  const send = 'Send `formattedVersions` as a list of networks, like `["telegram"]`.';
  if (!Array.isArray(value) || value.length > SOCIAL_NETWORKS.length) throw new BadRequestException(`Builtiz couldn't read \`formattedVersions\`. ${send} Nothing was saved.`);
  for (const network of value) {
    if (typeof network !== 'string' || !(SOCIAL_NETWORKS as readonly string[]).includes(network)) {
      throw new BadRequestException(`Builtiz has no network called ${JSON.stringify(String(network).slice(0, 40))}. ${send} Nothing was saved.`);
    }
  }
  return [...new Set(value as SocialNetwork[])];
}

/** Reads `media`: the draft's images in order, each with its description. */
function parseMedia(value: unknown): MediaChange | undefined {
  if (value === undefined) return undefined;
  const unread = () => new BadRequestException('Builtiz couldn\'t read the images. Send `media` as a list like `[{ "id": "…", "description": "…" }]`. Nothing was saved.');
  if (!Array.isArray(value)) throw unread();
  if (value.length > DRAFT_MEDIA_MAX) throw new BadRequestException(`A draft can have at most ${DRAFT_MEDIA_MAX} images. Nothing was saved.`);
  const images: MediaChange = [];
  for (const one of value) {
    if (typeof one !== 'object' || one === null) throw unread();
    const { id, description } = one as Record<string, unknown>;
    if (typeof id !== 'string' || !UUID.test(id) || !isStorableText(description)) throw unread();
    if (characters(description) > MEDIA_DESCRIPTION_MAX) throw new BadRequestException(`An image description can have at most ${MEDIA_DESCRIPTION_MAX.toLocaleString('en-US')} characters. Nothing was saved.`);
    if (images.some((image) => image.id === id.toLowerCase())) throw new BadRequestException('An image can be on a draft once. Nothing was saved.');
    images.push({ id: id.toLowerCase(), description });
  }
  return images;
}

/** Reads `mediaChoices`: per network, only some images, the words alone, or `null` for the first images it takes. */
function parseMediaChoices(value: unknown): MediaChoiceChange | undefined {
  if (value === undefined) return undefined;
  const send = 'Send `mediaChoices` like `{ "bluesky": { "mode": "chosen", "mediaIds": ["…"] }, "x": { "mode": "none" } }`, or `null` for a network\'s first images.';
  const unread = () => new BadRequestException(`Builtiz couldn't read the image choices. ${send} Nothing was saved.`);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw unread();
  const choices: MediaChoiceChange = {};
  for (const [network, choice] of Object.entries(value)) {
    if (!(SOCIAL_NETWORKS as readonly string[]).includes(network)) throw new BadRequestException(`Builtiz has no network called ${JSON.stringify(network.slice(0, 40))}. ${send} Nothing was saved.`);
    if (choice === null) {
      choices[network as SocialNetwork] = null;
      continue;
    }
    if (typeof choice !== 'object' || Array.isArray(choice)) throw unread();
    const { mode, mediaIds } = choice as Record<string, unknown>;
    if (mode === 'none') choices[network as SocialNetwork] = { mode: 'none' };
    // `first` is what a network with no choice does: the choice is removed, and the draft answers none for it.
    else if (mode === 'first') choices[network as SocialNetwork] = null;
    else if (mode === 'chosen') {
      if (!Array.isArray(mediaIds) || mediaIds.length > DRAFT_MEDIA_MAX || !mediaIds.every((id) => typeof id === 'string' && UUID.test(id))) throw unread();
      if (mediaIds.length === 0) throw new BadRequestException('Choose at least one image, or post the words alone. Nothing was saved.');
      choices[network as SocialNetwork] = { mode: 'chosen', mediaIds: (mediaIds as string[]).map((id) => id.toLowerCase()) };
    } else throw unread();
  }
  return choices;
}

/**
 * Reads `networkDetails`, each network in its own shape: YouTube's title, who can watch, made for kids and made with
 * AI; TikTok's who can see it, interactions, disclosure, made with AI and photo title. `null` removes a network's.
 */
function parseNetworkDetails(value: unknown): DraftChange['networkDetails'] {
  if (value === undefined) return undefined;
  const send = 'Send `networkDetails` like `{ "youtube": { "videoTitle": "…", "visibility": "public", "madeForKids": false, "madeWithAi": false } }`.';
  const unread = () => new BadRequestException(`Builtiz couldn't read the network details. ${send} Nothing was saved.`);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw unread();
  const out: NonNullable<DraftChange['networkDetails']> = {};
  for (const [network, details] of Object.entries(value)) {
    if (!(DETAILED_NETWORKS as readonly string[]).includes(network)) throw unread();
    if (details === null) {
      out[network as (typeof DETAILED_NETWORKS)[number]] = null;
      continue;
    }
    if (typeof details !== 'object' || Array.isArray(details)) throw unread();
    if (network === 'tiktok') {
      out.tiktok = parseTikTokDetails(details as Record<string, unknown>, unread);
      continue;
    }
    const { videoTitle, visibility, madeForKids, madeWithAi } = details as Record<string, unknown>;
    if (videoTitle !== undefined && (typeof videoTitle !== 'string' || !isStorableText(videoTitle))) throw unread();
    if (typeof videoTitle === 'string' && characters(videoTitle) > YOUTUBE_TITLE_MAX * 2) throw new BadRequestException(`The YouTube title is too long to save. Shorten it to ${YOUTUBE_TITLE_MAX} characters. Nothing was saved.`);
    if (visibility !== undefined && visibility !== 'public' && visibility !== 'unlisted' && visibility !== 'private') throw unread();
    if (madeForKids !== undefined && typeof madeForKids !== 'boolean') throw unread();
    if (madeWithAi !== undefined && typeof madeWithAi !== 'boolean') throw unread();
    out.youtube = { ...(videoTitle !== undefined ? { videoTitle } : {}), ...(visibility !== undefined ? { visibility } : {}), ...(madeForKids !== undefined ? { madeForKids } : {}), ...(madeWithAi !== undefined ? { madeWithAi } : {}) };
  }
  return out;
}

/** TikTok's choices as the composer sends them: known fields of the right type, anything else left out. */
function parseTikTokDetails(details: Record<string, unknown>, unread: () => BadRequestException): NonNullable<NonNullable<DraftChange['networkDetails']>['tiktok']> {
  const out: NonNullable<NonNullable<DraftChange['networkDetails']>['tiktok']> = {};
  const { visibility, photoTitle, nicknameSeen } = details;
  if (visibility !== undefined) {
    if (typeof visibility !== 'string' || !(TIKTOK_VISIBILITIES as readonly string[]).includes(visibility)) throw unread();
    out.visibility = visibility as (typeof TIKTOK_VISIBILITIES)[number];
  }
  for (const flag of ['allowComments', 'allowDuet', 'allowStitch', 'discloseYourBrand', 'discloseBranded', 'madeWithAi', 'disclose'] as const) {
    if (details[flag] === undefined) continue;
    if (typeof details[flag] !== 'boolean') throw unread();
    out[flag] = details[flag];
  }
  if (photoTitle !== undefined) {
    if (typeof photoTitle !== 'string' || !isStorableText(photoTitle)) throw unread();
    // Room past TikTok's 90 to see the count go over, never a whole page.
    if (photoTitle.length > TIKTOK_PHOTO_TITLE_MAX * 2) throw new BadRequestException(`The TikTok photo title is too long to save. Shorten it to ${TIKTOK_PHOTO_TITLE_MAX} characters. Nothing was saved.`);
    out.photoTitle = photoTitle;
  }
  if (nicknameSeen !== undefined) {
    if (typeof nicknameSeen !== 'string' || !isStorableText(nicknameSeen) || nicknameSeen.length > 200) throw unread();
    out.nicknameSeen = nicknameSeen;
  }
  const { seenFor } = details;
  if (seenFor !== undefined) {
    if (!Array.isArray(seenFor) || seenFor.length > TIKTOK_SEEN_FOR_MAX || !seenFor.every((one) => typeof one === 'string' && UUID.test(one))) throw unread();
    out.seenFor = seenFor.map((one: string) => one.toLowerCase());
  }
  return out;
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
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(NETWORKS) private readonly networks: Networks,
  ) {}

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
    const [page, total, approvals] = await Promise.all([
      listDrafts(this.db, account, { search: typeof q === 'string' ? q : '', ...(cursor ? { after: cursor } : {}) }),
      // Every draft of the account, so a count on screen stays right while a search is shown.
      countDrafts(this.db, account),
      // The drafts that wait in Approvals: the menu's count there, read with the list the menu already reads.
      countApprovals(this.db, account),
    ]);
    return { ...page, total, approvals };
  }

  /**
   * Saves a new draft. The caller may send its own `id` (a UUID): sending the
   * same request again then answers the first draft instead of making a second.
   */
  // Older handlers silently ignore versions and destinations on the plain route.
  // A distinct route lets a newer web app require the whole write in one request.
  @Post(['', 'with-targets'])
  async create(@Req() request: object, @Body() body: unknown, @Res({ passthrough: true }) response: { status(code: number): unknown }): Promise<Draft> {
    const { fields, title, text } = parseContent(body);
    const { id, socialAccountIds } = fields;
    const versions = parseVersions(fields.versions);
    if (id !== undefined && (typeof id !== 'string' || !UUID.test(id))) {
      throw new BadRequestException("Builtiz couldn't read the draft's `id`, so nothing was saved. Send a UUID, or send no `id`.");
    }
    if (socialAccountIds !== undefined && (!Array.isArray(socialAccountIds) || socialAccountIds.length > 50 || !socialAccountIds.every(value => typeof value === 'string' && UUID.test(value)))) {
      throw new BadRequestException("Builtiz couldn't read which social accounts you chose, so nothing was saved. Send your social accounts' ids.");
    }
    const accountId = currentAccount(request);
    const result = await createDraft(this.db, accountId, {
      ...(id !== undefined ? { id: id.toLowerCase() } : {}),
      ...(title !== undefined ? { title } : {}),
      ...(text !== undefined ? { text } : {}),
      ...(versions ? { versions: Object.fromEntries(Object.entries(versions).filter((pair): pair is [string, string] => typeof pair[1] === 'string')) } : {}),
      ...(Array.isArray(socialAccountIds) ? { socialAccountIds: (socialAccountIds as string[]).map(value => value.toLowerCase()) } : {}),
    });
    if (result.kind === 'refused') throw new BadRequestException(refusalSentence(result, 'Nothing was saved.'));
    if (result.kind === 'taken') {
      throw new ConflictException('Another draft already uses this `id`. Nothing was saved. Send a new `id`, or send no `id`.');
    }
    if (result.kind === 'existing') response.status(200);
    else {
      const { id, createdAt } = result.draft;
      sendEvent(this.db, accountId, 'draft_created', {}, { seed: id, at: new Date(createdAt) });
    }
    return result.draft;
  }

  @Get(':id')
  async read(@Req() request: object, @Param('id') id: string): Promise<Draft> {
    const draft = UUID.test(id) ? await readDraft(this.db, currentAccount(request), id) : undefined;
    if (!draft) throw notFound();
    return this.shown(request, draft);
  }

  /** The draft as every answer shows it: a post held for a plan says the day its plan month ends (`Post.planUntil`). */
  private async shown(request: object, draft: Draft): Promise<Draft> {
    return { ...draft, posts: await withPlanUntil(this.db, this.networks.billing, currentAccount(request), draft.posts) };
  }

  /** Saves a new title, a new text, or both. `revision` is the number from the caller's last read of the draft. */
  @Patch(':id')
  async update(@Req() request: object, @Param('id') id: string, @Body() body: unknown): Promise<Draft> {
    const { fields, title, text } = parseContent(body);
    const versions = parseVersions(fields.versions);
    const media = parseMedia(fields.media);
    const mediaChoices = parseMediaChoices(fields.mediaChoices);
    const networkDetails = parseNetworkDetails(fields.networkDetails);
    const formatted = parseFormatted(fields.formatted);
    const formattedVersions = parseFormattedVersions(fields.formattedVersions);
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
      ...(versions !== undefined ? { versions } : {}),
      ...(media !== undefined ? { media } : {}),
      ...(mediaChoices !== undefined ? { mediaChoices } : {}),
      ...(networkDetails !== undefined ? { networkDetails } : {}),
      ...(formatted ? { formatted } : {}),
      ...(formattedVersions !== undefined ? { formattedVersions } : {}),
    });
    if (result.kind === 'not_found') throw notFound();
    if (result.kind === 'refused') throw new BadRequestException(`${result.reason} Nothing was saved.${result.more ? ` ${result.more}` : ''}`);
    if (result.kind === 'changed_elsewhere') {
      throw new ConflictException(
        'This draft was changed somewhere else after you opened it. Your changes were not saved. Read the draft again, then save.',
      );
    }
    return this.shown(request, result.draft);
  }

  /**
   * Sets where the draft goes: `socialAccountIds`, the social accounts ticked in the composer. Replaces the list
   * before it, so it is safe to send twice. Not words, so it names no revision.
   */
  @Put(':id/social-accounts')
  async choose(@Req() request: object, @Param('id') id: string, @Body() body: unknown): Promise<Draft> {
    const ids = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>).socialAccountIds : undefined;
    if (!Array.isArray(ids) || ids.length > 50 || !ids.every((value) => typeof value === 'string' && UUID.test(value))) {
      throw new BadRequestException("Builtiz couldn't read which social accounts you chose, so nothing was saved. Send `socialAccountIds` as a list of your social accounts' ids.");
    }
    if (!UUID.test(id)) throw notFound();
    const result = await chooseSocialAccounts(this.db, currentAccount(request), id.toLowerCase(), (ids as string[]).map((value) => value.toLowerCase()));
    if (result.kind === 'not_found') throw notFound();
    if (result.kind === 'refused') throw new BadRequestException(refusalSentence(result, 'Nothing was saved.'));
    return this.shown(request, result.draft);
  }

  /** Undoes a delete: the draft is back in the list as it was. */
  @Post(':id/restore')
  @HttpCode(200)
  async restore(@Req() request: object, @Param('id') id: string): Promise<Draft> {
    const draft = UUID.test(id) ? await restoreDraft(this.db, currentAccount(request), id) : undefined;
    if (!draft) throw notFound();
    return this.shown(request, draft);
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
