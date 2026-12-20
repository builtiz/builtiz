import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A stand-in for Telegram's Bot API, for tests and local demos, in the shapes read from the Bot API reference
 * (version 10.5) on 8 Dec 2026. Calls arrive as `POST /bot<token>/<method>` with a JSON body, and every answer is
 * `{ ok, result }` or `{ ok: false, error_code, description, parameters? }`. It keeps a ledger of every message it
 * stored, so a test counts what "Telegram" really has. It is never used in production.
 *
 * What it does as Telegram does: `getMe`, `getChat` (by `@username` or id; a public chat answers by its @name even
 * to a bot that is not in it, whose `getChatMember` is then `left`), `getChatMember` (a channel needs an admin with
 * `can_post_messages`), `sendMessage` (1 to 4,096 UTF-16 units, no key, message ids counting up per chat),
 * `deleteMessage`, and `getUpdates` (oldest first, at most `limit`, 1 to 100, default 100; an `offset` takes away the
 * updates before it; `allowed_updates` is kept as the bot's setting until a later call names others, and an empty
 * list means every kind). A group that became a supergroup (`upgrade`) answers its old id with 400 and
 * `parameters.migrate_to_chat_id`, for getChat and sendMessage alike. The words of its errors are the ones libraries
 * quote; Telegram does not document them.
 *
 * Images (read 14 Dec 2026, Bot API 10.5): `sendPhoto` (one photo, caption 0 to 1,024), `sendAnimation` (one GIF) and
 * `sendMediaGroup` (2 to 10 photos, each item's `media` an `attach://<name>` part of a multipart body; no animation in
 * an album; one message per item, answered as an array), each a send like sendMessage. A photo over 10 MB is refused as
 * Telegram's front refuses it (413); its shape is not checked here: `photo_invalid` plays that refusal.
 *
 * Faults, scripted with `next` for the following sends (any of them): `lost_reply` (stored, then the connection is
 * cut), `error_after` (stored, then 500), `error_unsent` (500, nothing stored), `limited` (429 with `retry_after`),
 * `refused` (400), `kicked` (403, the bot was removed: nothing stored), `expired` (401 once, then the token works:
 * the shared suite's "the pass ended"), `photo_too_big` (413, an image refused: nothing stored), `photo_invalid` (400 PHOTO_INVALID_DIMENSIONS, Telegram's answer
 * for a photo of a shape it will not take: nothing stored).
 */

export type TelegramSendStep = 'ok' | 'lost_reply' | 'error_after' | 'error_unsent' | 'limited' | 'refused' | 'kicked' | 'expired' | 'photo_too_big' | 'photo_invalid';

/** One file a send carried, as the stand-in received it. */
export interface TelegramStandInFile {
  contentType: string;
  bytes: number;
  kind: 'photo' | 'animation';
}

export interface TelegramStandInMessage {
  chatId: number;
  messageId: number;
  botId: number;
  /** The words: a text message's, or a photo's caption ('' when it has none). */
  text: string;
  /** Bold and italic as sent (`entities`), when any were. */
  entities?: Array<{ type: string; offset: number; length: number }>;
  /** Set only if a sender used `parse_mode`; Builtiz never does. */
  parseMode?: string;
  at: Date;
  deleted: boolean;
  /** The photo or GIF of the message, when it has one. */
  file?: TelegramStandInFile;
  /** The album the message is part of, as Telegram names it (`media_group_id`). */
  mediaGroupId?: string;
}

export interface TelegramStandInBot {
  id: number;
  username: string;
  token: string;
}

export interface TelegramStandInChat {
  id: number;
  type: 'channel' | 'supergroup' | 'group';
  title: string;
  username: string | null;
  /** A group's own rule for its members. Null leaves the field out of the reply. */
  membersMaySend?: boolean | null;
}

