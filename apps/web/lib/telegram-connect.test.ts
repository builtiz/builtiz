import { describe, expect, it } from 'vitest';
import {
  ambiguousTelegramChats,
  chatLine,
  chatToSend,
  checkBeforeConnecting,
  checkBeforeFinding,
  connectFindsFirst,
  emptiesToken,
  firstChoice,
  foundWords,
  isThisChat,
  looksLikeBotToken,
  opensTyping,
  readChat,
  telegramFieldOf,
  TELEGRAM_WORDS,
  telegramProblemWords,
  typesAfterFind,
  type TelegramProblem,
} from './telegram-connect';

// Made-up, and built here so no line of the repo has the shape of a real bot token (the secrets check reads them).
const TOKEN = ['7000000001', 'AAHfakeTestTokenNotRealX'.padEnd(35, 'x')].join(':');

describe('a bot token', () => {
  it('has the shape BotFather gives: the bot number, a colon, then letters', () => {
    expect(looksLikeBotToken(TOKEN)).toBe(true);
    expect(looksLikeBotToken(`  ${TOKEN} `)).toBe(true);
    for (const typed of ['', '7000000001', TOKEN.split(':')[1]!, '7000000001:short', `bot${TOKEN}`, `${TOKEN} extra`]) expect(looksLikeBotToken(typed)).toBe(false);
  });

  it('is checked before Find, and nothing is sent without one', () => {
    expect(checkBeforeFinding('')).toEqual({ ok: false, problem: 'no_token' });
    expect(checkBeforeFinding('my password')).toEqual({
      ok: false,
      problem: 'token_shape',
    });
    expect(checkBeforeFinding(` ${TOKEN}\n`)).toEqual({
      ok: true,
      token: TOKEN,
    });
  });
});

describe('a typed channel or group', () => {
  it('is read from an @name, a bare name, a t.me address or an id', () => {
    expect(readChat('@my_channel')).toEqual({ ok: true, chat: '@my_channel' });
    expect(readChat(' my_channel ')).toEqual({ ok: true, chat: '@my_channel' });
    expect(readChat('https://t.me/my_channel')).toEqual({
      ok: true,
      chat: '@my_channel',
    });
    expect(readChat('http://t.me/my_channel/')).toEqual({
      ok: true,
      chat: '@my_channel',
    });
    expect(readChat('t.me/my_channel')).toEqual({
      ok: true,
      chat: '@my_channel',
    });
    expect(readChat('https://telegram.me/my_channel')).toEqual({
      ok: true,
      chat: '@my_channel',
    });
    // A post's address names its chat first.
    expect(readChat('https://t.me/my_channel/42')).toEqual({
      ok: true,
      chat: '@my_channel',
    });
    expect(readChat('-1001234567890')).toEqual({
      ok: true,
      chat: '-1001234567890',
    });
  });

  it('is refused when empty, of another shape, or an invite link', () => {
    // The end of a Telegram Web address, with its #, or the whole address: Web A, Web K, the older Web Z.
    expect(readChat('#-1001234567890')).toEqual({ ok: true, chat: '-1001234567890' });
    expect(readChat('https://web.telegram.org/a/#-1001234567890')).toEqual({ ok: true, chat: '-1001234567890' });
    expect(readChat('web.telegram.org/k/#-1001234567890')).toEqual({ ok: true, chat: '-1001234567890' });
    expect(readChat('https://web.telegram.org/z/#-1001234567890')).toEqual({ ok: true, chat: '-1001234567890' });
    // Web K's number without the 100 is kept as typed: a small group's number looks the same, so nothing is guessed.
    expect(readChat('https://web.telegram.org/k/#-1234567890')).toEqual({ ok: true, chat: '-1234567890' });
    expect(readChat('#-4012345678')).toEqual({ ok: true, chat: '-4012345678' });
    // Anything else after the # is not a chat.
    expect(readChat('https://web.telegram.org/a/#@my_channel')).toEqual({ ok: false, problem: 'chat_shape' });
    expect(readChat('#abc')).toEqual({ ok: false, problem: 'chat_shape' });
    expect(readChat('  ')).toEqual({ ok: false, problem: 'no_chat' });
    expect(readChat('my channel')).toEqual({
      ok: false,
      problem: 'chat_shape',
    });
    expect(readChat('@abc')).toEqual({ ok: false, problem: 'chat_shape' });
    expect(readChat('https://example.com/my_channel')).toEqual({
      ok: false,
      problem: 'chat_shape',
    });
    expect(readChat('https://t.me/+AbCdEf123')).toEqual({
      ok: false,
      problem: 'invite_link',
    });
    expect(readChat('t.me/joinchat/AbCdEf123')).toEqual({
      ok: false,
      problem: 'invite_link',
    });
  });
});

