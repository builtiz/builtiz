import { afterEach, describe, expect, it, vi } from 'vitest';
import { answerNotKnown, checkAccountProfile, connectAndSettle, connectBluesky, connectedMeanwhile, ConnectRefused, connectTelegram, disconnectSocialAccount, findTelegramChats, listSocialAccounts, moveTestNetworkPosts, refreshAccountPicture, refusalOf, SocialAccountsProblem, undoTestNetworkPostsMove } from './social-accounts-api';

const ID = '11111111-2222-4333-8444-555555555555';
const account = { id: ID, network: 'bluesky', networkAccountId: 'did:plc:demo', handle: 'demo.bsky.social', name: 'Demo', senderName: null, avatarUrl: null, state: 'connected', problem: null, signInEndsAt: null, textMax: null,
  connectedAt: '2026-11-20T10:00:00Z', onHold: 0 };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function answerWith(response: Response | Error) {
  const fetched = vi.fn(async (_address: string, _init: RequestInit) => {
    if (response instanceof Error) throw response;
    return response;
  });
  vi.stubGlobal('fetch', fetched);
  return fetched;
}

afterEach(() => vi.unstubAllGlobals());

describe('what a refused connect means for the form', () => {
  it('reads the API’s own codes, never its sentences', () => {
    for (const problem of ['handle_not_found', 'handle_shape', 'main_password', 'app_password_refused', 'account_cannot_post', 'limited', 'network_unreachable']) {
      expect(refusalOf(400, { message: 'Words for another reader.', problem })).toBe(problem);
    }
    expect(refusalOf(429, { message: 'Bluesky asked Builtiz to wait.', problem: 'limited' })).toBe('limited');
    // Builtiz's own limit has its own code, and a bare "too many" answer is Builtiz's too, never Bluesky's.
    expect(refusalOf(429, { message: 'That was too many tries.', problem: 'too_many_tries' })).toBe('too_many_tries');
    expect(refusalOf(429, null)).toBe('too_many_tries');
    expect(refusalOf(503, { message: 'Not turned on.' })).toBe('turned_off');
  });

  it('is the plain "could not connect" for anything it does not know', () => {
    expect(refusalOf(400, { problem: 'something_new' })).toBe('other');
    expect(refusalOf(400, { message: 'no code' })).toBe('other');
    expect(refusalOf(500, { problem: 'limited' })).toBe('other');
    expect(refusalOf(502, null)).toBe('other');
    expect(refusalOf(403, 'text')).toBe('other');
  });
});