export interface TelegramStandIn {
  url: string;
  messages: TelegramStandInMessage[];
  /** How many sends arrived: sendMessage, sendPhoto, sendAnimation and sendMediaGroup, each one. */
  sends: number;
  /** How many getMe calls arrived. */
  checks: number;
  addBot(username: string): TelegramStandInBot;
  addChat(chat: Omit<TelegramStandInChat, 'id'> & { id?: number }): TelegramStandInChat;
  /** Makes the bot an admin of the chat; `canPost: false` leaves "Post messages" off. Adds a `my_chat_member` update. */
  addAdmin(bot: TelegramStandInBot, chat: TelegramStandInChat, options?: { canPost?: boolean }): void;
  /** Makes the bot a plain member of a group. */
  addMember(bot: TelegramStandInBot, chat: TelegramStandInChat): void;
  /** Takes the bot out of the chat. */
  remove(bot: TelegramStandInBot, chat: TelegramStandInChat): void;
  /** A message in a chat the bot is in, as an update of another kind (`message`), so a busy group fills the bot's updates. */
  addMessageUpdate(bot: TelegramStandInBot, chat: TelegramStandInChat, text: string): void;
  /** A post in a channel, as the update (`channel_post`) Telegram sends the channel's admin bots. */
  addChannelPost(bot: TelegramStandInBot, chat: TelegramStandInChat, text: string): void;
  /** Telegram keeps updates 24 hours: takes away every update the bot has, as a day passing would. */
  forgetUpdates(bot: TelegramStandInBot): void;
  /**
   * A group becomes a supergroup with a new id: the old id answers 400 with `migrate_to_chat_id`. The bot keeps its
   * place unless `keepBot` is false. Answers the new supergroup.
   */
  upgrade(chat: TelegramStandInChat, options?: { keepBot?: boolean }): TelegramStandInChat;
  /** The kinds of update the bot last asked for (`allowed_updates`), or undefined when it never said. */
  allowedUpdates(bot: TelegramStandInBot): string[] | undefined;
  /** The bot's updates go to a webhook elsewhere: getUpdates answers 409, as Telegram does. */
  setWebhook(bot: TelegramStandInBot): void;
  /** BotFather's `/token`: a new token, and the old one stops working; answers the new one. */
  replaceToken(bot: TelegramStandInBot): string;
  next(...steps: TelegramSendStep[]): void;
  /** Live messages in a chat, with these words when given. */
  messagesIn(chatId: number, text?: string): number;
  close(): Promise<void>;
}

/** A file part of a multipart call, by its field name. */
type Parts = Map<string, { contentType: string; bytes: number }>;

/** A call's fields (JSON, or the text fields of a multipart body) and its file parts. */
const read = (request: IncomingMessage): Promise<{ body: Record<string, unknown>; files: Parts }> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on('data', (part: Buffer) => chunks.push(part));
    request.on('end', () => {
      void (async () => {
        const raw = Buffer.concat(chunks);
        const type = request.headers['content-type'] ?? '';
        const files: Parts = new Map();
        if (!type.startsWith('multipart/form-data')) return { body: raw.length ? (JSON.parse(raw.toString('utf8')) as Record<string, unknown>) : {}, files };
        const form = await new Response(raw, { headers: { 'content-type': type } }).formData();
        const body: Record<string, unknown> = {};
        form.forEach((value, name) => {
          if (typeof value === 'string') body[name] = value;
          else files.set(name, { contentType: value.type, bytes: value.size });
        });
        return { body, files };
      })().then(resolve, reject);
    });
    request.on('error', reject);
  });

/** Telegram's limit for an uploaded photo: "The photo must be at most 10 MB in size." */
const PHOTO_MAX_BYTES = 10 * 1024 * 1024;

/** A file over Telegram's size: answered 413, as Telegram's front answers a body it will not take. */
const TOO_BIG = 'too big';

/** The methods that post a message. */
const SENDS = new Set(['sendMessage', 'sendPhoto', 'sendAnimation', 'sendMediaGroup']);

/**
 * What one send would store, a message per item, or Telegram's words for why it is refused. A file is a multipart part
 * named by the field itself (`photo`, `animation`) or by `attach://<name>` in an album item.
 */
