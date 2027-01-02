import type { SocialAccount } from '@builtiz/contracts';
import { describe, expect, it } from 'vitest';
import { comeBackPlace, beforeLeaving, CONNECT_NOTE, INSTAGRAM_NOTE, privateOnlyNote, connectButtonName, connectedBackWords, DISCORD_BOX, endsSoon, endsSoonBanner, readReturn, refusedBackWords, refusedReturnAction, returnPathOf, returnRepairAccount, signsInOnItsPage, untilWords } from './network-sign-in';
import { shownName } from './shown-name';

const NOW = Date.parse('2026-11-23T18:00:00Z');
const ZONE = 'America/Los_Angeles';
const ID = '11111111-2222-4333-8444-555555555555';
const days = (n: number) => new Date(NOW + n * 86_400_000).toISOString();
const linkedin = (more: Partial<SocialAccount> = {}): SocialAccount => ({
  id: ID,
  network: 'linkedin',
  networkAccountId: 'network-id-1',
  handle: '',
  name: 'Maya Chen',
  senderName: null,
  avatarUrl: null,
  state: 'connected',
  problem: null,
  connectedAt: days(-1),
  signInEndsAt: days(59),
  textMax: null,
  onHold: 0,
  ...more,
});

describe('naming an account', () => {
  it('by its @name where there is one, else by the name the person shows', () => {
    expect(shownName({ handle: 'demo.bsky.social', name: 'Demo' })).toBe('@demo.bsky.social');
    expect(shownName({ handle: '', name: 'Maya Chen' })).toBe('Maya Chen');
    expect(shownName({ handle: '', name: '  ' })).toBe('your account');
    // A disconnected YouTube channel, whose name and picture Builtiz deletes (YouTube's Developer Policies).
    expect(shownName({ handle: '', name: '', network: 'youtube' })).toBe('your YouTube account');
  });
});

