import type { PictureRead, PostSummary, SocialAccount, SocialAccounts } from '@builtiz/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: Array<{ account: string | null | undefined; answer: (list: SocialAccounts) => void; fail: () => void }> = [];
let signedIn: string | null = 'acc-1';

const pictureReads: Array<{ avatarUrl: string; answer: (read: PictureRead) => void }> = [];
vi.mock('./social-accounts-api', () => ({
  readPictureAgain: (avatarUrl: string) => new Promise<PictureRead>((resolve) => pictureReads.push({ avatarUrl, answer: resolve })),
  listSocialAccounts: (account?: string | null) =>
    new Promise<SocialAccounts>((resolve, reject) => {
      calls.push({ account, answer: resolve, fail: () => reject(new Error('offline')) });
    }),
}));
vi.mock('./current-account', () => ({ currentAccount: () => signedIn }));

const store = await import('./social-accounts-store');
const { postsSeen } = await import('./posts-seen');
const { forgetFailedPictures, pictureFailed, usablePicture } = await import('./account-picture');

const account = (more: Partial<SocialAccount> = {}): SocialAccount => ({
  id: 'sa-1',
  network: 'bluesky',
  networkAccountId: 'network-id-1',
  handle: 'demo.bsky.social',
  name: 'Demo',
  senderName: null,
  avatarUrl: null,
  state: 'connected',
  problem: null,
  signInEndsAt: null,
  textMax: null,
  connectedAt: '2026-11-20T10:00:00Z',
  onHold: 0,
  ...more,
});
const answerOf = (accounts: SocialAccount[], more: Partial<SocialAccounts> = {}): SocialAccounts => ({ accounts, turnedOn: true, offered: ['bluesky'], onTestNetwork: 0, counted: [], ...more });
const heldPost = (accountId: string, state: 'needs_reconnecting' | 'disconnected' | 'connected'): PostSummary => ({
  id: `p-${accountId}`,
  draftId: 'd1',
  title: '',
  excerpt: '',
  state: 'on_hold',
  publishAt: '2026-11-23T17:00:00Z',
  postedAt: null,
  network: 'bluesky',
  socialAccount: { id: accountId, network: 'bluesky', handle: 'demo.bsky.social', name: '', state },
  url: null,
  problem: 'needs_reconnecting',
  changed: false,
  scheduledBy: null,
});
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A screen that shows the list: the first one reads it. */
async function open(list: SocialAccounts = answerOf([account()])) {
  const stop = store.subscribeForTest(() => undefined);
  calls.at(-1)!.answer(list);
  await tick();
  return stop;
}

beforeEach(() => {
  store.resetSocialAccountsStore();
  calls.length = 0;
  signedIn = 'acc-1';
});

