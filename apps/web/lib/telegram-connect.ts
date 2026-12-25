/**
 * Connecting Telegram: the person's own bot, made in BotFather, posts in their channel or group. What the form checks
 * before sending, what it sends, where each problem shows and every sentence it says. Plain code with tests
 * (telegram-connect.test.ts); the dialog (components/telegram-dialog.tsx) only shows what this answers.
 *
 * Telegram's own words are needed here ("channel", "group", "bot", "bot token", "admin", "BotFather", "Post
 * messages"), so they are kept in this file and the dialog only (`pnpm check:copy` allows them in these two, by
 * name). Every other screen says "Telegram account"; a sentence shown outside the form lives in its screen's file.
 */
import { waitWords, type SocialAccount, type TelegramChat } from '@builtiz/contracts';
import { looksLikeBotToken, readChat as readTypedChat, TELEGRAM_HIDDEN_MARKS } from '@builtiz/connectors/telegram-chat';
import { cannotPostWords, NOT_TURNED_ON, type FormKind, type FormProblem } from './social-accounts';

export { looksLikeBotToken };

/** Where a person makes a bot: BotFather, Telegram's own bot for making bots. Opens in a new tab. */
export const BOTFATHER_ADDRESS = 'https://t.me/BotFather';
export const TELEGRAM_WEB_ADDRESS = 'https://web.telegram.org/a/';

const privateChatNumber = 'Open the private chat in Telegram Web A and copy the number after # exactly, including the minus sign.';

// ---------------------------------------------------------------------------------------------------------
// The words of the form
// ---------------------------------------------------------------------------------------------------------

export const TELEGRAM_WORDS = {
  title: 'Connect Telegram',
  description: 'Builtiz posts as your own bot, in your channel or group.',
  reconnectDescription: 'Paste the bot token again. If you made a new token in BotFather, paste that one.',
  /** Step 1, around the link to BotFather. */
  stepOpen: 'In Telegram, open',
  stepOpenEnd: ', send /newbot, and copy the token it gives you.',
  stepAdmin: 'For a channel, add the bot as an admin with "Post messages" on. For a group, add the bot. If members cannot send messages, make it an admin.',
  stepPaste: 'Paste the token here.',
  /** Said once, under the steps: in a group, the bot is the sender (the founder's choice, 8 Dec 2026). */
  groupNote: 'In a group, your posts show as from your bot.',
  tokenLabel: 'Bot token',
  tokenHint: 'Builtiz keeps this token secret. It uses it only to find your channels and to post as your bot.',
  tokenExample: '123456789:AAH…',
  find: 'Find my channels',
  finding: 'Finding your channels…',
  chatsLabel: 'Channel or group',
  chatLabel: 'Channel or group',
  chatExample: '@my_channel',
  chatHint: `Use its @name or t.me address. ${privateChatNumber}`,
  matchingChatHint: `These private chats have matching names. ${privateChatNumber}`,
  typeInstead: 'Type its @name or number instead',
  chooseInstead: 'Choose from the list',
  noneFound: 'Builtiz found no channel or group for this bot. Telegram shows only what happened in the last day.',
  noneFoundNext: 'Post a message in your channel, or add the bot again, then press Find my channels. Or type its @name or number below.',
  checking: 'Checking with Telegram…',
  connect: 'Connect',
  reconnect: 'Reconnect',
  close: 'Close',
  private: 'Private',
  channel: 'Channel',
  group: 'Group',
} as const;

/** How many chats Find answered, told to screen readers. */
export function foundWords(count: number): string {
  if (count === 0) return 'Builtiz found no channel or group for this bot.';
  return count === 1 ? 'Builtiz found 1 channel or group. It is chosen.' : `Builtiz found ${count} channels and groups. Choose one.`;
}

/** The quiet line under a listed chat: its @name or "Private", then whether it is a channel or a group. */
export function chatLine(chat: Pick<TelegramChat, 'username' | 'kind'>): string {
  const where = chat.username ? `@${chat.username}` : TELEGRAM_WORDS.private;
  return `${where} · ${chat.kind === 'channel' ? TELEGRAM_WORDS.channel : TELEGRAM_WORDS.group}`;
}

// ---------------------------------------------------------------------------------------------------------
// What the form sends
// ---------------------------------------------------------------------------------------------------------