describe('connecting on the network\'s own page', () => {
  it("says what Discord's page asks in a box before the person goes there, in Discord's own labels", () => {
    const sentences = [...DISCORD_BOX.steps.flatMap((step) => step.split(/(?<=\.) /)), DISCORD_BOX.after];
    const all = sentences.join(' ');
    for (const label of ['"Add to server"', '"Manage Server"', '"Add a webhook to"', '"Authorize"']) expect(all).toContain(label);
    expect(all).toContain("ask the Discord server's owner");
    expect(DISCORD_BOX.title).toBe('Connect Discord');
    expect(DISCORD_BOX.button).toBe('Continue to Discord');
    // One idea per sentence, and no "scroll down" (docs/ui-copy.md, rules 2 and 7).
    expect(all).not.toMatch(/scroll/i);
    for (const sentence of sentences) expect(sentence.split(' ').length).toBeLessThanOrEqual(20);
    // Each sentence names Discord, so none reads as Builtiz's own server or channel.
    for (const sentence of sentences) expect(sentence).toMatch(/Discord/);
    expect(DISCORD_BOX.after).toBe("Builtiz posts only what you schedule in that Discord channel, and can't read it.");
  });

  it('says once, under every network, what a network page may list and what Builtiz does', () => {
    // "At most": LinkedIn reads only the profile, Discord and Telegram read nothing; the line holds for every network.
    expect(CONNECT_NOTE).toBe("A network's page may list more than Builtiz uses. Builtiz posts only what you schedule, and reads at most your profile and newest posts.");
    for (const sentence of CONNECT_NOTE.split(/(?<=\.) /)) expect(sentence.split(' ').length).toBeLessThanOrEqual(20);
  });

  it('says, before a TikTok account is connected, that it must be private until TikTok approves Builtiz', () => {
    expect(privateOnlyNote('tiktok')).toBe('Until TikTok approves Builtiz, your TikTok account must be private, and your posts from Builtiz are visible only to you. You can make a post visible to others in the TikTok app.');
    for (const sentence of privateOnlyNote('tiktok').split(/(?<=\.) /)) expect(sentence.split(' ').length).toBeLessThanOrEqual(20);
  });

  it('names each network\'s connect button by what it adds: a first account, another account, or another place', () => {
    expect(connectButtonName('bluesky', false)).toBe('Connect Bluesky');
    expect(connectButtonName('bluesky', true)).toBe('Add another Bluesky account');
    // The tile shows "Discord" over "Channel": its name holds both words, as a voice command or a reader hears them.
    expect(connectButtonName('discord', false)).toBe('Connect Discord channel');
    expect(connectButtonName('discord', true)).toBe('Add another Discord channel');
    expect(connectButtonName('x', false)).toBe('Connect X');
  });

  it('is how LinkedIn connects, and Bluesky is not', () => {
    expect(signsInOnItsPage('linkedin')).toBe(true);
    expect(signsInOnItsPage('bluesky')).toBe(false);
    expect(beforeLeaving('linkedin')).toBe("LinkedIn's page lists creating, changing and deleting posts, which is how LinkedIn words this permission for every app. Builtiz posts only what you schedule, and reads your name and picture. LinkedIn asks you to sign in again every 60 days.");
    // Mastodon's page lists every scope Builtiz asks for; the line says why it reads posts, and nothing more.
    expect(beforeLeaving('mastodon')).toBe("Mastodon's page lists reading your posts and uploading media. Builtiz reads only your newest posts, to check that a post it sent arrived. It uploads only the images you add to a post. Builtiz posts only what you schedule, and reads your name and picture.");
    expect(beforeLeaving('x')).toBe("X's page lists reading your posts and uploading media. Builtiz reads only your newest posts, to check that a post it sent arrived. It uploads only the images you add to a post. Builtiz posts only what you schedule, and reads your name and picture.");
    // Threads: why it reads posts, and the 90 days a private profile has, which Threads does not say on its page.
    expect(beforeLeaving('threads')).toBe("Builtiz reads only your newest Threads posts, to check that a post it sent arrived. If your profile is private, Threads asks you to sign in again every 90 days. Builtiz posts only what you schedule, and reads your name and picture.");
  });

  it('comes back to the page the person left, without the parts the trip adds', () => {
    expect(returnPathOf({ pathname: '/calendar', search: '?post=abc&connected=x&again=1' })).toBe('/calendar?post=abc');
    expect(returnPathOf({ pathname: '/social-accounts', search: '' })).toBe('/social-accounts');
    const reconnect = `network=linkedin&problem=posting_not_allowed&repairAccount=${ID}`;
    expect(returnPathOf({ pathname: '/social-accounts', search: `?access=${ID}&${reconnect}&connect=1&reconnect=old&ref=source` })).toBe('/social-accounts?ref=source');
    expect(returnPathOf({ pathname: '/social-accounts', search: `?access=another&${reconnect}&connect=1&reconnect=old&ref=source` })).toBe('/social-accounts?ref=source');
    expect(returnPathOf({ pathname: '/social-accounts', search: `?access=${ID}&${reconnect}&newConnect=1` })).toBe('/social-accounts');
    expect(returnPathOf({ pathname: '/social-accounts', search: `?${reconnect}` })).toBe('/social-accounts');
    expect(returnPathOf({ pathname: '/social-accounts', search: '?connect=1' })).toBe('/social-accounts?connect=1');
  });

  it('reads what the address says happened', () => {
    expect(readReturn(`?network=linkedin&connected=${ID}&again=2&held=1`)).toEqual({ kind: 'connected', network: 'linkedin', accountId: ID, scheduledAgain: 2, stillOnHold: 1 });
    expect(readReturn('?network=linkedin&problem=canceled')).toEqual({ kind: 'refused', network: 'linkedin', problem: 'canceled' });
    expect(readReturn('?network=linkedin&problem=made_up')).toEqual({ kind: 'refused', network: 'linkedin', problem: 'other' });
    // With billing on, the plan's two refusals come back from a network's page too.
    expect(readReturn('?network=x&problem=needs_plan')).toEqual({ kind: 'refused', network: 'x', problem: 'needs_plan' });
    expect(refusedBackWords('x', 'needs_plan')).toEqual({ words: 'X needs a plan. Nothing was connected.', tryAgain: false });
    expect(refusedBackWords('linkedin', 'plan_accounts_used')).toEqual({ words: "Your plan's LinkedIn accounts are all connected. Nothing was connected. Disconnect one to connect another.", tryAgain: false });
    expect(readReturn('?connected=not-an-id')).toBeNull();
    expect(readReturn('?network=test&problem=canceled')).toBeNull();
    expect(readReturn('?post=1')).toBeNull();
    expect(readReturn(`?connected=${ID}`)).toBeNull();
    expect(readReturn(`?network=linkedin&connected=${ID}&again=-4&held=x`)).toMatchObject({ scheduledAgain: 0, stillOnHold: 0 });
  });

  it('explains when a connection or its availability changed during sign-in and leads to Social accounts', () => {
    for (const problem of ['not_offered', 'connection_changed'] as const) {
      const original = `?network=instagram&problem=${problem}`;
      for (const search of [original, `${original}&newConnect=1`, `${original}&repairAccount=${ID}`, `${original}&newConnect=1&repairAccount=${ID}`]) {
        const refused = readReturn(search);
        expect(refused).toEqual({ kind: 'refused', network: 'instagram', problem });
        if (refused?.kind !== 'refused') throw new Error('Expected an unavailable connection refusal');
        expect(refusedReturnAction(refused)).toBe('accounts');
        expect(refusedReturnAction({ ...refused, repairAccount: ID })).toBe('accounts');
        expect(refusedReturnAction({ ...refused, newConnect: true })).toBe('accounts');
      }
      expect(returnPathOf({ pathname: '/social-accounts', search: `${original}&reconnect=${ID}&newConnect=1` })).toBe('/social-accounts');
    }
    expect(refusedBackWords('instagram', 'not_offered')).toEqual({ words: 'Instagram connections are unavailable for this workspace. Nothing was connected.', tryAgain: false });
    expect(refusedBackWords('instagram', 'connection_changed')).toEqual({ words: 'This Instagram sign-in is no longer current. Nothing was connected.', tryAgain: false });
  });

  it('keeps retrying a new connection separate from recovering a verified reconnect', () => {
    const original = '?network=linkedin&problem=posting_not_allowed';
    const repair = readReturn(`${original}&repairAccount=${ID}`);
    if (repair?.kind !== 'refused') throw new Error('Expected a reconnect refusal');
    expect(repair.repairAccount).toBe(ID);
    expect(refusedReturnAction(repair)).toBe('account');
    expect(returnRepairAccount(repair, [linkedin()])).toEqual(linkedin());
    expect(returnRepairAccount(repair, [linkedin({ state: 'needs_reconnecting' })])?.id).toBe(ID);
    expect(returnRepairAccount(repair, [linkedin({ state: 'disconnected' })])).toBeUndefined();
    expect(returnRepairAccount(repair, [linkedin({ network: 'x' })])).toBeUndefined();
    expect(returnRepairAccount(repair, [linkedin({ id: 'different' })])).toBeUndefined();
    expect(refusedBackWords('linkedin', 'posting_not_allowed', true).words).toContain('Review your account permissions');
    expect(refusedReturnAction({ ...repair, problem: 'canceled' })).toBe('none');
    expect(refusedReturnAction({ ...repair, problem: 'took_too_long' })).toBe('account');

    for (const [search, action] of [
      [original, 'accounts'],
      [`${original}&newConnect=1`, 'retry'],
      ['?network=mastodon&problem=posting_not_allowed&newConnect=1', 'accounts'],
      [`${original}&newConnect=0`, 'accounts'],
      [`${original}&newConnect=1&newConnect=1`, 'accounts'],
      [`${original}&newConnect=1&repairAccount=${ID}`, 'accounts'],
      [`${original}&newConnect=1&repairAccount=not-an-id`, 'accounts'],
      [`${original}&newConnect=0&repairAccount=${ID}`, 'accounts'],
      [`${original}&repairAccount=/settings`, 'accounts'],
      [`${original}&repairAccount=`, 'accounts'],
      [`${original}&repairAccount=${ID}&repairAccount=${ID}`, 'accounts'],
      ['?network=linkedin&problem=took_too_long', 'accounts'],
      ['?network=linkedin&problem=other_account', 'accounts'],
      ['?network=linkedin&problem=canceled', 'none'],
    ] as const) {
      const refused = readReturn(search);
      if (refused?.kind !== 'refused') throw new Error('Expected a refusal');
      expect(refusedReturnAction(refused)).toBe(action);
    }
    expect(readReturn('?network=constructor&problem=canceled')).toBeNull();
  });

  it('says who was connected and until when, and what happened to posts on hold', () => {
    expect(connectedBackWords(linkedin(), { scheduledAgain: 0, stillOnHold: 0 }, ZONE, NOW).words).toBe('LinkedIn connected as Maya Chen until Thu, Jan 21, 2027.');
    const back = connectedBackWords(linkedin(), { scheduledAgain: 3, stillOnHold: 1 }, ZONE, NOW);
    expect(back).toEqual({ words: 'LinkedIn connected as Maya Chen until Thu, Jan 21, 2027. 3 posts are scheduled again. 1 post needs a new time.', newTimes: true });
  });

  it("says Threads' 90 days for a private profile when it connects, since no end is known until then", () => {
    const threads = linkedin({ network: 'threads', handle: 'maya', name: 'Maya', signInEndsAt: null });
    expect(connectedBackWords(threads, { scheduledAgain: 0, stillOnHold: 0 }, ZONE, NOW).words).toBe('Threads connected as @maya. If your profile is private, Threads asks you to sign in again every 90 days.');
    // Once the end is known, the date says it.
    expect(connectedBackWords({ ...threads, signInEndsAt: '2027-03-09T12:00:00Z' }, { scheduledAgain: 0, stillOnHold: 0 }, ZONE, NOW).words).not.toContain('90 days');
  });

  it('says why nothing was connected, in plain words, and when trying again helps', () => {
    expect(refusedBackWords('linkedin', 'canceled')).toEqual({ words: "You canceled on LinkedIn's page. Nothing was connected.", tryAgain: false });
    // X's code lasts 30 seconds and is used once, LinkedIn's longer: no length of time is named.
    expect(refusedBackWords('x', 'took_too_long')).toEqual({ words: 'That sign-in ran out of time, or was already used. Nothing was connected.', tryAgain: false });
    // Neither page lets a person allow less than all of it: the words never ask for a choice the page lacks.
    expect(refusedBackWords('linkedin', 'posting_not_allowed').words).toBe("LinkedIn didn't give Builtiz permission to post, so nothing was connected. Try again, and allow Builtiz on LinkedIn's page.");
    expect(refusedBackWords('x', 'posting_not_allowed').words).toBe("X didn't give Builtiz permission to post, so nothing was connected. Try again, and allow Builtiz on X's page.");
    // A plain Try again would connect the other person as a new account: the row's Reconnect is the way.
    expect(refusedBackWords('linkedin', 'other_account')).toMatchObject({ tryAgain: false });
    expect(refusedBackWords('linkedin', 'other_account').words).toContain('Sign out of LinkedIn');
    expect(refusedBackWords('linkedin', 'other').words).toBe("Builtiz couldn't reach LinkedIn. Nothing was connected. Try again in 1 minute.");
    // A suspended account, or a server that asks Builtiz to wait, is neither unreachable nor fixed in 1 minute.
    expect(readReturn('?network=mastodon&problem=account_cannot_post')).toEqual({ kind: 'refused', network: 'mastodon', problem: 'account_cannot_post' });
    expect(readReturn('?network=mastodon&problem=limited')).toEqual({ kind: 'refused', network: 'mastodon', problem: 'limited' });
    expect(refusedBackWords('mastodon', 'account_cannot_post')).toEqual({ words: "Mastodon says this account can't post right now. Nothing was connected. Check your account on Mastodon.", tryAgain: false });
    // X's sign-in limit runs 15 minutes.
    expect(refusedBackWords('x', 'limited').words).toBe('X asked Builtiz to wait. Nothing was connected. Try again in 15 minutes.');
    expect(refusedBackWords('mastodon', 'limited')).toEqual({ words: 'Mastodon asked Builtiz to wait. Nothing was connected. Try again in 10 minutes.', tryAgain: false });
    for (const problem of ['canceled', 'took_too_long', 'posting_not_allowed', 'other_account', 'account_cannot_post', 'limited', 'other'] as const) {
      expect(refusedBackWords('linkedin', problem).words).not.toMatch(/token|OAuth|error|invalid/i);
    }
  });
  it('asks for one channel if YouTube returned several', () => {
    expect(readReturn('?network=youtube&problem=several_accounts')).toEqual({ kind: 'refused', network: 'youtube', problem: 'several_accounts' });
    expect(refusedBackWords('youtube', 'several_accounts')).toEqual({ words: 'We found more than one YouTube channel. Nothing was connected. Try again and choose one.', tryAgain: true });
  });
  it('says why Instagram connected nothing: no professional account shared, or several, and both can be tried again', () => {
    expect(readReturn('?network=instagram&problem=no_professional_account')).toEqual({ kind: 'refused', network: 'instagram', problem: 'no_professional_account' });
    expect(readReturn('?network=instagram&problem=several_accounts')).toEqual({ kind: 'refused', network: 'instagram', problem: 'several_accounts' });
    expect(readReturn('?network=instagram&problem=already_connected')).toEqual({ kind: 'refused', network: 'instagram', problem: 'already_connected' });
    expect(refusedBackWords('instagram', 'already_connected')).toEqual({ words: "The Instagram account you shared is connected already, so nothing changed. To connect another, pick it on Meta's page.", tryAgain: true });
    expect(refusedBackWords('instagram', 'no_professional_account')).toEqual({
      words: "Instagram didn't share a business or creator account, so nothing was connected. Builtiz posts only to those. In Instagram's settings, choose \"Account type and tools\" to switch, then try again.",
      tryAgain: true,
    });
    expect(refusedBackWords('instagram', 'several_accounts')).toEqual({ words: 'You shared more than one Instagram account, so nothing was connected. Try again, and pick one account. Each account is connected on its own.', tryAgain: true });
    expect(INSTAGRAM_NOTE).toContain('business and creator accounts');
  });
});