describe('the social accounts in the browser', () => {
  it('are read once, for the account signed in, however many screens show them', async () => {
    store.subscribeForTest(() => undefined);
    expect(store.readForTest().status).toBe('loading');
    store.subscribeForTest(() => undefined);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.account).toBe('acc-1');
    calls[0]!.answer(answerOf([account()], { onTestNetwork: 2 }));
    await tick();
    expect(store.readForTest()).toMatchObject({ owner: 'acc-1', status: 'ready', turnedOn: true, onTestNetwork: 2, privateOnly: [] });
    store.subscribeForTest(() => undefined);
    expect(calls).toHaveLength(1);
  });

  it('keep the networks that post privately until they approve Builtiz (TikTok)', async () => {
    store.subscribeForTest(() => undefined);
    calls[0]!.answer(answerOf([], { privateOnly: ['tiktok'] }));
    await tick();
    expect(store.readForTest()).toMatchObject({ status: 'ready', privateOnly: ['tiktok'] });
  });

  it('say so when they could not be read, and are read again on Try again', async () => {
    store.subscribeForTest(() => undefined);
    calls[0]!.fail();
    await tick();
    expect(store.readForTest().status).toBe('failed');
    store.loadSocialAccounts();
    calls[1]!.answer(answerOf([]));
    await tick();
    expect(store.readForTest()).toMatchObject({ status: 'ready', accounts: [] });
  });

  it('a quiet read that fails keeps the list that was shown', async () => {
    await open();
    store.loadSocialAccounts(true);
    expect(store.readForTest().status).toBe('ready');
    calls[1]!.fail();
    await tick();
    expect(store.readForTest()).toMatchObject({ status: 'ready', accounts: [{ id: 'sa-1' }] });
  });

  it('a connect changes the one row at once: a new one at the end, a known one in its place; then reads once more behind it', async () => {
    await open(answerOf([account({ state: 'needs_reconnecting', problem: 'needs_reconnecting', onHold: 3 }), account({ id: 'sa-2', handle: 'second.bsky.social' })]));
    store.socialAccountConnected(account({ onHold: 1 }));
    expect(store.readForTest().accounts.map((row) => [row.id, row.state, row.onHold])).toEqual([
      ['sa-1', 'connected', 1],
      ['sa-2', 'connected', 0],
    ]);
    // The row is there before any answer; the quiet read behind it is for the counts beside the row.
    expect(store.readForTest().status).toBe('ready');
    expect(calls).toHaveLength(2);
    store.socialAccountConnected(account({ id: 'sa-3', handle: 'third.bsky.social' }));
    expect(store.readForTest().accounts.map((row) => row.id)).toEqual(['sa-1', 'sa-2', 'sa-3']);
    expect(calls).toHaveLength(3);
  });

  it('a list answer asked before a connect never brings the old row back', async () => {
    await open(answerOf([account({ state: 'needs_reconnecting', problem: 'needs_reconnecting', onHold: 3 })]));
    // A quiet read is on its way (a post was seen on hold) when the person reconnects.
    store.loadSocialAccounts(true);
    expect(calls).toHaveLength(2);
    store.socialAccountConnected(account());
    expect(calls).toHaveLength(3);
    // The old answer arrives late, with the row as it was before the reconnect.
    calls[1]!.answer(answerOf([account({ state: 'needs_reconnecting', problem: 'needs_reconnecting', onHold: 3 })]));
    await tick();
    expect(store.readForTest().accounts[0]).toMatchObject({ state: 'connected', onHold: 0 });
    // The read asked after the change is the one that counts.
    calls[2]!.answer(answerOf([account({ onHold: 1 })]));
    await tick();
    expect(store.readForTest().accounts[0]).toMatchObject({ state: 'connected', onHold: 1 });
  });

  it('a list answer asked before a disconnect, or before the test network posts were moved, never brings the old state back', async () => {
    await open(answerOf([account(), account({ id: 'sa-2', handle: 'second.bsky.social' })], { onTestNetwork: 4 }));
    store.loadSocialAccounts(true);
    store.socialAccountDisconnected('sa-2', 0);
    calls[1]!.answer(answerOf([account(), account({ id: 'sa-2', handle: 'second.bsky.social' })], { onTestNetwork: 4 }));
    await tick();
    expect(store.readForTest().accounts.map((row) => row.id)).toEqual(['sa-1']);
    store.testNetworkPostsMoved();
    calls[2]!.answer(answerOf([account()], { onTestNetwork: 4 }));
    await tick();
    expect(store.readForTest().onTestNetwork).toBe(0);
    // Each change read once more, quietly; the last of those reads is taken.
    expect(calls).toHaveLength(4);
    calls[3]!.answer(answerOf([account()], { onTestNetwork: 0 }));
    await tick();
    expect(store.readForTest()).toMatchObject({ status: 'ready', onTestNetwork: 0 });
  });

  it('a connect made while the first read is still on its way drops that read and reads again', async () => {
    store.subscribeForTest(() => undefined);
    expect(calls).toHaveLength(1);
    store.socialAccountConnected(account());
    expect(calls).toHaveLength(2);
    // The first answer was asked before the connect: it does not have the new row, and is dropped.
    calls[0]!.answer(answerOf([]));
    await tick();
    expect(store.readForTest().status).toBe('loading');
    calls[1]!.answer(answerOf([account()]));
    await tick();
    expect(store.readForTest().accounts.map((row) => row.id)).toEqual(['sa-1']);
  });

  it('a quiet read after a change that fails keeps the changed row', async () => {
    await open(answerOf([account({ state: 'needs_reconnecting' })]));
    store.socialAccountConnected(account());
    calls[1]!.fail();
    await tick();
    expect(store.readForTest()).toMatchObject({ status: 'ready', accounts: [{ id: 'sa-1', state: 'connected' }] });
  });

  it('a disconnect keeps the row, as disconnected, only while it has posts on hold', async () => {
    await open(answerOf([account(), account({ id: 'sa-2', handle: 'second.bsky.social' })]));
    store.socialAccountDisconnected('sa-1', 4);
    expect(store.readForTest().accounts[0]).toMatchObject({ id: 'sa-1', state: 'disconnected', problem: null, onHold: 4 });
    store.socialAccountDisconnected('sa-2', 0);
    expect(store.readForTest().accounts.map((row) => row.id)).toEqual(['sa-1']);
  });

  it('knows no post goes to the test network once they were set to post on a social account', async () => {
    await open(answerOf([account()], { onTestNetwork: 5 }));
    store.testNetworkPostsMoved();
    expect(store.readForTest().onTestNetwork).toBe(0);
  });

  it('are read again when a post is seen on hold for a reason the list does not know, once per reason', async () => {
    await open();
    postsSeen([heldPost('sa-1', 'needs_reconnecting')]);
    expect(calls).toHaveLength(2);
    // The same news again asks nothing more, even before the answer is here.
    postsSeen([heldPost('sa-1', 'needs_reconnecting')]);
    expect(calls).toHaveLength(2);
    calls[1]!.answer(answerOf([account({ state: 'needs_reconnecting', problem: 'needs_reconnecting', onHold: 1 })]));
    await tick();
    expect(store.readForTest().accounts[0]!.state).toBe('needs_reconnecting');
    postsSeen([heldPost('sa-1', 'needs_reconnecting')]);
    expect(calls).toHaveLength(2);
  });

  it('are not read again for posts that say nothing new', async () => {
    await open(answerOf([account({ state: 'disconnected', onHold: 2 })]));
    postsSeen([heldPost('sa-1', 'disconnected'), heldPost('sa-1', 'connected'), { ...heldPost('sa-1', 'needs_reconnecting'), state: 'scheduled' }]);
    expect(calls).toHaveLength(1);
  });

  it('wait for the list before an action that must know where a post goes', async () => {
    const waiting = store.socialAccountsRead();
    expect(calls).toHaveLength(1);
    calls[0]!.answer(answerOf([account()]));
    expect((await waiting)?.accounts).toHaveLength(1);
    expect((await store.socialAccountsRead())?.status).toBe('ready');
    expect(calls).toHaveLength(1);
  });

  it('answer nothing, not an old list, when they cannot be read', async () => {
    const waiting = store.socialAccountsRead();
    calls[0]!.fail();
    expect(await waiting).toBeNull();
    // Asked again the next time, not remembered as failed.
    const again = store.socialAccountsRead();
    expect(calls).toHaveLength(2);
    calls[1]!.answer(answerOf([]));
    expect((await again)?.status).toBe('ready');
  });
});