/** Private chats with identical picker labels need an exact destination from the person. */
export function ambiguousTelegramChats(chats: readonly TelegramChat[]): Set<string> {
  const hiddenMarks = new RegExp(TELEGRAM_HIDDEN_MARKS, 'gu');
  const idsByLabel = new Map<string, string[]>();
  for (const chat of chats) {
    if (chat.username) continue;
    const label = `${chat.kind}:${chat.title.replace(hiddenMarks, '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase()}`;
    const ids = idsByLabel.get(label);
    if (ids) ids.push(chat.id);
    else idsByLabel.set(label, [chat.id]);
  }
  return new Set([...idsByLabel.values()].filter(ids => ids.length > 1).flat());
}

/** A listed chat as the API reads it: a public one by its @name, a private one by its id. */
export function chatToSend(chat: Pick<TelegramChat, 'id' | 'username'>): string {
  return chat.username ? `@${chat.username}` : chat.id;
}

/**
 * Whether the form shows the typing box after Find answered: when it found no distinct options. A usable list opens on the
 * list, even when the person was typing before (an earlier Find found none, or they chose to type), since choosing is
 * one press.
 */
export function typesAfterFind(found: number): boolean {
  return found === 0;
}

/** The chat chosen first: the only one found, else none, so the person picks. */
export function firstChoice(chats: readonly Pick<TelegramChat, 'id'>[]): string | null {
  return chats.length === 1 ? chats[0]!.id : null;
}

/**
 * A typed channel or group as the API reads it: `@name`, `name`, a t.me address (with or without https://, a slash at
 * the end) or a chat's id. An invite link (`t.me/+…`, `t.me/joinchat/…`) names no chat the bot can find, so the
 * person is sent to the list instead. The same reader as the API's (`@builtiz/connectors/telegram-chat`).
 */
export function readChat(typed: string): { ok: true; chat: string } | { ok: false; problem: TelegramProblem } {
  return readTypedChat(typed);
}

/** Everything the form can say went wrong: the API's own cases, and the ones caught before anything is sent. */
export type TelegramProblem = FormProblem | 'no_token' | 'token_shape' | 'no_chat' | 'invite_link';
/** Where a problem shows: beside the token, beside the chat, beside Find, or above the button (null). */
export type TelegramField = 'token' | 'chat' | 'find' | null;
/** Which press it answers: Find, or Connect. */
export type TelegramStep = 'find' | 'connect';

/** Checked before Find: a token with the shape of a bot token. */
export function checkBeforeFinding(token: string): { ok: true; token: string } | { ok: false; problem: TelegramProblem } {
  const trimmed = token.trim();
  if (trimmed === '') return { ok: false, problem: 'no_token' };
  if (!looksLikeBotToken(trimmed)) return { ok: false, problem: 'token_shape' };
  return { ok: true, token: trimmed };
}

/**
 * Checked before Connect. `typing`: the person types the chat (else it is chosen from the list). A reconnect sends no
 * chat: the API knows it. Answers what to send, or the first problem, token first.
 */
export function checkBeforeConnecting(input: {
  token: string;
  reconnect: boolean;
  typing: boolean;
  typed: string;
  chosen: Pick<TelegramChat, 'id' | 'username'> | null;
}): { ok: true; token: string; chat: string | null } | { ok: false; problem: TelegramProblem } {
  const token = checkBeforeFinding(input.token);
  if (!token.ok) return token;
  if (input.reconnect) return { ok: true, token: token.token, chat: null };
  if (input.typing) {
    const chat = readChat(input.typed);
    return chat.ok ? { ok: true, token: token.token, chat: chat.chat } : chat;
  }
  return input.chosen ? { ok: true, token: token.token, chat: chatToSend(input.chosen) } : { ok: false, problem: 'no_chat' };
}

/**
 * What a press of Connect (or Enter) does with a good token and no chat yet: find the chats first, since that is one
 * press fewer than Find then Connect. Only before the list was read, and while the person is not typing a chat.
 */
export function connectFindsFirst(input: { reconnect: boolean; typing: boolean; listed: boolean; chosen: boolean }): boolean {
  return !input.reconnect && !input.typing && !input.listed && !input.chosen;
}

/** The field a problem is about. In a reconnect there is no chat field, so a problem about the chat shows above the button. */
export function telegramFieldOf(problem: TelegramProblem, step: TelegramStep, reconnect: boolean): TelegramField {
  if (problem === 'no_token' || problem === 'token_shape' || problem === 'bot_token_refused') return 'token';
  if (step === 'find') return 'find';
  if (problem === 'bot_in_use') return 'find';
  if (problem === 'no_chat' || problem === 'chat_shape' || problem === 'invite_link' || problem === 'chat_not_found' || problem === 'bot_cannot_post') return reconnect ? null : 'chat';
  return null;
}

/** A token Telegram will not take is emptied, so a new paste replaces it. Everything else typed stays. */
export function emptiesToken(problem: TelegramProblem): boolean {
  return problem === 'token_shape' || problem === 'bot_token_refused';
}