describe('the end of a sign-in', () => {
  it('is said on the row, and from 7 days before asks for a reconnect', () => {
    expect(untilWords(linkedin(), ZONE, NOW)).toBe('Signed in until Thu, Jan 21, 2027.');
    expect(endsSoon(linkedin({ signInEndsAt: days(8) }), NOW)).toBe(false);
    expect(endsSoon(linkedin({ signInEndsAt: days(7) }), NOW)).toBe(true);
    expect(untilWords(linkedin({ signInEndsAt: days(3) }), ZONE, NOW)).toBe('LinkedIn asks you to sign in again by Thu, Nov 26.');
    // Bluesky's has no end, and an account that is not connected says nothing of it.
    expect(untilWords(linkedin({ network: 'bluesky', signInEndsAt: null }), ZONE, NOW)).toBeNull();
    expect(untilWords(linkedin({ state: 'needs_reconnecting' }), ZONE, NOW)).toBeNull();
  });

  it('puts the soonest one in the banner', () => {
    expect(endsSoonBanner([linkedin()], ZONE, NOW)).toBeNull();
    const banner = endsSoonBanner([linkedin({ id: 'a', signInEndsAt: days(6) }), linkedin({ id: 'b', name: 'Sam', signInEndsAt: days(2) })], ZONE, NOW);
    expect(banner).toEqual({ words: 'LinkedIn asks you to sign in again by Wed, Nov 25, so Builtiz can keep posting as Sam.', accountId: 'b' });
  });
});