describe('Connect', () => {
  it('sends the handle and the app password once, as JSON, from this app’s own page, for the account it is meant for', async () => {
    const fetched = answerWith(json(200, { account, scheduledAgain: 2, nextAt: '2026-11-24T17:00:00Z', stillOnHold: 1 }));
    const result = await connectBluesky({ handle: 'demo', appPassword: 'abcd-efgh-ijkl-mnop' }, 'acc-1');
    expect(result).toMatchObject({ account: { id: ID }, scheduledAgain: 2, stillOnHold: 1 });
    expect(fetched).toHaveBeenCalledTimes(1);
    const [address, init] = fetched.mock.calls[0]!;
    expect(address).toBe('/api/social-accounts/bluesky');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ handle: 'demo', appPassword: 'abcd-efgh-ijkl-mnop' });
    expect(init.headers).toMatchObject({ 'content-type': 'application/json', 'x-builtiz-client': 'web', 'x-builtiz-account': 'acc-1' });
  });

  it('answers the problem the API named, and never carries what was typed', async () => {
    answerWith(json(400, { message: 'Bluesky refused this app password.', problem: 'app_password_refused' }));
    const refused = await connectBluesky({ handle: 'demo', appPassword: 'abcd-efgh-ijkl-mnop' }, 'acc-1').catch((problem: unknown) => problem);
    expect(refused).toBeInstanceOf(ConnectRefused);
    expect((refused as ConnectRefused).problem).toBe('app_password_refused');
    expect(JSON.stringify(refused) + String(refused) + (refused as Error).message).not.toContain('abcd-efgh');
  });

  it('is "not known", never "nothing was connected", when nothing answers or a gateway gave up', async () => {
    answerWith(new Error('offline'));
    await expect(connectBluesky({ handle: 'demo', appPassword: 'abcd-efgh-ijkl-mnop' }, 'acc-1')).rejects.toMatchObject({ problem: 'not_known' });
    for (const status of [502, 504]) {
      answerWith(json(status, { message: 'Builtiz did not answer.' }));
      await expect(connectBluesky({ handle: 'demo', appPassword: 'abcd-efgh-ijkl-mnop' }, 'acc-1')).rejects.toMatchObject({ problem: 'not_known' });
    }
    expect([0, 502, 504].map(answerNotKnown)).toEqual([true, true, true]);
    expect([200, 400, 401, 429, 500, 503].map(answerNotKnown)).toEqual([false, false, false, false, false, false]);
  });

  it('is "could not connect" when Builtiz answered that it failed, or the answer has another shape', async () => {
    answerWith(json(500, { message: 'Builtiz could not do this.' }));
    await expect(connectBluesky({ handle: 'demo', appPassword: 'abcd-efgh-ijkl-mnop' }, 'acc-1')).rejects.toMatchObject({ problem: 'other' });
    answerWith(json(200, { account: { id: ID } }));
    await expect(connectBluesky({ handle: 'demo', appPassword: 'abcd-efgh-ijkl-mnop' }, 'acc-1')).rejects.toMatchObject({ problem: 'other' });
    answerWith(json(503, { message: 'Social accounts are not turned on.' }));
    await expect(connectBluesky({ handle: 'demo', appPassword: 'abcd-efgh-ijkl-mnop' }, 'acc-1')).rejects.toMatchObject({ problem: 'turned_off' });
  });
});

describe('Telegram', () => {
  // Made-up, and built here so no line of the repo has the shape of a real bot token (the secrets check reads them).
  const TOKEN = ['7000000001', 'AAHfakeTestTokenNotRealX'.padEnd(35, 'x')].join(':');

  it('connects with the chat and the bot token, or reconnects by the account, once, for the account it is meant for', async () => {
    const connected = () => json(200, { account: { ...account, network: 'telegram', handle: 'my_channel' }, scheduledAgain: 0, nextAt: null, stillOnHold: 0 });
    const fetched = answerWith(connected());
    await connectTelegram({ botToken: TOKEN, handle: '@my_channel' }, 'acc-1');
    const [address, init] = fetched.mock.calls[0]!;
    expect(address).toBe('/api/social-accounts/telegram');
    expect(JSON.parse(String(init.body))).toEqual({ botToken: TOKEN, handle: '@my_channel' });
    expect(init.headers).toMatchObject({ 'x-builtiz-client': 'web', 'x-builtiz-account': 'acc-1' });
    const again = answerWith(connected());
    await connectTelegram({ botToken: TOKEN, socialAccountId: ID }, 'acc-1');
    expect(JSON.parse(String(again.mock.calls[0]![1].body))).toEqual({ botToken: TOKEN, socialAccountId: ID });
  });

  it('answers the problem the API named, never the token, and "not known" when nothing answered', async () => {
    answerWith(json(400, { message: 'Words.', problem: 'bot_cannot_post' }));
    const refused = await connectTelegram({ botToken: TOKEN, handle: '@my_channel' }, 'acc-1').catch((problem: unknown) => problem);
    expect((refused as ConnectRefused).problem).toBe('bot_cannot_post');
    expect(JSON.stringify(refused) + String(refused)).not.toContain(TOKEN);
    answerWith(new Error('offline'));
    await expect(connectTelegram({ botToken: TOKEN, handle: '@my_channel' }, 'acc-1')).rejects.toMatchObject({ problem: 'not_known' });
  });

  it('finds the chats the bot was added to, and reads each refusal', async () => {
    const chats = [{ id: '-1001', title: 'News', username: 'news_chan', kind: 'channel' }];
    const fetched = answerWith(json(200, { chats }));
    expect(await findTelegramChats(TOKEN, 'acc-1')).toEqual(chats);
    expect(fetched.mock.calls[0]![0]).toBe('/api/social-accounts/telegram/chats');
    expect(JSON.parse(String(fetched.mock.calls[0]![1].body))).toEqual({ botToken: TOKEN });
    for (const problem of ['bot_token_refused', 'bot_in_use', 'limited', 'network_unreachable']) {
      answerWith(json(400, { message: 'Words.', problem }));
      await expect(findTelegramChats(TOKEN, 'acc-1')).rejects.toMatchObject({ problem });
    }
    answerWith(json(200, { chats: [{ id: '-1', title: 'x', username: null, kind: 'private' }] }));
    await expect(findTelegramChats(TOKEN, 'acc-1')).rejects.toMatchObject({ problem: 'other' });
    answerWith(new Error('offline'));
    await expect(findTelegramChats(TOKEN, 'acc-1')).rejects.toMatchObject({ problem: 'not_known' });
  });
});

