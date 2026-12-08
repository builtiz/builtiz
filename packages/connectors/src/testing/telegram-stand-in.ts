import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A stand-in for Telegram's Bot API, for tests and local demos, in the shapes read from the Bot API reference
 * (version 10.5) on 8 Dec 2026. Calls arrive as `POST /bot<token>/<method>` with a JSON body, and every answer is
 * `{ ok, result }` or `{ ok: false, error_code, description, parameters? }`. It keeps a ledger of every message it
 * stored, so a test counts what "Telegram" really has. It is never used in production.
 *
 * What it does as Telegram does: `getMe`, `getChat` (by `@username` or id), `getChatMember` (a channel needs an
 * admin with `can_post_messages`), `sendMessage` (1 to 4,096 UTF-16 units, no key, message ids counting up per
 * chat), `deleteMessage`, and `getUpdates` (the `my_chat_member` updates of the chats a bot was added to; read
 * without an offset, nothing is taken away). The words of its errors are the ones libraries quote; Telegram does
 * not document them.
 *
 * Faults, scripted with `next` for the following sendMessage calls: `lost_reply` (stored, then the connection is
 * cut), `error_after` (stored, then 500), `error_unsent` (500, nothing stored), `limited` (429 with `retry_after`),
 * `refused` (400), `kicked` (403, the bot was removed: nothing stored), `expired` (401 once, then the token works:
 * the shared suite's "the pass ended").
 */

export type TelegramSendStep = 'ok' | 'lost_reply' | 'error_after' | 'error_unsent' | 'limited' | 'refused' | 'kicked' | 'expired';

export interface TelegramStandInMessage {
  chatId: number;
  messageId: number;
  botId: number;
  text: string;
  at: Date;
  deleted: boolean;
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
  /** A group's own rule for its members: false when only admins may send. */
  membersMaySend?: boolean;
}

export interface TelegramStandIn {
  url: string;
  messages: TelegramStandInMessage[];
  /** How many sendMessage calls arrived. */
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
  /** The bot's updates go to a webhook elsewhere: getUpdates answers 409, as Telegram does. */
  setWebhook(bot: TelegramStandInBot): void;
  /** BotFather's `/token`: a new token, and the old one stops working; answers the new one. */
  replaceToken(bot: TelegramStandInBot): string;
  next(...steps: TelegramSendStep[]): void;
  /** Live messages in a chat, with these words when given. */
  messagesIn(chatId: number, text?: string): number;
  close(): Promise<void>;
}

const read = (request: IncomingMessage): Promise<Record<string, unknown>> =>
  new Promise((resolve, reject) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (part: string) => (body += part));
    request.on('end', () => {
      try {
        resolve(body ? (JSON.parse(body) as Record<string, unknown>) : {});
      } catch (error) {
        reject(error);
      }
    });
    request.on('error', reject);
  });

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
  const updates = new Map<number, Array<{ update_id: number; my_chat_member: unknown }>>();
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
  const chatFull = (chat: TelegramStandInChat) => ({ ...chatJson(chat), ...(chat.type !== 'channel' ? { permissions: { can_send_messages: chat.membersMaySend !== false } } : {}) });
  const chatOf = (ref: unknown): TelegramStandInChat | undefined => {
    if (typeof ref === 'string' && ref.startsWith('@')) return [...chats.values()].find((chat) => chat.username?.toLowerCase() === ref.slice(1).toLowerCase());
    return chats.get(Number(ref));
  };

  const server: Server = createServer((request, response) => {
    void (async () => {
      const match = /^\/bot([^/]+)\/(\w+)$/.exec(request.url ?? '');
      if (!match) return fail(response, 404, 'Not Found');
      const body = await read(request);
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
        return ok(response, updates.get(bot.id) ?? []);
      }
      const chat = chatOf(body.chat_id);
      const member = chat ? admins.get(memberKey(bot.id, chat.id)) : undefined;
      if (!chat || !member) return fail(response, 400, 'Bad Request: chat not found');
      if (name === 'getChat') return ok(response, chatFull(chat));
      if (name === 'getChatMember') {
        if (Number(body.user_id) !== bot.id) return fail(response, 400, 'Bad Request: user not found');
        if (member.member) return ok(response, { status: 'member', user: { id: bot.id, is_bot: true } });
        return ok(response, { status: 'administrator', user: { id: bot.id, is_bot: true }, ...(chat.type === 'channel' ? { can_post_messages: member.canPost } : {}) });
      }
      if (name === 'sendMessage') {
        stand.sends += 1;
        const step = script.shift() ?? 'ok';
        if (step === 'expired') return fail(response, 401, 'Unauthorized');
        if (step === 'kicked') return fail(response, 403, 'Forbidden: bot is not a member of the channel chat');
        if (step === 'limited') return fail(response, 429, 'Too Many Requests: retry after 120', { retry_after: 120 });
        if (step === 'refused') return fail(response, 400, 'Bad Request: message text is empty');
        if (step === 'error_unsent') return fail(response, 500, 'Internal Server Error');
        if (chat.type === 'channel' && !member.canPost) return fail(response, 400, 'Bad Request: need administrator rights in the channel chat');
        if (member.member && !member.canPost) return fail(response, 400, 'Bad Request: not enough rights to send text messages to the chat');
        const text = String(body.text ?? '');
        if (text.trim() === '') return fail(response, 400, 'Bad Request: message text is empty');
        if (text.length > 4096) return fail(response, 400, 'Bad Request: message is too long');
        const messageId = (lastId.get(chat.id) ?? 0) + 1;
        lastId.set(chat.id, messageId);
        const at = new Date();
        stand.messages.push({ chatId: chat.id, messageId, botId: bot.id, text, at, deleted: false });
        if (step === 'lost_reply') return void request.socket.destroy();
        if (step === 'error_after') return fail(response, 500, 'Internal Server Error');
        return ok(response, { message_id: messageId, date: Math.floor(at.getTime() / 1000), chat: chatJson(chat), text });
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