describe('everything kept in the browser belongs to an account', () => {
  it('is emptied at a sign-out, and an answer that arrives after it is dropped', async () => {
    await open();
    store.subscribeForTest(() => undefined);
    store.loadSocialAccounts(true);
    store.resetSocialAccountsStore();
    expect(store.readForTest()).toMatchObject({ owner: null, status: 'idle', accounts: [] });
    calls.at(-1)!.answer(answerOf([account()]));
    await tick();
    expect(store.readForTest().accounts).toEqual([]);
  });

  it('never shows one account the list of another: a new account reads its own', async () => {
    await open(answerOf([account()]));
    signedIn = 'acc-2';
    store.subscribeForTest(() => undefined);
    expect(store.readForTest()).toMatchObject({ owner: 'acc-2', status: 'loading', accounts: [] });
    expect(calls.at(-1)!.account).toBe('acc-2');
  });

  it('drops an answer that arrives after another account signed in', async () => {
    store.subscribeForTest(() => undefined);
    signedIn = 'acc-2';
    calls[0]!.answer(answerOf([account()]));
    await tick();
    expect(store.readForTest().accounts).toEqual([]);
  });

  it('ignores news about posts while the list is another account’s', async () => {
    await open();
    signedIn = 'acc-2';
    postsSeen([heldPost('sa-1', 'needs_reconnecting')]);
    expect(calls).toHaveLength(1);
  });
});

describe('a picture that did not load', () => {
  const OLD = 'https://cdn.example.test/old.png';
  const NEW = 'https://cdn.example.test/new.png';
  beforeEach(() => {
    pictureReads.length = 0;
    forgetFailedPictures();
  });

  it("asks for the account's picture to be read again, once, and the row shows the new one at once", async () => {
    const stop = await open(answerOf([account({ avatarUrl: OLD })]));
    pictureFailed(OLD);
    pictureFailed(OLD);
    expect(pictureReads.map((read) => read.avatarUrl)).toEqual([OLD]);
    pictureReads[0]!.answer({ socialAccount: { id: 'sa-1', avatarUrl: NEW } });
    await tick();
    expect(store.readForTest().accounts[0]!.avatarUrl).toBe(NEW);
    stop();
  });

  it("never asks about an address that is no social account's here (a page's sample, another person's)", async () => {
    const stop = await open(answerOf([account({ avatarUrl: OLD })]));
    pictureFailed('https://cdn.example.test/someone-else.png');
    expect(pictureReads).toHaveLength(0);
    stop();
  });

  it('asks about a picture that failed before the list was read, once the list is here', async () => {
    store.resetSocialAccountsStore();
    const stop = store.subscribeForTest(() => undefined);
    pictureFailed(OLD);
    expect(pictureReads).toHaveLength(0);
    calls.at(-1)!.answer(answerOf([account({ avatarUrl: OLD })]));
    await tick();
    expect(pictureReads.map((read) => read.avatarUrl)).toEqual([OLD]);
    stop();
  });

  it('sends the address as saved, though the picture shown is that address read as a URL', async () => {
    const saved = 'https://CDN.example.test/old.png';
    const stop = await open(answerOf([account({ avatarUrl: saved })]));
    pictureFailed(usablePicture(saved)!);
    expect(pictureReads.map((read) => read.avatarUrl)).toEqual([saved]);
    stop();
  });

  it('changes nothing when nothing was read', async () => {
    const stop = await open(answerOf([account({ avatarUrl: OLD })]));
    pictureFailed(OLD);
    pictureReads[0]!.answer({ socialAccount: null });
    await tick();
    expect(store.readForTest().accounts[0]!.avatarUrl).toBe(OLD);
    stop();
  });
});
