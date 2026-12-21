import { randomUUID } from 'node:crypto';
import {
  ConnectRefused,
  HttpFailure,
  SignInEnded,
  type BaseContext,
  type CallContext,
  type Connector,
  type FoundChat,
  type HttpAnswer,
  type NetworkAccount,
  type Outcome,
  type Secrets,
} from '../contract.js';
import { imageFilename, multipart } from '../multipart.js';
import { overLimit, telegramEntities, type MarkEntity } from '../rules.js';
import { BOT_TOKEN as TOKEN, isChannelOrSupergroupId, readChat, USERNAME } from './chat.js';
import { TELEGRAM_CAPTION_MAX, TELEGRAM_PHOTO_MAX_RATIO, TELEGRAM_RULES, telegramCount } from './rules.js';

/**
 * Telegram, through the person's own bot (read 8 Dec 2026 from the Bot API reference, version 10.5). Every call
 * carries the bot's token in its address (`https://api.telegram.org/bot<token>/METHOD`), so no address is ever put
 * in a `detail`, an error or a log line, and every text that leaves this file is passed through `hide` first.
 */
export interface TelegramConfig {
  /** Where the Bot API answers. A stand-in's address in tests and demos. */
  apiUrl: string;
}

export const TELEGRAM_DEFAULTS: TelegramConfig = { apiUrl: 'https://api.telegram.org' };

const CALL_TIMEOUT_MS = 10_000;
const SEND_TIMEOUT_MS = 20_000;
/**
 * A send that carries images gets a second more for every 2,000,000 bytes it carries (2 MB/s at the least), on top of
 * the 20 seconds: ten images of the 5,000,000-byte cap get 45 seconds. With the images' own 150 seconds before the arm
 * that ends inside the job's 5 minutes. Past it, the send may have reached Telegram and the person is asked, as for
 * any lost reply.
 */
const SEND_MS_PER_BYTE = 1 / 2000;

/** One image as `prepare` hands it to `publish`: its bytes, made to fit, and its type. */
interface TelegramImage {
  bytes: Uint8Array;
  contentType: string;
}

type ApiBody = { ok?: unknown; result?: unknown; error_code?: unknown; description?: unknown; parameters?: { retry_after?: unknown; migrate_to_chat_id?: unknown } };

function read(answer: HttpAnswer): ApiBody {
  try {
    const value: unknown = JSON.parse(answer.body.toString('utf8'));
    return typeof value === 'object' && value !== null ? (value as ApiBody) : {};
  } catch {
    return {};
  }
}

/** Takes anything shaped like a bot token out of a text, so no detail, error or log line can carry one. */
export function hide(text: string): string {
  return text.replace(/\d{3,15}:[A-Za-z0-9_-]{20,}/g, '[token]').replace(/\/bot[^/\s]*/g, '/bot[token]');
}

/** Telegram's own words for an answer, on one line, for the log and support. Never the address, so never the token. */
function detail(answer: HttpAnswer): string {
  const body = read(answer);
  const plain = (value: unknown, max: number) => hide(String(value)).replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').slice(0, max);
  return `answered ${answer.status}${body.description !== undefined ? `: ${plain(body.description, 200)}` : ''}`;
}

const description = (answer: HttpAnswer) => String(read(answer).description ?? '').toLowerCase();

/** Telegram's `retry_after`, in whole seconds, when it gave one. */
function retryAfterSeconds(answer: HttpAnswer): number | undefined {
  const after = Number(read(answer).parameters?.retry_after);
  return Number.isFinite(after) && after > 0 ? Math.ceil(after) : undefined;
}

/** When Telegram asked us to come back: its `retry_after`, at least a minute and at most a day away. */
function retryAt(answer: HttpAnswer, now: Date): Date {
  const ms = (retryAfterSeconds(answer) ?? 60) * 1000;
  return new Date(now.getTime() + Math.min(Math.max(ms, 60_000), 86_400_000));
}