describe('a listed chat', () => {
  const pub = {
    id: '-1001',
    title: 'Paperkite news',
    username: 'paperkite_news',
    kind: 'channel' as const,
  };
  const priv = {
    id: '-1002',
    title: 'Paperkite team',
    username: null,
    kind: 'group' as const,
  };

  it('is sent by its @name when public, by its id when private', () => {
    expect(chatToSend(pub)).toBe('@paperkite_news');
    expect(chatToSend(priv)).toBe('-1002');
  });

  it('says its @name or Private, and channel or group', () => {
    expect(chatLine(pub)).toBe('@paperkite_news · Channel');
    expect(chatLine(priv)).toBe('Private · Group');
  });

  it('opens on the list after a Find that found some, even when the person was typing before, and on typing after none', () => {
    expect(typesAfterFind(1)).toBe(false);
    expect(typesAfterFind(3)).toBe(false);
    expect(typesAfterFind(0)).toBe(true);
  });

  it("says a private channel's number works, as the reader takes it", () => {
    expect(TELEGRAM_WORDS.chatHint).toContain('Telegram Web A');
    expect(TELEGRAM_WORDS.matchingChatHint).toContain('including the minus sign');
    expect(readChat('-1001234567890')).toEqual({ ok: true, chat: '-1001234567890' });
    expect(TELEGRAM_WORDS.noneFoundNext).toContain('Post a message in your channel, or add the bot again');
    expect(TELEGRAM_WORDS.noneFoundNext).toContain('type its @name or number below');
    expect(TELEGRAM_WORDS.chatHint).toContain('copy the number after #');
    expect(TELEGRAM_WORDS.typeInstead).toBe('Type its @name or number instead');
    // A shape Builtiz can't read says the number works too: a private channel has no @name.
    expect(telegramProblemWords('chat_shape', 'connect')).toContain("a private channel's number, like -1001234567890");
  });

  it('is chosen for the person only when it is the one found', () => {
    expect(firstChoice([pub])).toBe('-1001');
    expect(firstChoice([pub, priv])).toBeNull();
    expect(firstChoice([])).toBeNull();
    expect(foundWords(0)).toBe('Builtiz found no channel or group for this bot.');
    expect(foundWords(1)).toBe('Builtiz found 1 channel or group. It is chosen.');
    expect(foundWords(3)).toBe('Builtiz found 3 channels and groups. Choose one.');
  });
});

describe('before Connect', () => {
  const chosen = { id: '-1002', username: null };

  it('checks the token first, then the chat chosen or typed', () => {
    expect(
      checkBeforeConnecting({
        token: '',
        reconnect: false,
        typing: true,
        typed: '@my_channel',
        chosen: null,
      }),
    ).toEqual({ ok: false, problem: 'no_token' });
    expect(
      checkBeforeConnecting({
        token: TOKEN,
        reconnect: false,
        typing: false,
        typed: '',
        chosen: null,
      }),
    ).toEqual({ ok: false, problem: 'no_chat' });
    expect(
      checkBeforeConnecting({
        token: TOKEN,
        reconnect: false,
        typing: false,
        typed: '',
        chosen,
      }),
    ).toEqual({ ok: true, token: TOKEN, chat: '-1002' });
    expect(
      checkBeforeConnecting({
        token: TOKEN,
        reconnect: false,
        typing: true,
        typed: 't.me/my_channel',
        chosen,
      }),
    ).toEqual({ ok: true, token: TOKEN, chat: '@my_channel' });
    expect(
      checkBeforeConnecting({
        token: TOKEN,
        reconnect: false,
        typing: true,
        typed: 't.me/+abc',
        chosen,
      }),
    ).toEqual({ ok: false, problem: 'invite_link' });
  });

  it('sends no chat on a reconnect, since Builtiz knows it', () => {
    expect(
      checkBeforeConnecting({
        token: TOKEN,
        reconnect: true,
        typing: false,
        typed: '',
        chosen: null,
      }),
    ).toEqual({ ok: true, token: TOKEN, chat: null });
  });

  it('finds the chats first when nothing is chosen yet, so one press does both steps', () => {
    expect(
      connectFindsFirst({
        reconnect: false,
        typing: false,
        listed: false,
        chosen: false,
      }),
    ).toBe(true);
    expect(
      connectFindsFirst({
        reconnect: false,
        typing: false,
        listed: true,
        chosen: false,
      }),
    ).toBe(false);
    expect(
      connectFindsFirst({
        reconnect: false,
        typing: true,
        listed: false,
        chosen: false,
      }),
    ).toBe(false);
    expect(
      connectFindsFirst({
        reconnect: true,
        typing: false,
        listed: false,
        chosen: false,
      }),
    ).toBe(false);
  });
});