/** Find could not list the chats of this bot, so the person types the @name instead. */
export function opensTyping(problem: TelegramProblem): boolean {
  return problem === 'bot_in_use';
}

/**
 * The sentence for a problem. `chat`: the channel or group it is about, as the person knows it (an @name or a title),
 * or empty when not known. `kind`: a reconnect names no field to fix. `retryAfter`: the seconds Telegram asked Builtiz
 * to wait, when it said.
 */
export function telegramProblemWords(problem: TelegramProblem, step: TelegramStep, chat = '', kind: FormKind = 'connect', retryAfter?: number): string {
  const it = chat.trim() || 'that channel or group';
  switch (problem) {
    case 'no_token':
      return 'Paste the bot token from BotFather.';
    case 'token_shape':
      return 'This does not look like a bot token. Copy the whole token from BotFather, with the colon in it.';
    case 'bot_token_refused':
      return 'Telegram refused this bot token. Copy it again from BotFather, then paste it here.';
    case 'no_chat':
      return 'Choose a channel or group, or type its @name.';
    case 'chat_shape':
      return "That is not a channel or group Builtiz can read. Type its @name, like @my_channel, or a private channel's number, like -1001234567890.";
    case 'invite_link':
      return 'An invite link does not name a channel. Press Find my channels to choose a private one.';
    case 'chat_not_found':
      return kind === 'connect' ? `Your bot can't see ${it}. Add it to a channel as an admin. For a group, add it and make it an admin only if members cannot send. Then try again.` : `Your bot can't see ${it}. Add it again to a channel as an admin. For a group, add it again and make it an admin only if members cannot send. Then reconnect.`;
    case 'bot_cannot_post':
      return `Your bot can't post in ${it}. For a channel, make it an admin with "Post messages" on. For a group, give the bot permission to send messages. If members cannot send messages, make the bot an admin.`;
    case 'bot_in_use':
      return "Another app reads this bot's updates, so Builtiz can't list its channels. Type its @name or number instead.";
    case 'account_cannot_post': {
      const words = cannotPostWords('telegram');
      return `${words.what} ${words.next}`;
    }
    case 'limited':
      // The wait Telegram named (`retry_after`), else the API's 5 minutes.
      return step === 'find' ? `Telegram asked Builtiz to wait. Try again in ${waitWords(retryAfter)}.` : `Telegram asked Builtiz to wait. Nothing was connected. Try again in ${waitWords(retryAfter)}.`;
    case 'needs_plan':
      return 'Telegram needs a plan. Nothing was connected.';
    case 'plan_accounts_used':
      return "Your plan's Telegram accounts are all connected. Nothing was connected. Disconnect one to connect another.";
    case 'too_many_tries':
      // Builtiz's own limit, so Telegram is not named as the one who asked.
      return 'That was too many tries. Try again in 5 minutes.';
    case 'network_unreachable':
      return step === 'find' ? "Builtiz couldn't reach Telegram. Try again in 1 minute." : "Builtiz couldn't reach Telegram. Nothing was connected. Try again in 1 minute.";
    case 'turned_off':
      return NOT_TURNED_ON;
    case 'not_known':
      // Find changes nothing, so when it got no answer there is nothing to check.
      return step === 'find' ? "Builtiz couldn't list your channels right now. Try again in 1 minute." : 'Builtiz could not tell if it connected. Check the list, then try again.';
    default:
      return step === 'find' ? "Builtiz couldn't list your channels right now. Try again in 1 minute." : "Builtiz couldn't connect right now. Nothing was connected. Try again in 1 minute.";
  }
}

/**
 * After a connect that got no answer: which row of the list read since would be this one. A reconnect knows its
 * account. A new one is matched by its chat's id where the form knows it (a chat chosen from the list, or an id
 * typed), else by a public chat's @name. Never by a title: two private chats may share one.
 */
export function isThisChat(sent: { reconnectId: string | null; chat: string | null; chatId: string | null }): (account: Pick<SocialAccount, 'id' | 'network' | 'networkAccountId' | 'handle'>) => boolean {
  return (account) => {
    if (sent.reconnectId) return account.id === sent.reconnectId;
    if (account.network !== 'telegram') return false;
    const id = sent.chatId ?? (sent.chat !== null && /^-?\d+$/.test(sent.chat) ? sent.chat : null);
    if (id !== null) return account.networkAccountId === id;
    // A public chat's handle is its @name without the @.
    return sent.chat?.startsWith('@') === true && account.handle.toLowerCase() === sent.chat.slice(1).toLowerCase();
  };
}