describe('the return never opens another form', () => {
  it('uses no part of the address that Social accounts reads to open the Bluesky form', async () => {
    const { RETURN_NAMES } = await import('./network-sign-in');
    expect(RETURN_NAMES).not.toContain('connect');
    expect(RETURN_NAMES).not.toContain('reconnect');
  });
});

describe('the place to come back to from a network', () => {
  it("is read after the open draft is saved, so a new post's first save gives the address its id", async () => {
    const where = { pathname: '/drafts/new', search: '?connected=x' };
    const flush = async () => {
      where.pathname = '/drafts/0b3c2d1e-0000-4000-8000-000000000001';
    };
    expect(await comeBackPlace(flush, () => where)).toBe('/drafts/0b3c2d1e-0000-4000-8000-000000000001');
  });

  it('a save that fails still leaves: the words stay kept in this browser', async () => {
    const flush = async () => {
      throw new Error('offline');
    };
    expect(await comeBackPlace(flush, () => ({ pathname: '/calendar', search: '?view=week&network=x' }))).toBe('/calendar?view=week');
  });

  it("names the saved draft even when the address has not caught up yet (a new post in the Calendar's panel)", async () => {
    const ID = '0b3c2d1e-0000-4000-8000-000000000002';
    const still = async () => {};
    // The panel's address changes through the router, after the save: it still says new.
    expect(await comeBackPlace(still, () => ({ pathname: '/calendar', search: '?view=week&date=2026-12-16&new=next' }), () => ID)).toBe(`/calendar?view=week&date=2026-12-16&post=${ID}`);
    expect(await comeBackPlace(still, () => ({ pathname: '/drafts/new', search: '' }), () => ID)).toBe(`/drafts/${ID}`);
    // A draft that already has its address, or nothing open, keeps the address as it is.
    expect(await comeBackPlace(still, () => ({ pathname: '/calendar', search: `?view=week&post=${ID}` }), () => ID)).toBe(`/calendar?view=week&post=${ID}`);
    expect(await comeBackPlace(still, () => ({ pathname: '/drafts/new', search: '' }), () => null)).toBe('/drafts/new');
    expect(await comeBackPlace(still, () => ({ pathname: '/social-accounts', search: '' }), () => ID)).toBe('/social-accounts');
  });
});
