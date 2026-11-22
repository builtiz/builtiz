import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectBluesky, ConnectRefused, disconnectSocialAccount, listSocialAccounts, moveTestNetworkPosts, refusalOf, SocialAccountsProblem } from './social-accounts-api';

const ID = '11111111-2222-4333-8444-555555555555';
const account = { id: ID, network: 'bluesky', handle: 'demo.bsky.social', name: 'Demo', state: 'connected', problem: null, connectedAt: '2026-11-20T10:00:00Z', onHold: 0 };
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
    expect(refusalOf(429, { message: 'That was too many tries.', problem: 'limited' })).toBe('limited');
    expect(refusalOf(429, null)).toBe('limited');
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

  it('is "could not connect" when nothing answers, or the answer has another shape', async () => {
    answerWith(new Error('offline'));
    await expect(connectBluesky({ handle: 'demo', appPassword: 'abcd-efgh-ijkl-mnop' }, 'acc-1')).rejects.toMatchObject({ problem: 'other' });
    answerWith(json(200, { account: { id: ID } }));
    await expect(connectBluesky({ handle: 'demo', appPassword: 'abcd-efgh-ijkl-mnop' }, 'acc-1')).rejects.toMatchObject({ problem: 'other' });
    answerWith(json(503, { message: 'Social accounts are not turned on.' }));
    await expect(connectBluesky({ handle: 'demo', appPassword: 'abcd-efgh-ijkl-mnop' }, 'acc-1')).rejects.toMatchObject({ problem: 'turned_off' });
  });
});

describe('the other calls', () => {
  it('read the list, checked against the shared shape', async () => {
    answerWith(json(200, { accounts: [account], turnedOn: true, onTestNetwork: 3 }));
    expect(await listSocialAccounts('acc-1')).toMatchObject({ accounts: [{ id: ID }], onTestNetwork: 3 });
    answerWith(json(200, { accounts: [{ id: ID }], turnedOn: true, onTestNetwork: 3 }));
    await expect(listSocialAccounts('acc-1')).rejects.toBeInstanceOf(SocialAccountsProblem);
    answerWith(new Error('offline'));
    await expect(listSocialAccounts('acc-1')).rejects.toMatchObject({ status: 0 });
  });

  it('disconnect by DELETE, and set the test network posts by POST, both from this app’s own page', async () => {
    let fetched = answerWith(json(200, { onHold: 4 }));
    expect(await disconnectSocialAccount(ID, 'acc-1')).toEqual({ onHold: 4 });
    expect(fetched.mock.calls[0]![0]).toBe(`/api/social-accounts/${ID}`);
    expect(fetched.mock.calls[0]![1].method).toBe('DELETE');
    expect(fetched.mock.calls[0]![1].headers).toMatchObject({ 'x-builtiz-client': 'web' });
    fetched = answerWith(json(200, { moved: 2 }));
    expect(await moveTestNetworkPosts(ID, 'acc-1')).toEqual({ moved: 2 });
    expect(fetched.mock.calls[0]![0]).toBe(`/api/social-accounts/${ID}/test-network-posts`);
    expect(fetched.mock.calls[0]![1].method).toBe('POST');
    answerWith(json(404, { message: 'gone' }));
    await expect(disconnectSocialAccount(ID, 'acc-1')).rejects.toMatchObject({ status: 404 });
  });
});