describe('a problem', () => {
  it('shows beside the field it is about, or above the button', () => {
    expect(telegramFieldOf('bot_token_refused', 'connect', false)).toBe('token');
    expect(telegramFieldOf('token_shape', 'find', false)).toBe('token');
    expect(telegramFieldOf('bot_in_use', 'find', false)).toBe('find');
    expect(telegramFieldOf('limited', 'find', false)).toBe('find');
    expect(telegramFieldOf('chat_not_found', 'connect', false)).toBe('chat');
    expect(telegramFieldOf('bot_cannot_post', 'connect', false)).toBe('chat');
    // A reconnect has no chat field.
    expect(telegramFieldOf('bot_cannot_post', 'connect', true)).toBeNull();
    expect(telegramFieldOf('limited', 'connect', false)).toBeNull();
    expect(telegramFieldOf('not_known', 'connect', false)).toBeNull();
  });

  it('empties only a token Telegram will not take, and opens the typed field when the list cannot be read', () => {
    expect(emptiesToken('bot_token_refused')).toBe(true);
    expect(emptiesToken('token_shape')).toBe(true);
    expect(emptiesToken('chat_not_found')).toBe(false);
    expect(emptiesToken('limited')).toBe(false);
    expect(opensTyping('bot_in_use')).toBe(true);
    expect(opensTyping('limited')).toBe(false);
  });

  it('has a whole sentence for every case, naming the chat when known', () => {
    expect(TELEGRAM_WORDS.stepAdmin).toBe('For a channel, add the bot as an admin with "Post messages" on. For a group, add the bot. If members cannot send messages, make it an admin.');
    expect(telegramProblemWords('chat_not_found', 'connect', '@my_channel')).toBe("Your bot can't see @my_channel. Add it to a channel as an admin. For a group, add it and make it an admin only if members cannot send. Then try again.");
    expect(telegramProblemWords('chat_not_found', 'connect', '')).toBe("Your bot can't see that channel or group. Add it to a channel as an admin. For a group, add it and make it an admin only if members cannot send. Then try again.");
    expect(telegramProblemWords('bot_cannot_post', 'connect', 'Paperkite team')).toBe('Your bot can\'t post in Paperkite team. For a channel, make it an admin with "Post messages" on. For a group, give the bot permission to send messages. If members cannot send messages, make the bot an admin.');
    expect(telegramProblemWords('limited', 'connect')).toBe('Telegram asked Builtiz to wait. Nothing was connected. Try again in 5 minutes.');
    // The wait Telegram named travels to the sentence: whole minutes, at least 1, and hours from 2 hours on.
    expect(telegramProblemWords('limited', 'connect', '', 'connect', 140)).toBe('Telegram asked Builtiz to wait. Nothing was connected. Try again in 3 minutes.');
    expect(telegramProblemWords('limited', 'find', '', 'connect', 5)).toBe('Telegram asked Builtiz to wait. Try again in 1 minute.');
    expect(telegramProblemWords('limited', 'find', '', 'connect', 3 * 3600 + 1)).toBe('Telegram asked Builtiz to wait. Try again in 4 hours.');
    // Past 48 hours, in days: never "Try again in 300 hours".
    expect(telegramProblemWords('limited', 'find', '', 'connect', 48 * 3600)).toBe('Telegram asked Builtiz to wait. Try again in 48 hours.');
    expect(telegramProblemWords('limited', 'find', '', 'connect', 300 * 3600)).toBe('Telegram asked Builtiz to wait. Try again in about 13 days.');
    expect(telegramProblemWords('not_known', 'connect')).toBe('Builtiz could not tell if it connected. Check the list, then try again.');
    // Find changes nothing, so it never says "Nothing was connected" or "Check the list".
    expect(telegramProblemWords('not_known', 'find')).toBe("Builtiz couldn't list your channels right now. Try again in 1 minute.");
    const all: TelegramProblem[] = [
      'no_token',
      'token_shape',
      'bot_token_refused',
      'no_chat',
      'chat_shape',
      'invite_link',
      'chat_not_found',
      'bot_cannot_post',
      'bot_in_use',
      'limited',
      'network_unreachable',
      'too_many_tries',
      'turned_off',
      'not_known',
      'other',
      'account_cannot_post',
    ];
    for (const problem of all) {
      for (const step of ['find', 'connect'] as const) {
        const words = telegramProblemWords(problem, step, '@my_channel');
        expect(words).toMatch(/^[A-Z"].*\.$/);
        expect(words).not.toMatch(/[;!]| - | — /);
        for (const sentence of words.split(/(?<=\.) /)) expect(sentence.split(/\s+/).length).toBeLessThanOrEqual(20);
      }
    }
  });
});

describe('after a connect that got no answer', () => {
  it('matches the row by account on a reconnect, by chat id where the form knows it, else by @name; never by title', () => {
    const rows = [
      { id: 'a', network: 'telegram' as const, networkAccountId: '-1001111111111', handle: 'My_Channel' },
      { id: 'b', network: 'telegram' as const, networkAccountId: '-1002222222222', handle: '' },
      // Another private chat with the same title as b: only the id tells them apart.
      { id: 'd', network: 'telegram' as const, networkAccountId: '-1003333333333', handle: '' },
      { id: 'c', network: 'bluesky' as const, networkAccountId: '-1002222222222', handle: 'my_channel' },
    ];
    const match = (sent: Parameters<typeof isThisChat>[0]) => rows.filter(isThisChat(sent)).map((row) => row.id);
    expect(match({ reconnectId: 'b', chat: null, chatId: null })).toEqual(['b']);
    expect(match({ reconnectId: null, chat: '@my_channel', chatId: null })).toEqual(['a']);
    // Chosen from the list: matched by the chat's id, whatever was sent.
    expect(match({ reconnectId: null, chat: '-1002222222222', chatId: '-1002222222222' })).toEqual(['b']);
    expect(match({ reconnectId: null, chat: '@my_channel', chatId: '-1001111111111' })).toEqual(['a']);
    // Typed as an id.
    expect(match({ reconnectId: null, chat: '-1003333333333', chatId: null })).toEqual(['d']);
    expect(match({ reconnectId: null, chat: '-1009', chatId: null })).toEqual([]);
  });
});

describe('a Telegram account, named', () => {
  it('shows a public chat by its @name and a private one by its title, as the API stores them', async () => {
    const { shownName } = await import('./shown-name');
    expect(
      shownName({
        handle: 'my_channel',
        name: 'My channel',
      }),
    ).toBe('@my_channel');
    expect(
      shownName({
        handle: '',
        name: 'Paperkite team',
      }),
    ).toBe('Paperkite team');
    expect(shownName({ handle: 'demo.bsky.social' })).toBe('@demo.bsky.social');
  });
});


it('requires exact identification only when private Telegram picker rows look identical', () => {
  expect(ambiguousTelegramChats([
    { id: 'east', title: 'Sunday   volunteers', username: null, kind: 'group' },
    { id: 'west', title: ' Sunday volunteers ', username: null, kind: 'group' },
    { id: 'channel', title: 'Sunday volunteers', username: null, kind: 'channel' },
    { id: 'public', title: 'Sunday volunteers', username: 'sunday', kind: 'group' },
    { id: 'one', title: 'Café team', username: null, kind: 'group' },
    { id: 'two', title: 'Cafe\u0301\u00a0te\u200baｍ\u2060', username: null, kind: 'group' },
  ])).toEqual(new Set(['east', 'west', 'one', 'two']));
});