describe('the other calls', () => {
  it('read the list, checked against the shared shape', async () => {
    answerWith(json(200, { accounts: [account], turnedOn: true, offered: ['bluesky'], onTestNetwork: 3, counted: [] }));
    expect(await listSocialAccounts('acc-1')).toMatchObject({ accounts: [{ id: ID }], onTestNetwork: 3 });
    answerWith(json(200, { accounts: [{ id: ID }], turnedOn: true, offered: ['bluesky'], onTestNetwork: 3, counted: [] }));
    await expect(listSocialAccounts('acc-1')).rejects.toBeInstanceOf(SocialAccountsProblem);
    answerWith(new Error('offline'));
    await expect(listSocialAccounts('acc-1')).rejects.toMatchObject({ status: 0 });
  });

  it('accepts older lists and restricts recent post links to the two supported networks', async () => {
    const list = { turnedOn: true, offered: ['linkedin'], onTestNetwork: 0, counted: [] };
    const linkedin = { ...account, network: 'linkedin', handle: '', networkAccountId: 'member_1' };
    const recentPostUrl = 'https://www.linkedin.com/feed/update/urn:li:share:12/';
    for (const item of [linkedin, { ...linkedin, recentPostUrl }]) {
      answerWith(json(200, { ...list, accounts: [item] }));
      expect((await listSocialAccounts('acc-1')).accounts[0]).toEqual(item);
    }
    for (const item of [{ ...linkedin, recentPostUrl: 12 }, { ...account, recentPostUrl }]) {
      answerWith(json(200, { ...list, accounts: [item] }));
      await expect(listSocialAccounts('acc-1')).rejects.toBeInstanceOf(SocialAccountsProblem);
    }
  });

  it('disconnect by DELETE, and set the test network posts by POST, both from this app’s own page', async () => {
    let fetched = answerWith(json(200, { onHold: 4 }));
    expect(await disconnectSocialAccount(ID, 'acc-1')).toEqual({ onHold: 4 });
    expect(fetched.mock.calls[0]![0]).toBe(`/api/social-accounts/${ID}`);
    expect(fetched.mock.calls[0]![1].method).toBe('DELETE');
    expect(fetched.mock.calls[0]![1].headers).toMatchObject({ 'x-builtiz-client': 'web' });
    fetched = answerWith(json(200, { moved: 2, undo: 'sealed-1' }));
    expect(await moveTestNetworkPosts(ID, 'acc-1')).toEqual({ moved: 2, undo: 'sealed-1' });
    expect(fetched.mock.calls[0]![0]).toBe(`/api/social-accounts/${ID}/test-network-posts`);
    expect(fetched.mock.calls[0]![1].method).toBe('POST');
    answerWith(json(404, { message: 'gone' }));
    await expect(disconnectSocialAccount(ID, 'acc-1')).rejects.toMatchObject({ status: 404 });
  });
});