/** "Wait" at connect, with how long Telegram asked for. */
const limited = (answer: HttpAnswer) => new ConnectRefused('limited', detail(answer), retryAfterSeconds(answer));

/**
 * The new id of a group that became a supergroup (`parameters.migrate_to_chat_id`), when Telegram gave one that is a
 * chat's id and not the one asked about.
 */
export function movedChatId(answer: HttpAnswer, from: string): string | undefined {
  const value = read(answer).parameters?.migrate_to_chat_id;
  const id = typeof value === 'number' && Number.isSafeInteger(value) && value < 0 ? String(value) : undefined;
  return id !== undefined && id !== from ? id : undefined;
}

/**
 * Telegram's words for a chat the bot can no longer post in, or that is gone: nothing was posted, and the person
 * checks the bot's place there, then reconnects. Read in lower case. The words are the ones the API answers today
 * (`CHAT_ADMIN_REQUIRED` and the rest); Telegram does not document them.
 */
const CANNOT_POST_THERE = [
  'chat not found',
  'not enough rights',
  'have no rights',
  'administrator rights',
  'deactivated',
  'chat_restricted',
  'chat_admin_required',
  'chat_write_forbidden',
  'topic_closed',
];

/** The address of a post, where Telegram gives one: a public chat by its username, a channel or supergroup by its id. */
export function postAddress(account: Pick<NetworkAccount, 'networkAccountId' | 'handle'>, messageId: number): string {
  // A public chat's handle is its @name without the @; a private one has none.
  if (USERNAME.test(account.handle)) return `https://t.me/${account.handle}/${messageId}`;
  const id = account.networkAccountId;
  if (isChannelOrSupergroupId(id)) return `https://t.me/c/${id.slice(4)}/${messageId}`;
  // A small group has no address for its messages (its id may start with -100 too): the post links to nothing.
  return '';
}

export type TelegramImageSend = {
  method: 'sendPhoto' | 'sendAnimation' | 'sendMediaGroup';
  messageCount: number;
  bytes: Uint8Array;
  contentType: string;
};

const nonblank = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const positiveInteger = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

function hasFile(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const { file_id, file_unique_id, width, height } = value as Record<string, unknown>;
  return nonblank(file_id) && nonblank(file_unique_id) && positiveInteger(width) && positiveInteger(height);
}

/** Confirm all the messages Telegram reports, then keep the first ID as the album's address. */
function sentMessageId(result: unknown, chatId: string, send?: Pick<TelegramImageSend, 'method' | 'messageCount'>): number | undefined {
  const album = send?.method === 'sendMediaGroup';
  const messages = Array.isArray(result) ? result : [result];
  if (Array.isArray(result) !== album || messages.length !== (send?.messageCount ?? 1)) return;
  if (album && (messages.length < 2 || messages.length > 10)) return;

  const ids = new Set<number>();
  let albumGroup: string | undefined;
  for (const message of messages) {
    if (!message || typeof message !== 'object') return;
    const { message_id: id, chat, media_group_id: group, photo, animation } = message as {
      message_id?: unknown; chat?: { id?: unknown }; media_group_id?: unknown; photo?: unknown; animation?: unknown;
    };
    // Telegram can return 0 for a message that has been deferred and cannot yet be opened.
    if (!positiveInteger(id) || ids.has(id)) return;
    if (typeof chat?.id !== 'number' || !Number.isSafeInteger(chat.id) || String(chat.id) !== chatId) return;
    if (album) {
      if (!nonblank(group) || (albumGroup !== undefined && group !== albumGroup)) return;
      albumGroup = group;
    }
    if (send?.method === 'sendAnimation' && !hasFile(animation)) return;
    if ((album || send?.method === 'sendPhoto') && (!Array.isArray(photo) || photo.length === 0 || !photo.every(hasFile))) return;
    ids.add(id);
  }
  return ids.values().next().value;
}

/**
 * What each answer to a send means. Telegram documents `ok`, `error_code` ("subject to change") and
 * `retry_after`, not its words; the words are read only where the code alone cannot tell.
 */
