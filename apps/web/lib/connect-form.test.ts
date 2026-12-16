import type { SocialAccount } from '@builtiz/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bannerFor, bannerShownAt, closeConnectForm, closeNetworkPicker, formAsked, openConnectForm, openNetworkPicker, readFormForTest, readPickerForTest, reconnectAddress } from './connect-form';
import { goToNetworkSignIn } from './network-sign-in-go';

// The trip to a network's page, which leaves the page in a browser: only whether it was asked for is checked here.
vi.mock('./network-sign-in-go', () => ({ goToNetworkSignIn: vi.fn(async () => undefined) }));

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

describe('the banner on every screen', () => {
  it('is not there while every social account is connected or disconnected', () => {
    expect(bannerFor([])).toBeNull();
    expect(bannerFor([account(), account({ id: 'sa-2', state: 'disconnected', onHold: 2 })])).toBeNull();
  });

  it('names the one account that needs reconnecting, says how many posts are on hold, and opens its form right here', () => {
    const waiting = account({ state: 'needs_reconnecting', problem: 'needs_reconnecting' });
    expect(bannerFor([waiting])).toEqual({ words: 'Bluesky (@demo.bsky.social) needs reconnecting.', button: 'Reconnect', accountId: 'sa-1', href: null });
    expect(bannerFor([{ ...waiting, onHold: 1 }])?.words).toBe('Bluesky (@demo.bsky.social) needs reconnecting. 1 post is on hold.');
    expect(bannerFor([{ ...waiting, onHold: 3 }])?.words).toBe('Bluesky (@demo.bsky.social) needs reconnecting. 3 posts are on hold.');
  });

  it('counts several, and leads to the list', () => {
    const waiting = [account({ state: 'needs_reconnecting', onHold: 1 }), account({ id: 'sa-2', state: 'needs_reconnecting', onHold: 2 })];
    expect(bannerFor(waiting)).toEqual({ words: '2 social accounts need reconnecting. 3 posts are on hold.', button: 'See social accounts', accountId: null, href: '/social-accounts' });
  });

  it('is hidden on the Social accounts screen, whose rows already say it', () => {
    expect(bannerShownAt('/social-accounts')).toBe(false);
    expect(bannerShownAt('/')).toBe(true);
    expect(bannerShownAt('/calendar')).toBe(true);
    expect(bannerShownAt('/drafts/abc')).toBe(true);
  });
});

describe('what an address opens', () => {
  const accounts = [account(), account({ id: 'sa-2', state: 'needs_reconnecting' }), account({ id: 'sa-3', state: 'disconnected', onHold: 1 })];

  it('opens nothing and changes nothing when the address asks for nothing', () => {
    expect(formAsked({ reconnect: null, connect: null }, accounts, true)).toEqual({ open: null, clear: false });
  });

  it('opens the form for the person’s own account, in any state', () => {
    for (const id of ['sa-1', 'sa-2', 'sa-3']) expect(formAsked({ reconnect: id, connect: null }, accounts, true)).toEqual({ open: { accountId: id }, clear: true });
    expect(reconnectAddress('sa-2')).toBe('/social-accounts?reconnect=sa-2');
  });

  it('opens nothing for an id the list does not hold, and takes the parameter away', () => {
    expect(formAsked({ reconnect: 'someone-else', connect: null }, accounts, true)).toEqual({ open: null, clear: true });
    expect(formAsked({ reconnect: '', connect: null }, accounts, true)).toEqual({ open: null, clear: true });
  });

  it('opens the form for a new social account', () => {
    expect(formAsked({ reconnect: null, connect: '1' }, accounts, true)).toEqual({ open: { accountId: null }, clear: true });
  });

  it('opens nothing where social accounts are turned off', () => {
    expect(formAsked({ reconnect: 'sa-2', connect: null }, accounts, false)).toEqual({ open: null, clear: true });
    expect(formAsked({ reconnect: null, connect: '1' }, accounts, false)).toEqual({ open: null, clear: true });
  });
});

describe('the networks to connect, over the post', () => {
  afterEach(() => {
    closeConnectForm();
    closeNetworkPicker();
    vi.mocked(goToNetworkSignIn).mockClear();
  });

  it('gives way to the form of the network pressed, and the form gives the keyboard back to what opened the networks', () => {
    openNetworkPicker();
    expect(readPickerForTest()).not.toBeNull();
    openConnectForm(null, 'bluesky');
    expect(readPickerForTest()).toBeNull();
    expect(readFormForTest()).toMatchObject({ accountId: null, network: 'bluesky', opener: null });
  });

  it("stays while the browser leaves for a network's own page, which says it is opening", async () => {
    openNetworkPicker();
    openConnectForm(null, 'linkedin');
    expect(readFormForTest()).toBeNull();
    expect(readPickerForTest()).not.toBeNull();
    await vi.waitFor(() => expect(goToNetworkSignIn).toHaveBeenCalledWith('linkedin', null));
  });
});

describe('the one connect form', () => {
  afterEach(() => {
    closeConnectForm();
    vi.mocked(goToNetworkSignIn).mockClear();
  });

  it('opens for one social account at a time, and each opening is a form of its own', () => {
    openConnectForm('sa-2');
    const first = readFormForTest();
    expect(first).toMatchObject({ accountId: 'sa-2', opener: null });
    openConnectForm(null);
    expect(readFormForTest()).toBe(first);
    closeConnectForm();
    expect(readFormForTest()).toBeNull();
    openConnectForm(null);
    expect(readFormForTest()?.accountId).toBeNull();
    expect(readFormForTest()?.turn).toBe(first!.turn + 1);
  });

  it("opens Discord's box first for a new Discord channel: its page asks for steps a person must know before going", async () => {
    openConnectForm(null, 'discord');
    expect(readFormForTest()).toMatchObject({ accountId: null, network: 'discord' });
    // The trip would start after an import: wait past it, so "not called" means it never started.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(goToNetworkSignIn).not.toHaveBeenCalled();
  });

  it("sends a Discord reconnect straight to Discord's page, from the banner or a post: the person has seen the steps once", async () => {
    openConnectForm('sa-9', 'discord');
    expect(readFormForTest()).toBeNull();
    await vi.waitFor(() => expect(goToNetworkSignIn).toHaveBeenCalledWith('discord', 'sa-9'));
  });
});