describe('the move of posts with no social account, and its Undo', () => {
  it('takes a move answer with no Undo value: nothing moved, or too many posts for an Undo', async () => {
    answerWith(json(200, { moved: 0, undo: null }));
    expect(await moveTestNetworkPosts(ID, 'acc-1')).toEqual({ moved: 0, undo: null });
  });

  it('refuses a move answer of another shape', async () => {
    for (const body of [{ moved: 2 }, { moved: 2, undo: 7 }, { moved: 2, postIds: ['p1'] }, { moved: '2', undo: 'sealed-1' }, null]) {
      answerWith(json(200, body));
      await expect(moveTestNetworkPosts(ID, 'acc-1')).rejects.toMatchObject({ status: 502 });
    }
  });

  it('sends back the value the move answered, as a change made by this app for the account it is for', async () => {
    const fetched = answerWith(json(200, { moved: 1 }));
    expect(await undoTestNetworkPostsMove(ID, 'sealed-1', 'acc-1')).toEqual({ moved: 1 });
    const [address, init] = fetched.mock.calls[0]!;
    expect(address).toBe(`/api/social-accounts/${ID}/test-network-posts/undo`);
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ 'x-builtiz-client': 'web', 'content-type': 'application/json', 'x-builtiz-account': 'acc-1' });
    expect(JSON.parse(String(init.body))).toEqual({ undo: 'sealed-1' });
  });

  it('refuses an Undo answer of another shape, and says when nothing answered', async () => {
    answerWith(json(200, { postIds: [] }));
    await expect(undoTestNetworkPostsMove(ID, 'sealed-1', 'acc-1')).rejects.toMatchObject({ status: 502 });
    answerWith(new Error('offline'));
    await expect(undoTestNetworkPostsMove(ID, 'sealed-1', 'acc-1')).rejects.toBeInstanceOf(SocialAccountsProblem);
  });

  it('keeps the sentence of a refusal, never of a 5xx', async () => {
    const late = 'This Undo no longer works. Nothing was changed. Open each post to choose where it goes.';
    answerWith(json(409, { message: late }));
    await expect(undoTestNetworkPostsMove(ID, 'sealed-1', 'acc-1')).rejects.toMatchObject({ status: 409, sentence: late });
    answerWith(json(500, { message: 'TypeError: x is undefined' }));
    await expect(undoTestNetworkPostsMove(ID, 'sealed-1', 'acc-1')).rejects.toMatchObject({ status: 500, sentence: null });
  });
});

describe('a connect that got no answer', () => {
  type Row = Parameters<typeof connectedMeanwhile>[0][number];
  const row = (more: Partial<Row> = {}): Row => ({ ...(account as Row), ...more });
  const isIt = (one: Row) => one.id === ID;
  const input = { handle: 'demo', appPassword: 'abcd-efgh-ijkl-mnop' };
  const listOf = (accounts: Row[]) => async () => ({ accounts, turnedOn: true, offered: ['bluesky' as const], onTestNetwork: 0, counted: [] });
  const noAnswer = async () => Promise.reject(new ConnectRefused('not_known'));

  it('worked when the account is connected now and was not before', () => {
    expect(connectedMeanwhile([], [row()], isIt)?.id).toBe(ID);
    expect(connectedMeanwhile([row({ state: 'needs_reconnecting' })], [row()], isIt)?.id).toBe(ID);
    expect(connectedMeanwhile([row({ state: 'disconnected' })], [row()], isIt)?.id).toBe(ID);
  });

  it('cannot tell when it is not connected now, is another account, or was connected before', () => {
    expect(connectedMeanwhile([], [], isIt)).toBeNull();
    expect(connectedMeanwhile([row({ state: 'needs_reconnecting' })], [row({ state: 'needs_reconnecting' })], isIt)).toBeNull();
    expect(connectedMeanwhile([], [row({ id: 'another' })], isIt)).toBeNull();
    // Reconnecting a connected account: the row would be there either way, so it proves nothing.
    expect(connectedMeanwhile([row()], [row()], isIt)).toBeNull();
  });

  it('reads the list once, quietly, and treats an account that is now connected as success', async () => {
    const list = vi.fn(listOf([row({ onHold: 2 })]));
    const result = await connectAndSettle({ connect: noAnswer, list }, input, [row({ state: 'needs_reconnecting', onHold: 5 })], isIt);
    expect(list).toHaveBeenCalledTimes(1);
    // No count of posts scheduled again is claimed; the posts still on hold are the ones the list counts.
    expect(result).toEqual({ account: row({ onHold: 2 }), scheduledAgain: 0, nextAt: null, stillOnHold: 2 });
  });

  it('says it could not tell when the list does not show it connected, or cannot be read', async () => {
    await expect(connectAndSettle({ connect: noAnswer, list: listOf([]) }, input, [], isIt)).rejects.toMatchObject({ problem: 'not_known' });
    await expect(connectAndSettle({ connect: noAnswer, list: async () => Promise.reject(new Error('offline')) }, input, [], isIt)).rejects.toMatchObject({ problem: 'not_known' });
  });

  it('does not read the list after an answer: a connect that worked, or one that was refused', async () => {
    const list = vi.fn(listOf([row()]));
    const worked = { account: row(), scheduledAgain: 1, nextAt: '2026-11-24T17:00:00Z', stillOnHold: 0 };
    expect(await connectAndSettle({ connect: async () => worked, list }, input, [], isIt)).toBe(worked);
    await expect(connectAndSettle({ connect: async () => Promise.reject(new ConnectRefused('app_password_refused')), list }, input, [], isIt)).rejects.toMatchObject({ problem: 'app_password_refused' });
    expect(list).not.toHaveBeenCalled();
  });
});

