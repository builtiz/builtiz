/**
 * How Builtiz reads what a person types for Telegram: a bot token, and a channel or group. One copy for the API (the
 * connector) and the web app's form (`@builtiz/connectors/telegram-chat`), so both read a chat the same way. Plain
 * code with no Node imports: it runs in the browser too.
 */

// A shared character class for JavaScript and PostgreSQL, for comparing titles only. Ignore
// soft hyphens, zero-width and direction marks, invisible operators and variation selectors.
// Keep the original spelling for display. This does not resolve lookalikes across alphabets.
export const TELEGRAM_HIDDEN_MARKS = '[\u00ad\u034f\u061c\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufe00-\ufe0f\ufeff]';

/** A bot token as BotFather makes them: the bot's number, a colon, then letters. */
export const BOT_TOKEN = /^\d{3,15}:[A-Za-z0-9_-]{30,64}$/;
/** A public channel's or group's @name, as Telegram allows them. */
export const USERNAME = /^[A-Za-z][A-Za-z0-9_]{3,31}$/;
/** A chat's id, as a person may type it. */
export const CHAT_ID = /^-?\d{1,20}$/;
/**
 * The id of a channel or a supergroup: -100 and then the chat's own number, which has 10 digits or more today. A
 * small group's id is negative too, and can start with -100 (-1001234567), so the prefix alone does not tell them apart.
 */
const CHANNEL_OR_SUPERGROUP_ID = /^-100\d{10,}$/;
/** A t.me address, with or without https:// and www., and a slash at the end. */
const T_ME = /^(?:https?:\/\/)?(?:www\.)?(?:t|telegram)\.me\/(.+?)\/?$/i;
/**
 * A chat's address in Telegram Web (web.telegram.org/a/, /k/ or the older /z/): the chat's number after `#`. Web A
 * shows the id the Bot API reads (-100… for a channel); Web K shows a channel's number without the 100. Its number is
 * kept as written: Web K's "-123…" names a small group the same way, so the 100 is never added here (the hint says
 * when to add it).
 */
const TELEGRAM_WEB = /^(?:https?:\/\/)?web\.telegram\.org\/[a-z]\/?#(-?\d{1,20})\/?$/i;

export function looksLikeBotToken(typed: string): boolean {
  return BOT_TOKEN.test(typed.trim());
}

/** True for the id of a channel or supergroup, whose posts have an address on t.me. */
export function isChannelOrSupergroupId(id: string): boolean {
  return CHANNEL_OR_SUPERGROUP_ID.test(id);
}

/** Why a typed chat cannot be read: nothing typed, an invite link (it names no chat a bot can find), or another shape. */
export type ChatShapeProblem = 'no_chat' | 'invite_link' | 'chat_shape';

/**
 * A typed channel or group as the Bot API reads it: `@name`, `name`, a t.me address (with or without https://, a
 * slash at the end, or a post's address, which names its chat first), a chat's id (with or without the `#` before it
 * in a Telegram Web address) or a whole Telegram Web address.
 */
export function readChat(typed: string): { ok: true; chat: string } | { ok: false; problem: ChatShapeProblem } {
  let value = typed.trim();
  if (value === '') return { ok: false, problem: 'no_chat' };
  const web = TELEGRAM_WEB.exec(value);
  if (web) return { ok: true, chat: web[1]! };
  // The end of a Telegram Web address, copied with its `#`.
  if (/^#-?\d{1,20}$/.test(value)) return { ok: true, chat: value.slice(1) };
  const link = T_ME.exec(value);
  if (link) {
    value = link[1]!;
    if (value.startsWith('+') || /^joinchat\//i.test(value)) return { ok: false, problem: 'invite_link' };
    value = value.split('/')[0]!;
  }
  if (CHAT_ID.test(value)) return { ok: true, chat: value };
  const name = value.replace(/^@/, '');
  return USERNAME.test(name) ? { ok: true, chat: `@${name}` } : { ok: false, problem: 'chat_shape' };
}