/** Bold and italic as sent: Telegram checks each lies inside the words, counted in UTF-16 units. `null` when one does not. */
function readEntities(value: unknown, text: string): TelegramStandInMessage['entities'] | null | undefined {
  if (value === undefined) return undefined;
  let list: unknown = value;
  if (typeof value === 'string') {
    try {
      list = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(list)) return null;
  const entities = list as Array<{ type?: unknown; offset?: unknown; length?: unknown }>;
  const bad = entities.some((e) => typeof e.type !== 'string' || typeof e.offset !== 'number' || typeof e.length !== 'number' || e.offset < 0 || e.length < 1 || e.offset + e.length > text.length);
  return bad ? null : (list as NonNullable<TelegramStandInMessage['entities']>);
}

type SendItem = { text: string; file?: TelegramStandInFile; entities?: NonNullable<TelegramStandInMessage['entities']> };

function sendItems(name: string, body: Record<string, unknown>, files: Parts): SendItem[] | string {
  const photo = (ref: unknown, kind: TelegramStandInFile['kind']): TelegramStandInFile | string => {
    const part = typeof ref === 'string' && ref.startsWith('attach://') ? files.get(ref.slice('attach://'.length)) : undefined;
    if (!part) return 'wrong file identifier/HTTP URL specified';
    if (kind === 'photo' && part.bytes > PHOTO_MAX_BYTES) return TOO_BIG;
    return { contentType: part.contentType, bytes: part.bytes, kind };
  };
  const caption = (value: unknown) => {
    const text = typeof value === 'string' ? value : '';
    return text.length > 1024 ? null : text;
  };
  if (name === 'sendMessage') {
    const text = String(body.text ?? '');
    if (text.trim() === '') return 'message text is empty';
    if (text.length > 4096) return 'message is too long';
    const entities = readEntities(body.entities, text);
    if (entities === null) return "can't parse entities";
    return [{ text, ...(entities ? { entities } : {}) }];
  }
  if (name === 'sendPhoto' || name === 'sendAnimation') {
    const kind = name === 'sendPhoto' ? 'photo' : 'animation';
    // A file sent as its own part, named by the field: `photo=@file`.
    const field = files.has(kind) ? `attach://${kind}` : body[kind];
    const file = photo(field, kind);
    if (typeof file === 'string') return file;
    const text = caption(body.caption);
    if (text === null) return 'message caption is too long';
    const entities = readEntities(body.caption_entities, text);
    if (entities === null) return "can't parse entities";
    return [{ text, file, ...(entities ? { entities } : {}) }];
  }
  let media: unknown;
  try {
    media = JSON.parse(String(body.media ?? ''));
  } catch {
    return 'can\'t parse media JSON object';
  }
  if (!Array.isArray(media) || media.length < 2 || media.length > 10) return 'wrong number of media in the album';
  const items: SendItem[] = [];
  for (const item of media as Array<Record<string, unknown>>) {
    if (item.type !== 'photo') return 'wrong media type in the album';
    const file = photo(item.media, 'photo');
    if (typeof file === 'string') return file;
    const text = caption(item.caption);
    if (text === null) return 'message caption is too long';
    const entities = readEntities(item.caption_entities, text);
    if (entities === null) return "can't parse entities";
    items.push({ text, file, ...(entities ? { entities } : {}) });
  }
  return items;
}

const send = (response: ServerResponse, status: number, value: unknown) => {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(value));
};
const ok = (response: ServerResponse, result: unknown) => send(response, 200, { ok: true, result });
const fail = (response: ServerResponse, status: number, description: string, parameters?: Record<string, unknown>) =>
  send(response, status, { ok: false, error_code: status, description, ...(parameters ? { parameters } : {}) });