export function classifyTelegramSend(answer: HttpAnswer, account: Pick<NetworkAccount, 'networkAccountId' | 'handle'>, now: Date, send?: Pick<TelegramImageSend, 'method' | 'messageCount'>): Outcome {
  const body = read(answer);
  const text = detail(answer);
  if (answer.status === 200) {
    const id = body.ok === true ? sentMessageId(body.result, account.networkAccountId, send) : undefined;
    if (id !== undefined) {
      return { kind: 'posted', externalId: `${account.networkAccountId}:${id}`, url: postAddress(account, id) };
    }
    // A 200 that is not a sent message (a proxy's page, a cut body): it may have posted.
    return { kind: 'unknown', detail: `${text}, not a sent message` };
  }
  if (answer.status === 429) return { kind: 'limited', retryAt: retryAt(answer, now), detail: text };
  // 413: the call's body was too big, refused before Telegram read it (its body may not even be Telegram's): an image
  // was too large (the words alone are far below any body limit). Nothing was posted.
  if (answer.status === 413) return { kind: 'rejected', problem: 'image_too_large', detail: text };
  // Something between us and Telegram may have passed the request on: it may have posted.
  if (answer.status >= 500 || answer.status === 408 || answer.status === 409 || answer.status === 425 || body.ok !== false) return { kind: 'unknown', detail: text };
  // 401: the token was replaced in BotFather or the bot deleted, or something between us said so. Nothing was
  // posted; the engine checks the token once (`refresh`, getMe) and either sends again or asks for a reconnect.
  if (answer.status === 401) return { kind: 'auth', expired: true, problem: 'needs_reconnecting', detail: text };
  // 404: no bot has a token of this shape.
  if (answer.status === 404) return { kind: 'auth', expired: false, problem: 'needs_reconnecting', detail: text };
  // 403: the bot was removed from the channel, or may no longer post there. The person adds it again and reconnects.
  if (answer.status === 403) return { kind: 'auth', expired: false, problem: 'needs_reconnecting', detail: text };
  const words = description(answer);
  // The group became a supergroup with a new id: nothing was posted. The engine follows the new id when the bot may
  // post there, and asks the person to reconnect only when it may not.
  const movedTo = movedChatId(answer, account.networkAccountId);
  if (movedTo !== undefined) return { kind: 'auth', expired: false, problem: 'needs_reconnecting', detail: text, movedTo };
  // The chat is gone, or the bot may no longer post there: nothing was posted, and the person reconnects it.
  if (body.parameters?.migrate_to_chat_id !== undefined || CANNOT_POST_THERE.some((said) => words.includes(said))) {
    return { kind: 'auth', expired: false, problem: 'needs_reconnecting', detail: text };
  }
  if (words.includes('too long')) return { kind: 'rejected', problem: 'too_long', detail: text };
  if (words.includes('too big') || words.includes('too large')) return { kind: 'rejected', problem: 'image_too_large', detail: text };
  // A photo Telegram would not take (`PHOTO_INVALID_DIMENSIONS`, `IMAGE_PROCESS_FAILED`, a part it could not read):
  // nothing was posted. Telegram does not document these words.
  if (/photo_|image_process|wrong file|wrong type/.test(words)) return { kind: 'rejected', problem: 'image_refused', detail: text };
  return { kind: 'rejected', problem: 'refused', detail: text };
}

/**
 * The one call that sends a post with images, as Telegram names it, and its multipart parts. One GIF is an
 * animation; one photo a photo; 2 to 10 photos an album (`sendMediaGroup`), each item's file a part named in its
 * `media` as `attach://<name>`, with the words as the first item's caption. A post without words has no caption.
 */