describe('Refresh photo', () => {
  it('sends a bodyless POST for the owner that opened the screen', async () => {
    const fetched = answerWith(json(200, { socialAccount: { id: ID, avatarUrl: null } }));
    await expect(refreshAccountPicture(ID, 'acc-1')).resolves.toEqual({ socialAccount: { id: ID, avatarUrl: null } });
    expect(fetched).toHaveBeenCalledExactlyOnceWith(`/api/social-accounts/${ID}/picture/refresh`, {
      method: 'POST',
      headers: { 'x-builtiz-client': 'web', 'x-builtiz-account': 'acc-1' },
      cache: 'no-store',
    });
  });

  it('rejects malformed replies and preserves the no-result reply', async () => {
    answerWith(json(200, { socialAccount: null }));
    await expect(refreshAccountPicture(ID, 'acc-1')).resolves.toEqual({ socialAccount: null });
    answerWith(json(200, { socialAccount: { id: ID, avatarUrl: false } }));
    await expect(refreshAccountPicture(ID, 'acc-1')).rejects.toMatchObject({ status: 502 });
  });
});

describe('Checking the selected profile', () => {
  it('sends a bodyless POST for the owner that opened the screen', async () => {
    const profile = { id: ID, network: 'instagram', networkAccountId: '12345', handle: 'sam.art' };
    const fetched = answerWith(json(200, { profile }));
    await expect(checkAccountProfile(ID, 'acc-1')).resolves.toEqual({ profile });
    expect(fetched).toHaveBeenCalledExactlyOnceWith(`/api/social-accounts/${ID}/profile/check`, {
      method: 'POST',
      headers: { 'x-builtiz-client': 'web', 'x-builtiz-account': 'acc-1' },
      cache: 'no-store',
    });
  });

  it('lets the editor cancel an outstanding check without changing the account request', async () => {
    const fetched = answerWith(json(200, { profile: null }));
    const { signal } = new AbortController();
    await checkAccountProfile(ID, 'acc-1', signal);
    expect(fetched.mock.calls[0]?.[1].signal).toBe(signal);
  });

  it('rejects a malformed reply and preserves an inconclusive result', async () => {
    answerWith(json(200, { profile: null }));
    await expect(checkAccountProfile(ID, 'acc-1')).resolves.toEqual({ profile: null });
    answerWith(json(200, { profile: { id: ID, network: 'instagram', handle: 'sam.art' } }));
    await expect(checkAccountProfile(ID, 'acc-1')).rejects.toMatchObject({ status: 502 });
  });
});