/** Starts the stand-in on this machine. `port` 0 takes any free port. */
export async function startTelegramStandIn(options: { port?: number } = {}): Promise<TelegramStandIn> {
  const bots = new Map<string, TelegramStandInBot>();
  const chats = new Map<number, TelegramStandInChat>();
  const admins = new Map<string, { canPost: boolean; member?: boolean }>();
  const updates = new Map<number, Array<{ update_id: number; my_chat_member?: unknown; message?: unknown; channel_post?: unknown }>>();
  const allowed = new Map<number, string[]>();
  /** Old group id → its supergroup's id. */
  const migrated = new Map<number, number>();
  const lastId = new Map<number, number>();
  const webhooks = new Set<number>();
  const script: TelegramSendStep[] = [];
  let nextBot = 7_000_000_000;
  let nextChat = 1_000_000_000;
  let nextUpdate = 500_000;
  const memberKey = (botId: number, chatId: number) => `${botId}/${chatId}`;

  const stand: TelegramStandIn = {
    url: '',
    messages: [],
    sends: 0,
    checks: 0,
    addBot(username) {
      nextBot += 1;
      const bot = { id: nextBot, username, token: `${nextBot}:${randomBytes(26).toString('base64url')}` };
      bots.set(bot.token, bot);
      return bot;
    },
    addChat(chat) {
      nextChat += 1;
      const id = chat.id ?? (chat.type === 'group' ? -nextChat : Number(`-100${nextChat}`));
      const made = { ...chat, id };
      chats.set(id, made);
      return made;
    },
    addAdmin(bot, chat, opts = {}) {
      admins.set(memberKey(bot.id, chat.id), { canPost: opts.canPost ?? true });
      memberUpdate(bot, chat, 'administrator');
    },
    addMember(bot, chat) {
      admins.set(memberKey(bot.id, chat.id), { canPost: chat.membersMaySend !== false, member: true });
      memberUpdate(bot, chat, 'member');
    },
    remove(bot, chat) {
      admins.delete(memberKey(bot.id, chat.id));
      memberUpdate(bot, chat, 'left');
    },
    addMessageUpdate(bot, chat, text) {
      nextUpdate += 1;
      const list = updates.get(bot.id) ?? [];
      list.push({ update_id: nextUpdate, message: { message_id: nextUpdate, chat: chatJson(chat), date: Math.floor(Date.now() / 1000), text } });
      updates.set(bot.id, list);
    },
    addChannelPost(bot, chat, text) {
      if (chat.type !== 'channel') throw new Error('only a channel has channel posts');
      nextUpdate += 1;
      const list = updates.get(bot.id) ?? [];
      list.push({ update_id: nextUpdate, channel_post: { message_id: nextUpdate, sender_chat: chatJson(chat), chat: chatJson(chat), date: Math.floor(Date.now() / 1000), text } });
      updates.set(bot.id, list);
    },
    forgetUpdates(bot) {
      updates.delete(bot.id);
    },
    upgrade(chat, opts = {}) {
      if (chat.type !== 'group') throw new Error('only a group becomes a supergroup');
      nextChat += 1;
      const made: TelegramStandInChat = { ...chat, type: 'supergroup', id: Number(`-100${nextChat}`) };
      chats.delete(chat.id);
      chats.set(made.id, made);
      migrated.set(chat.id, made.id);
      for (const [key, value] of [...admins]) {
        const [botId, chatId] = key.split('/');
        if (Number(chatId) !== chat.id) continue;
        admins.delete(key);
        if (opts.keepBot !== false) admins.set(memberKey(Number(botId), made.id), value);
      }
      return made;
    },
    allowedUpdates(bot) {
      return allowed.get(bot.id);
    },
    setWebhook(bot) {
      webhooks.add(bot.id);
    },
    replaceToken(bot) {
      bots.delete(bot.token);
      bot.token = `${bot.id}:${randomBytes(26).toString('base64url')}`;
      bots.set(bot.token, bot);
      return bot.token;
    },
    next(...steps) {
      script.push(...steps);
    },
    messagesIn(chatId, text) {
      return stand.messages.filter((message) => message.chatId === chatId && !message.deleted && (text === undefined || message.text === text)).length;
    },
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };

  const memberUpdate = (bot: TelegramStandInBot, chat: TelegramStandInChat, status: string) => {
    nextUpdate += 1;
    const list = updates.get(bot.id) ?? [];
    list.push({ update_id: nextUpdate, my_chat_member: { chat: chatJson(chat), from: { id: 42, is_bot: false, first_name: 'Sam' }, date: Math.floor(Date.now() / 1000), new_chat_member: { status, user: { id: bot.id, is_bot: true } } } });
    updates.set(bot.id, list);
  };
  const chatJson = (chat: TelegramStandInChat) => ({ id: chat.id, type: chat.type, title: chat.title, ...(chat.username ? { username: chat.username } : {}) });
  const chatFull = (chat: TelegramStandInChat) => ({ ...chatJson(chat), ...(chat.type !== 'channel' ? { permissions: chat.membersMaySend === null ? {} : { can_send_messages: chat.membersMaySend !== false } } : {}) });
  const chatOf = (ref: unknown): TelegramStandInChat | undefined => {
    if (typeof ref === 'string' && ref.startsWith('@')) return [...chats.values()].find((chat) => chat.username?.toLowerCase() === ref.slice(1).toLowerCase());
    return chats.get(Number(ref));
  };

  const server: Server = createServer((request, response) => {
    void (async () => {
      const match = /^\/bot([^/]+)\/(\w+)$/.exec(request.url ?? '');
      if (!match) return fail(response, 404, 'Not Found');
      const { body, files } = await read(request);
      const bot = bots.get(decodeURIComponent(match[1]!));
      // Telegram answers an unknown token with 401, a token not shaped like one with 404.
      if (!bot) return /^\d+:/.test(decodeURIComponent(match[1]!)) ? fail(response, 401, 'Unauthorized') : fail(response, 404, 'Not Found');
      const name = match[2]!;
      if (name === 'getMe') {
        stand.checks += 1;
        return ok(response, { id: bot.id, is_bot: true, first_name: bot.username, username: bot.username });
      }
      if (name === 'getUpdates') {
        if (webhooks.has(bot.id)) return fail(response, 409, "Conflict: can't use getUpdates method while webhook is active; use deleteWebhook to delete the webhook first");
        // Kept as the bot's setting, as Telegram keeps it: a call that names none uses the last one named.
        if (Array.isArray(body.allowed_updates)) allowed.set(bot.id, body.allowed_updates.map(String));
        const kinds = allowed.get(bot.id) ?? [];
        // An offset confirms every update before it: they are taken away for good.
        const offset = Number(body.offset);
        let list = updates.get(bot.id) ?? [];
        if (Number.isInteger(offset) && offset > 0) {
          list = list.filter((update) => update.update_id >= offset);
          updates.set(bot.id, list);
        }
        const limit = body.limit === undefined ? 100 : Math.min(Math.max(Number(body.limit) || 100, 1), 100);
        const wanted = list.filter((update) => kinds.length === 0 || kinds.some((kind) => kind in update));
        return ok(response, [...wanted].sort((a, b) => a.update_id - b.update_id).slice(0, limit));
      }
      const moved = migrated.get(Number(body.chat_id));
      const sending = SENDS.has(name);
      if (moved !== undefined && (name === 'getChat' || sending || name === 'getChatMember')) {
        if (sending) stand.sends += 1;
        return fail(response, 400, 'Bad Request: group chat was upgraded to a supergroup chat', { migrate_to_chat_id: moved });
      }
      const chat = chatOf(body.chat_id);
      const member = chat ? admins.get(memberKey(bot.id, chat.id)) : undefined;
      // A public chat answers getChat by its @name to any bot, and getChatMember says the bot has left it.
      const publicByName = chat !== undefined && chat.username !== null && typeof body.chat_id === 'string' && body.chat_id.startsWith('@');
      if (chat && !member && publicByName && name === 'getChat') return ok(response, chatFull(chat));
      if (chat && !member && chat.username !== null && name === 'getChatMember' && Number(body.user_id) === bot.id) return ok(response, { status: 'left', user: { id: bot.id, is_bot: true } });
      if (chat && !member && chat.username !== null && sending) {
        stand.sends += 1;
        return fail(response, 403, `Forbidden: bot is not a member of the ${chat.type === 'channel' ? 'channel' : 'supergroup'} chat`);
      }
      if (!chat || !member) return fail(response, 400, 'Bad Request: chat not found');
      if (name === 'getChat') return ok(response, chatFull(chat));
      if (name === 'getChatMember') {
        if (Number(body.user_id) !== bot.id) return fail(response, 400, 'Bad Request: user not found');
        if (member.member) return ok(response, { status: 'member', user: { id: bot.id, is_bot: true } });
        return ok(response, { status: 'administrator', user: { id: bot.id, is_bot: true }, ...(chat.type === 'channel' ? { can_post_messages: member.canPost } : {}) });
      }
      if (sending) {
        stand.sends += 1;
        const step = script.shift() ?? 'ok';
        if (step === 'expired') return fail(response, 401, 'Unauthorized');
        if (step === 'kicked') return fail(response, 403, 'Forbidden: bot is not a member of the channel chat');
        if (step === 'limited') return fail(response, 429, 'Too Many Requests: retry after 120', { retry_after: 120 });
        if (step === 'refused') return fail(response, 400, 'Bad Request: message text is empty');
        if (step === 'error_unsent') return fail(response, 500, 'Internal Server Error');
        if (step === 'photo_too_big') return fail(response, 413, 'Request Entity Too Large');
        if (step === 'photo_invalid') return fail(response, 400, 'Bad Request: PHOTO_INVALID_DIMENSIONS');
        if (chat.type === 'channel' && !member.canPost) return fail(response, 400, 'Bad Request: need administrator rights in the channel chat');
        if (member.member && !member.canPost) return fail(response, 400, 'Bad Request: not enough rights to send text messages to the chat');
        const items = sendItems(name, body, files);
        if (items === TOO_BIG) return fail(response, 413, 'Request Entity Too Large');
        if (typeof items === 'string') return fail(response, 400, `Bad Request: ${items}`);
        const at = new Date();
        const mediaGroupId = name === 'sendMediaGroup' ? String(Date.now()) + String(stand.sends) : undefined;
        const sent = items.map((item) => {
          const messageId = (lastId.get(chat.id) ?? 0) + 1;
          lastId.set(chat.id, messageId);
          const message: TelegramStandInMessage = { chatId: chat.id, messageId, botId: bot.id, text: item.text, at, deleted: false, ...(item.file ? { file: item.file } : {}), ...(item.entities ? { entities: item.entities } : {}), ...(body.parse_mode !== undefined ? { parseMode: String(body.parse_mode) } : {}), ...(mediaGroupId ? { mediaGroupId } : {}) };
          stand.messages.push(message);
          return message;
        });
        if (step === 'lost_reply') return void request.socket.destroy();
        if (step === 'error_after') return fail(response, 500, 'Internal Server Error');
        const answer = (message: TelegramStandInMessage) => ({
          message_id: message.messageId,
          date: Math.floor(at.getTime() / 1000),
          chat: chatJson(chat),
          ...(message.file ? { [message.file.kind]: message.file.kind === 'photo' ? [{ file_id: `photo-${message.messageId}`, file_unique_id: `unique-photo-${message.messageId}`, width: 90, height: 90 }] : { file_id: `gif-${message.messageId}`, file_unique_id: `unique-gif-${message.messageId}`, width: 90, height: 90, duration: 1 }, ...(message.text ? { caption: message.text } : {}) } : { text: message.text }),
          ...(mediaGroupId ? { media_group_id: mediaGroupId } : {}),
        });
        return ok(response, name === 'sendMediaGroup' ? sent.map(answer) : answer(sent[0]!));
      }
      if (name === 'deleteMessage') {
        const message = stand.messages.find((m) => m.chatId === chat.id && m.messageId === Number(body.message_id) && !m.deleted);
        if (!message) return fail(response, 400, 'Bad Request: message to delete not found');
        message.deleted = true;
        return ok(response, true);
      }
      return fail(response, 404, 'Not Found');
    })().catch(() => fail(response, 500, 'Internal Server Error'));
  });

  await new Promise<void>((resolve) => server.listen(options.port ?? 0, '127.0.0.1', resolve));
  stand.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return stand;
}