export async function imageSend(chatId: string, text: string, images: readonly TelegramImage[], entities: readonly MarkEntity[] = []): Promise<TelegramImageSend> {
  const caption: Record<string, string> = text === '' ? {} : { caption: text };
  // Bold and italic of a caption: a JSON field beside a single file, a list inside an album's first item.
  const marks = text === '' || entities.length === 0 ? {} : { caption_entities: entities };
  const name = (at: number) => `image${at}`;
  const files = images.map((image, at) => ({ name: name(at), filename: imageFilename(at, image.contentType), contentType: image.contentType, bytes: image.bytes }));
  if (images.length === 1) {
    const method = images[0]!.contentType === 'image/gif' ? 'sendAnimation' : 'sendPhoto';
    const field = method === 'sendAnimation' ? 'animation' : 'photo';
    const fields = { chat_id: chatId, [field]: `attach://${name(0)}`, ...caption, ...('caption_entities' in marks ? { caption_entities: JSON.stringify(marks.caption_entities) } : {}) };
    return { method, messageCount: 1, ...(await multipart(fields, files)) };
  }
  const media = images.map((_, at) => ({ type: 'photo', media: `attach://${name(at)}`, ...(at === 0 ? { ...caption, ...marks } : {}) }));
  return { method: 'sendMediaGroup', messageCount: images.length, ...(await multipart({ chat_id: chatId, media: JSON.stringify(media) }, files)) };
}

