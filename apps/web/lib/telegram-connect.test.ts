import { describe, expect, it } from 'vitest';
import {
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
  telegramProblemWords,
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
    expect(telegramProblemWords('chat_not_found', 'connect', '@my_channel')).toBe("Your bot can't see @my_channel. Add the bot to it as an admin, then try again.");
    expect(telegramProblemWords('chat_not_found', 'connect', '')).toBe("Your bot can't see that channel or group. Add the bot to it as an admin, then try again.");
    expect(telegramProblemWords('bot_cannot_post', 'connect', 'Paperkite team')).toBe('Your bot can\'t post in Paperkite team. Make the bot an admin there, with "Post messages" on.');
    expect(telegramProblemWords('limited', 'connect')).toBe('Telegram asked Builtiz to wait. Nothing was connected. Try again in 1 minute.');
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
  it('matches the row by account on a reconnect, by @name when public, else by title', () => {
    const rows = [
      { id: 'a', network: 'telegram' as const, handle: 'My_Channel', name: 'My channel' },
      { id: 'b', network: 'telegram' as const, handle: '', name: 'Paperkite team' },
      { id: 'c', network: 'bluesky' as const, handle: 'my_channel', name: '' },
    ];
    expect(rows.filter(isThisChat({ reconnectId: 'b', chat: null, title: null })).map((row) => row.id)).toEqual(['b']);
    expect(
      rows
        .filter(
          isThisChat({
            reconnectId: null,
            chat: '@my_channel',
            title: 'My channel',
          }),
        )
        .map((row) => row.id),
    ).toEqual(['a']);
    expect(
      rows
        .filter(
          isThisChat({
            reconnectId: null,
            chat: '-1002',
            title: 'Paperkite team',
          }),
        )
        .map((row) => row.id),
    ).toEqual(['b']);
    expect(rows.filter(isThisChat({ reconnectId: null, chat: '-1002', title: null })).map((row) => row.id)).toEqual([]);
  });
});

describe('a Telegram account, named', () => {
  it('shows a public chat by its @name and a private one by its title, as the API stores them', async () => {
    const { shownName } = await import('./shown-name');
    expect(
      shownName({
        network: 'telegram',
        handle: 'my_channel',
        name: 'My channel',
      }),
    ).toBe('@my_channel');
    expect(
      shownName({
        network: 'telegram',
        handle: '',
        name: 'Paperkite team',
      }),
    ).toBe('Paperkite team');
    expect(shownName({ network: 'bluesky', handle: 'demo.bsky.social' })).toBe('@demo.bsky.social');
  });
});