export function telegramConnector(config: TelegramConfig = TELEGRAM_DEFAULTS): Connector {
  const method = (token: string, name: string) => `${config.apiUrl}/bot${token}/${name}`;

  /**
   * One call to the Bot API, with a JSON body or a multipart one (`{ bytes, contentType }`). Throws `HttpFailure` with
   * the token taken out of its words.
   */
  async function call(ctx: BaseContext, token: string, name: string, json: unknown, timeoutMs = CALL_TIMEOUT_MS, signal?: AbortSignal, maxBytes = 200_000, form?: { bytes: Uint8Array; contentType: string }): Promise<HttpAnswer> {
    try {
      const body = form ? { bytes: form.bytes, headers: { 'content-type': form.contentType } } : { json };
      return await ctx.http.request({ method: 'POST', url: method(token, name), ...body, timeoutMs, maxBytes, ...(signal ? { signal } : {}) });
    } catch (error) {
      if (error instanceof HttpFailure) throw new HttpFailure(error.sent, hide(error.message));
      throw new Error(hide(error instanceof Error ? error.message : String(error)));
    }
  }

  async function result<T>(ctx: BaseContext, token: string, name: string, json: unknown): Promise<{ answer: HttpAnswer; value: T | undefined }> {
    const answer = await call(ctx, token, name, json);
    const body = read(answer);
    return { answer, value: answer.status === 200 && body.ok === true ? (body.result as T) : undefined };
  }

  type Chat = { id: number; type: 'channel' | 'supergroup' | 'group'; title?: unknown; username?: unknown; permissions?: { can_send_messages?: unknown } };

  /**
   * The chat as Telegram has it, by `@name` or id. A group that became a supergroup answers its new id
   * (`migrate_to_chat_id`), which is read once in its place: `movedFrom` is then the id asked about. Throws
   * `ConnectRefused`.
   */
  async function chatFor(ctx: BaseContext, token: string, chatRef: string): Promise<{ chat: Chat; movedFrom?: string }> {
    let chat = await result<Partial<Chat>>(ctx, token, 'getChat', { chat_id: chatRef });
    let movedFrom: string | undefined;
    const movedTo = chat.value ? undefined : movedChatId(chat.answer, chatRef);
    if (movedTo !== undefined) {
      movedFrom = chatRef;
      chat = await result<Partial<Chat>>(ctx, token, 'getChat', { chat_id: movedTo });
    }
    if (chat.answer.status === 429) throw limited(chat.answer);
    // The token stopped working between the two calls (replaced in BotFather): said as the token, not the chat.
    if (chat.answer.status === 401 || chat.answer.status === 404) throw new ConnectRefused('bot_token_refused', detail(chat.answer));
    if (chat.answer.status >= 500) throw new ConnectRefused('network_unreachable', detail(chat.answer));
    if (!chat.value || typeof chat.value.id !== 'number') throw new ConnectRefused('chat_not_found', detail(chat.answer));
    const type = String(chat.value.type);
    if (type !== 'channel' && type !== 'supergroup' && type !== 'group') throw new ConnectRefused('chat_not_found', `a ${type} chat`);
    return { chat: { ...chat.value, id: chat.value.id, type }, ...(movedFrom ? { movedFrom } : {}) };
  }

  /** Whether the bot may post in the chat: an admin with "Post messages" in a channel; in a group, any member the group lets send. */
  async function accessIn(ctx: BaseContext, token: string, chat: Chat, botId: number): Promise<{ mayPost: boolean; postingConfirmed: boolean; status: string }> {
    const member = await result<{ status?: unknown; can_post_messages?: unknown; can_send_messages?: unknown }>(ctx, token, 'getChatMember', { chat_id: chat.id, user_id: botId });
    if (member.answer.status >= 500) throw new ConnectRefused('network_unreachable', detail(member.answer));
    if (member.answer.status === 429) throw limited(member.answer);
    if (member.answer.status === 401 || member.answer.status === 404) throw new ConnectRefused('bot_token_refused', detail(member.answer));
    const status = String(member.value?.status ?? '');
    // In a group, a plain member may send only where the group lets its members send (its `permissions`).
    const membersMaySend = chat.permissions?.can_send_messages !== false;
    const mayPost =
      chat.type === 'channel'
        ? status === 'administrator' && member.value?.can_post_messages === true
        : status === 'administrator' || status === 'creator' || (status === 'member' && membersMaySend) || (status === 'restricted' && member.value?.can_send_messages === true);
    // Keep accepting existing group connections when Telegram omits the default rights, while recording
    // a confirmation only when it explicitly allows a plain member to send.
    const postingConfirmed = mayPost && (status !== 'member' || chat.permissions?.can_send_messages === true);
    return { mayPost, postingConfirmed, status };
  }

  return {
    network: 'telegram',
    rules: TELEGRAM_RULES,
    // Telegram takes no key of ours; this one only names the post in Builtiz's own records.
    newPostKey: () => randomUUID(),

    /**
     * `password` is the bot's token; `handle` the channel or group: `@name` for a public one, or its id. Checks that
     * the token is a bot's, that the chat exists, and that the bot may post there.
     */
    async connect(input, ctx) {
      const token = input.password.trim();
      if (!TOKEN.test(token)) throw new ConnectRefused('bot_token_refused', 'not the shape of a bot token');
      // The same reader as the web app's form. An invite link names no chat a bot can find.
      const typed = readChat(input.handle);
      if (!typed.ok) throw new ConnectRefused('chat_shape', `not a username or a chat id (${typed.problem})`);
      try {
        const me = await result<{ id?: unknown; is_bot?: unknown; first_name?: unknown }>(ctx, token, 'getMe', {});
        if (me.answer.status === 401 || me.answer.status === 404) throw new ConnectRefused('bot_token_refused', detail(me.answer));
        if (me.answer.status === 429) throw limited(me.answer);
        if (!me.value || typeof me.value.id !== 'number' || me.value.is_bot !== true) throw new ConnectRefused('network_unreachable', detail(me.answer));
        const botId = me.value.id;
        const botName = typeof me.value.first_name === 'string' ? Array.from(me.value.first_name.trim()).slice(0, 100).join('') : '';

        const { chat, movedFrom } = await chatFor(ctx, token, typed.chat);
        const type = chat.type;
        const access = await accessIn(ctx, token, chat, botId);
        if (!access.mayPost) throw new ConnectRefused('bot_cannot_post', `the bot is ${access.status || 'not a member'}`);

        const username = typeof chat.username === 'string' && USERNAME.test(chat.username) ? chat.username : '';
        const title = typeof chat.title === 'string' ? Array.from(chat.title.trim()).slice(0, 100).join('') : '';
        const account: NetworkAccount = {
          networkAccountId: String(chat.id),
          // A public chat by its @name, kept without the @ as every network's handle is; a private one has no @name
          // and is named by its title, as LinkedIn's accounts are by their name.
          handle: username,
          name: title || String(chat.id),
          serverUrl: config.apiUrl,
          // In a group the bot is the sender; in a channel, the channel is.
          senderName: type === 'channel' ? null : botName || null,
        };
        return {
          account,
          verifiedCapabilities: access.postingConfirmed ? ['publish'] : undefined,
          secrets: { botToken: token },
          signInEndsAt: null,
          ...(movedFrom ? { movedFrom } : {}),
        };
      } catch (error) {
        if (error instanceof HttpFailure) throw new ConnectRefused('network_unreachable', error.message);
        throw error;
      }
    },

    /**
     * The channels and groups the bot was made a member or admin of lately, newest first, read from up to 100 of its
     * pending updates (kept 24 hours) without an offset, so none is marked as read. A channel is also listed from a
     * post in it (`channel_post`, `edited_channel_post`), which a bot receives only as the channel's admin: a bot
     * added more than a day ago is found once someone posts there. Connect checks the bot's rights either way. A
     * chat named by any `my_chat_member` change is decided by those changes alone, the last one winning, whatever
     * posts come before or after it: a bot that was removed stays unlisted. No `allowed_updates` is sent, so the bot's
     * own setting is kept: a bot told elsewhere to receive only some kinds may receive no `channel_post`. Telegram answers the oldest first
     * ("updates starting with the earliest unconfirmed update are returned"), so a bot with many pending updates, in a
     * busy group, may not list a chat it joined later. Not documented, to confirm in the live check: that another app
     * long-polling the same bot has its read cut short. Either way
     * the screen offers typing the @name, and asks for a bot made only for Builtiz. Updates of any other kind are read
     * and dropped, never kept.
     */
    async findChats(secret, ctx): Promise<FoundChat[]> {
      const token = secret.trim();
      if (!TOKEN.test(token)) throw new ConnectRefused('bot_token_refused', 'not the shape of a bot token');
      let answer: HttpAnswer;
      try {
        // 100 updates may hold long messages: a larger answer than any other call reads.
        answer = await call(ctx, token, 'getUpdates', { limit: 100, timeout: 0 }, CALL_TIMEOUT_MS, undefined, 5_000_000);
      } catch (error) {
        if (error instanceof HttpFailure) throw new ConnectRefused('network_unreachable', error.message);
        throw error;
      }
      if (answer.status === 401 || answer.status === 404) throw new ConnectRefused('bot_token_refused', detail(answer));
      // 409: a webhook is set, so getUpdates is refused ("mutually exclusive").
      if (answer.status === 409) throw new ConnectRefused('bot_in_use', detail(answer));
      if (answer.status === 429) throw limited(answer);
      const body = read(answer);
      if (answer.status !== 200 || body.ok !== true || !Array.isArray(body.result)) throw new ConnectRefused('network_unreachable', detail(answer));
      const chats = new Map<string, FoundChat | null>();
      /** Chats a `my_chat_member` change named: only those changes decide them. */
      const decided = new Set<string>();
      const listed = (chat: Record<string, unknown>, type: string): FoundChat => {
        const id = String(chat.id);
        const title = typeof chat.title === 'string' ? Array.from(chat.title.trim()).slice(0, 100).join('') : '';
        const username = typeof chat.username === 'string' && USERNAME.test(chat.username) ? chat.username : null;
        return { id, title: title || id, username, kind: type === 'channel' ? 'channel' : 'group' };
      };
      type Update = {
        my_chat_member?: { chat?: Record<string, unknown>; new_chat_member?: { status?: unknown; can_send_messages?: unknown } };
        channel_post?: { chat?: Record<string, unknown> };
        edited_channel_post?: { chat?: Record<string, unknown> };
      };
      for (const update of body.result as Update[]) {
        const change = update.my_chat_member;
        if (!change) {
          // A post in a channel: the bot is its admin. Listed unless a member change names that chat (read before or
          // after this post: a later change takes the chat out of the list again, below).
          const chat = (update.channel_post ?? update.edited_channel_post)?.chat;
          if (!chat || typeof chat.id !== 'number' || chat.type !== 'channel') continue;
          const id = String(chat.id);
          if (decided.has(id)) continue;
          chats.delete(id);
          chats.set(id, listed(chat, 'channel'));
          continue;
        }
        const chat = change.chat;
        if (!chat || typeof chat.id !== 'number') continue;
        const type = String(chat.type);
        if (type !== 'channel' && type !== 'supergroup' && type !== 'group') continue;
        const id = String(chat.id);
        decided.add(id);
        chats.delete(id);
        const status = String(change.new_chat_member?.status ?? '');
        // The last change wins: a bot added and then removed is not listed. A restricted bot is listed if it may send.
        if (status !== 'administrator' && status !== 'member' && !(status === 'restricted' && change.new_chat_member?.can_send_messages === true)) {
          chats.set(id, null);
          continue;
        }
        chats.set(id, listed(chat, type));
      }
      return [...chats.values()].filter((chat): chat is FoundChat => chat !== null).reverse();
    },

    /**
     * After a send answered that the group became a supergroup: whether the bot may post under the new id. Reads the
     * chat and the bot's place in it, as connect does; posts nothing. A refusal is a "no"; anything Telegram could
     * not answer throws, so the post is tried again later.
     */
    async canPostIn(ctx, networkAccountId) {
      const token = ctx.secrets.botToken ?? '';
      // A bot's id is the number its token starts with.
      const botId = Number(token.split(':')[0]);
      if (!TOKEN.test(token) || !Number.isSafeInteger(botId)) return false;
      try {
        const { chat, movedFrom } = await chatFor(ctx, token, networkAccountId);
        // Moved again on the way: the next send says so, and is followed then.
        if (movedFrom) return false;
        return (await accessIn(ctx, token, chat, botId)).mayPost;
      } catch (error) {
        if (error instanceof ConnectRefused && (error.problem === 'chat_not_found' || error.problem === 'bot_token_refused')) return false;
        throw new Error(`the moved chat could not be checked: ${hide(error instanceof Error ? error.message : String(error))}`);
      }
    },

    async confirmProfile(ctx) {
      const { networkAccountId, handle } = ctx.account;
      const chatId = Number(networkAccountId);
      const token = ctx.secrets.botToken ?? '';
      if (!TOKEN.test(token) || !USERNAME.test(handle) || !Number.isSafeInteger(chatId) ||
        chatId >= 0 || String(chatId) !== networkAccountId) return false;

      // A migration result cannot confirm this row. Read its exact numeric id once without following it.
      const { value } = await result<Partial<Chat>>(ctx, token, 'getChat', { chat_id: chatId });
      return value?.id === chatId && (value.type === 'channel' || value.type === 'supergroup' || value.type === 'group') &&
        typeof value.username === 'string' && USERNAME.test(value.username) && value.username.toLowerCase() === handle.toLowerCase();
    },

    // A bot token never ends on its own.
    needsRefresh: () => false,

    /** Checks the token still works (after a refused send). A 401 or 404 means it was replaced or the bot deleted. */
    async refresh(_account, secrets, ctx) {
      const answer = await call(ctx, secrets.botToken ?? '', 'getMe', {});
      if (answer.status === 401 || answer.status === 404) throw new SignInEnded('needs_reconnecting', detail(answer));
      if (answer.status !== 200 || read(answer).ok !== true) throw new Error(`check ${detail(answer)}`);
      return { botToken: secrets.botToken ?? '' };
    },

    // Builtiz cannot end a bot's token: the person replaces it in BotFather. Disconnect deletes it on our side.
    signOut: async () => undefined,

    /**
     * The words, and the images as the engine read and fitted them. Telegram takes the files inside the send, so
     * nothing is uploaded here: every check Telegram would make after the arm that Builtiz can make is made now.
     * Formatted words go without their marks, with bold and italic as entities; any other words exactly as typed.
     */
    async prepare(ctx, content) {
      const formatted = content.formatted === true;
      const media = content.media ?? [];
      const { text, entities } = telegramEntities(content.text, formatted);
      if (media.length === 0) {
        if (overLimit('telegram', content.text, null, formatted) > 0) return { kind: 'rejected', problem: 'too_long', detail: 'over the length Telegram takes' };
        if (content.text.trim() === '') return { kind: 'rejected', problem: 'refused', detail: 'no words' };
        return { prepared: entities.length > 0 ? { text, entities } : { text } };
      }
      // With images the words are a caption, which Telegram takes up to 1,024 long; a post of images alone has none.
      if (telegramCount(text) > TELEGRAM_CAPTION_MAX) return { kind: 'rejected', problem: 'too_long', detail: 'over the length of a Telegram caption' };
      if (media.length > 1 && media.some((image) => image.contentType === 'image/gif')) return { kind: 'rejected', problem: 'image_refused', detail: 'a GIF goes alone on Telegram' };
      const images: TelegramImage[] = [];
      for (const [at, image] of media.entries()) {
        // Files go inside the send: an image comes as its bytes, never as an upload kept from an earlier try.
        if (!image.bytes) return { kind: 'not_sent', detail: `image ${at + 1} came without its bytes` };
        const ratio = Math.max(image.width, image.height) / Math.max(1, Math.min(image.width, image.height));
        if (image.contentType !== 'image/gif' && ratio > TELEGRAM_PHOTO_MAX_RATIO) return { kind: 'rejected', problem: 'image_refused', detail: `image ${at + 1} is ${image.width} by ${image.height}, longer than Telegram's ratio of 20` };
        images.push({ bytes: image.bytes, contentType: image.contentType });
      }
      // The one body the send carries, built now, before the arm: the images themselves are not kept beside it.
      const send = await imageSend(ctx.account.networkAccountId, text, images, entities);
      return { prepared: { text, send } };
    },

    async publish(ctx: CallContext, prepared, _postKey, signal): Promise<Outcome> {
      let answer: HttpAnswer;
      const send = prepared.send as Awaited<ReturnType<typeof imageSend>> | undefined;
      try {
        if (send) {
          const timeoutMs = SEND_TIMEOUT_MS + Math.ceil(send.bytes.length * SEND_MS_PER_BYTE);
          // An album's answer holds every message it sent: more to read than a text's.
          answer = await call(ctx, ctx.secrets.botToken ?? '', send.method, undefined, timeoutMs, signal, 1_000_000, send);
        } else {
          // Plain text: never `parse_mode`, so nothing needs escaping, and Telegram makes links and the preview itself.
          // Bold and italic, where the person used them, go as `entities` beside the words.
          const entities = Array.isArray(prepared.entities) && prepared.entities.length > 0 ? { entities: prepared.entities } : {};
          answer = await call(ctx, ctx.secrets.botToken ?? '', 'sendMessage', { chat_id: ctx.account.networkAccountId, text: prepared.text, ...entities }, SEND_TIMEOUT_MS, signal);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return error instanceof HttpFailure && !error.sent ? { kind: 'not_sent', detail: message } : { kind: 'unknown', detail: message };
      }
      return classifyTelegramSend(answer, ctx.account, ctx.now(), send);
    },

    /** Used by the live check only. `keyOrId` is the post's id as Builtiz keeps it: `<chat>:<message>`. */
    async deletePost(ctx, keyOrId) {
      const messageId = Number(keyOrId.split(':').pop());
      const answer = await call(ctx, ctx.secrets.botToken ?? '', 'deleteMessage', { chat_id: ctx.account.networkAccountId, message_id: messageId });
      if (answer.status !== 200 || read(answer).ok !== true) throw new Error(`delete ${detail(answer)}`);
    },

    // No method reads a channel's posts or a post by its id: only the person can say.
    findPost: async () => 'cannot_check',
  };
}
