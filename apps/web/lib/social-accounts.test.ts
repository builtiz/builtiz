import type { Connected, Post, SocialAccount } from '@builtiz/contracts';
import { describe, expect, it } from 'vitest';
import {
  bannerFor,
  canChangeAccount,
  checkBeforeSending,
  chipName,
  chosenAccount,
  connectedWords,
  countWords,
  disconnectedWords,
  disconnectQuestion,
  emptiesPassword,
  FAILED_LINE,
  fieldOf,
  formKind,
  formWords,
  heldPastItsTime,
  looksLikeAppPassword,
  networkOf,
  onHoldCount,
  placeFor,
  placeLine,
  postLine,
  postPlaceLine,
  problemWords,
  rowNote,
  rowWords,
  scheduledFor,
  shownHandle,
  testNetworkNote,
  testNetworkNotice,
  testPostsMovedWords,
  textCount,
  type FormProblem,
} from './social-accounts';

const NOW = Date.parse('2026-11-22T18:00:00Z');
const ZONE = 'America/Los_Angeles';

const account = (more: Partial<SocialAccount> = {}): SocialAccount => ({
  id: 'sa-1',
  network: 'bluesky',
  handle: 'demo.bsky.social',
  name: 'Demo Builder',
  state: 'connected',
  problem: null,
  connectedAt: '2026-11-20T10:00:00Z',
  onHold: 0,
  ...more,
});

const post = (more: Partial<Post> = {}): Post => ({
  id: 'p1',
  draftId: 'd1',
  title: '',
  text: 'Hello',
  state: 'scheduled',
  publishAt: '2026-11-23T17:00:00Z',
  postedAt: null,
  network: 'bluesky',
  socialAccount: { id: 'sa-1', network: 'bluesky', handle: 'demo.bsky.social', state: 'connected' },
  url: null,
  problem: null,
  changed: false,
  ...more,
});

describe('the connect form, before anything is sent', () => {
  it('takes only a password with the shape of an app password: four groups of four letters or digits 2 to 7', () => {
    expect(looksLikeAppPassword('abcd-efgh-ijkl-mnop')).toBe(true);
    expect(looksLikeAppPassword('  ABCD-2345-ijkl-6767 ')).toBe(true);
    for (const typed of ['hunter2hunter2', 'abcd-efgh-ijkl', 'abcd-efgh-ijkl-mnop-qrst', 'abcdefghijklmnop', 'abcd-efgh-ijkl-mno1', 'abcd-efgh-ijkl-mno8', 'abcd efgh ijkl mnop', '']) {
      expect([typed, looksLikeAppPassword(typed)]).toEqual([typed, false]);
    }
  });

  it('treats any other password as the main password, and sends nothing', () => {
    expect(checkBeforeSending({ handle: 'demo.bsky.social', appPassword: 'My-Main-Password-1' })).toEqual({ ok: false, problem: 'main_password' });
    expect(checkBeforeSending({ handle: 'demo.bsky.social', appPassword: '' })).toEqual({ ok: false, problem: 'no_password' });
  });

  it('asks for a handle first, and trims what it sends', () => {
    expect(checkBeforeSending({ handle: '  ', appPassword: 'abcd-efgh-ijkl-mnop' })).toEqual({ ok: false, problem: 'no_handle' });
    expect(checkBeforeSending({ handle: 'two words', appPassword: 'abcd-efgh-ijkl-mnop' })).toEqual({ ok: false, problem: 'handle_shape' });
    expect(checkBeforeSending({ handle: '  @Demo ', appPassword: ' abcd-efgh-ijkl-mnop ' })).toEqual({ ok: true, handle: '@Demo', appPassword: 'abcd-efgh-ijkl-mnop' });
  });

  it('names a handle back the way the person knows it: a pasted @name, a name with no dot, or a profile address', () => {
    expect(shownHandle('@Demo.bsky.social')).toBe('demo.bsky.social');
    expect(shownHandle('demo')).toBe('demo.bsky.social');
    expect(shownHandle('https://bsky.app/profile/demo.example.com')).toBe('demo.example.com');
    expect(shownHandle(' https://bsky.app/profile/demo.bsky.social/post/3abc ')).toBe('demo.bsky.social');
    expect(shownHandle('')).toBe('');
    expect(shownHandle('@')).toBe('');
    expect(shownHandle('not a handle')).toBe('');
    expect(shownHandle('bad_name')).toBe('');
  });
});

describe('what the connect form says for each problem', () => {
  const words = (problem: FormProblem, typed = 'demo') => problemWords(problem, typed);

  it('has one sentence per problem, with the handle as typed', () => {
    expect(words('handle_not_found')).toBe("We couldn't find @demo.bsky.social. Check the spelling.");
    expect(words('handle_shape', '@wrong.example.com')).toBe("We couldn't find @wrong.example.com. Check the spelling.");
    expect(words('handle_shape', 'not a handle')).toBe('Enter your Bluesky handle, like name.bsky.social.');
    expect(words('no_handle', '')).toBe('Enter your Bluesky handle, like name.bsky.social.');
    expect(words('main_password')).toBe('That looks like your main Bluesky password. Use an app password instead.');
    expect(words('no_password')).toBe('Paste an app password from Bluesky.');
    expect(words('app_password_refused')).toBe('Bluesky refused this app password. Make a new one in Bluesky and paste it here.');
    expect(words('account_cannot_post')).toBe("Bluesky says this account can't be used right now.");
    expect(words('limited')).toBe('Bluesky asked us to wait. Try again in 5 minutes.');
    expect(words('network_unreachable')).toBe('Builtiz could not reach Bluesky. Try again in 1 minute.');
    expect(words('turned_off')).toBe('Social accounts are not turned on for this copy of Builtiz.');
    expect(words('other')).toBe('Builtiz could not connect right now. Nothing was connected. Try again in 1 minute.');
  });

  it('puts each problem beside the field it is about, and empties only a password Bluesky will not take', () => {
    expect((['handle_shape', 'handle_not_found', 'no_handle'] as const).map(fieldOf)).toEqual(['handle', 'handle', 'handle']);
    expect((['main_password', 'app_password_refused', 'no_password'] as const).map(fieldOf)).toEqual(['password', 'password', 'password']);
    expect((['account_cannot_post', 'limited', 'network_unreachable', 'turned_off', 'other'] as const).map(fieldOf)).toEqual([null, null, null, null, null]);
    expect((['main_password', 'app_password_refused'] as const).map(emptiesPassword)).toEqual([true, true]);
    expect((['handle_not_found', 'limited', 'network_unreachable', 'other', 'no_password'] as const).map(emptiesPassword)).toEqual([false, false, false, false, false]);
  });

  it('never shows a code: every sentence is plain words', () => {
    const all: FormProblem[] = ['handle_not_found', 'handle_shape', 'main_password', 'app_password_refused', 'account_cannot_post', 'limited', 'network_unreachable', 'no_handle', 'no_password', 'turned_off', 'other'];
    for (const problem of all) expect(problemWords(problem, 'demo')).not.toMatch(/_|\d{3}/);
  });

  it('is titled for what it does', () => {
    expect(formWords(formKind(null), '')).toEqual({ title: 'Connect Bluesky', button: 'Connect' });
    expect(formWords(formKind(account({ state: 'needs_reconnecting' })), 'demo.bsky.social')).toEqual({ title: 'Reconnect @demo.bsky.social', button: 'Reconnect' });
    expect(formWords(formKind(account({ state: 'connected' })), 'demo.bsky.social')).toEqual({ title: 'Reconnect @demo.bsky.social', button: 'Reconnect' });
    expect(formWords(formKind(account({ state: 'disconnected' })), 'demo.bsky.social')).toEqual({ title: 'Connect @demo.bsky.social again', button: 'Connect' });
  });
});

describe('the messages after a connect', () => {
  const connected = (more: Partial<Connected> = {}): Connected => ({ account: account(), scheduledAgain: 0, nextAt: null, stillOnHold: 0, ...more });

  it('a first connect says where new posts will post', () => {
    expect(connectedWords(connected(), false, ZONE, NOW)).toEqual({ first: 'Connected @demo.bsky.social. New posts will post on Bluesky.', stillOnHold: null });
  });

  it('a reconnect says how many posts on hold are scheduled again, and when the next one posts, in the account zone', () => {
    expect(connectedWords(connected({ scheduledAgain: 3, nextAt: '2026-11-24T17:00:00Z' }), true, ZONE, NOW).first).toBe(
      'Reconnected @demo.bsky.social. 3 posts on hold are scheduled again. The next one posts on Tue, Nov 24, 9:00 AM (Los Angeles time).',
    );
    expect(connectedWords(connected({ scheduledAgain: 1, nextAt: '2026-11-24T17:00:00Z' }), true, ZONE, NOW).first).toBe(
      'Reconnected @demo.bsky.social. 1 post on hold is scheduled again. It posts on Tue, Nov 24, 9:00 AM (Los Angeles time).',
    );
    expect(connectedWords(connected(), true, ZONE, NOW).first).toBe('Reconnected @demo.bsky.social. Builtiz can post on Bluesky again.');
  });

  it('says which posts stay on hold because their time passed, by the plural rule', () => {
    expect(connectedWords(connected({ stillOnHold: 2 }), true, ZONE, NOW).stillOnHold).toBe('2 posts are still on hold because their time passed.');
    expect(connectedWords(connected({ stillOnHold: 1 }), true, ZONE, NOW).stillOnHold).toBe('1 post is still on hold because its time passed.');
  });
});

describe('a row of the list', () => {
  it('says Connected quietly, and offers Disconnect', () => {
    expect(rowWords(account())).toEqual({ state: 'Connected', needsYou: false, line: null, button: null, canDisconnect: true });
  });

  it('needs the person when it needs reconnecting, with Reconnect on the row', () => {
    expect(rowWords(account({ state: 'needs_reconnecting', problem: 'needs_reconnecting', onHold: 4 }))).toEqual({ state: 'Needs reconnecting', needsYou: true, line: '4 posts on hold', button: 'Reconnect', canDisconnect: true });
    expect(rowWords(account({ state: 'needs_reconnecting', problem: 'account_cannot_post', onHold: 4 })).line).toBe("Bluesky says this account can't post right now.");
  });

  it('a disconnected one says how many posts are on hold, and offers Connect again', () => {
    expect(rowWords(account({ state: 'disconnected', onHold: 1 }))).toEqual({ state: 'Disconnected', needsYou: false, line: '1 post on hold', button: 'Connect again', canDisconnect: false });
    expect(onHoldCount(0)).toBeNull();
    expect(onHoldCount(12)).toBe('12 posts on hold');
  });
});

describe('scheduled posts that go to the test network although an account is connected', () => {
  it('are named with one button, which names the oldest account when there are several', () => {
    expect(testNetworkNotice([account()], 3)).toEqual({ words: '3 scheduled posts are not set to post on Bluesky.', button: 'Post them on Bluesky', accountId: 'sa-1' });
    expect(testNetworkNotice([account()], 1)).toEqual({ words: '1 scheduled post is not set to post on Bluesky.', button: 'Post it on Bluesky', accountId: 'sa-1' });
    expect(testNetworkNotice([account(), account({ id: 'sa-2', handle: 'second.bsky.social' })], 3)?.button).toBe('Post them on @demo.bsky.social');
  });

  it('are not mentioned with none, or with no connected account to move them to', () => {
    expect(testNetworkNotice([account()], 0)).toBeNull();
    expect(testNetworkNotice([], 3)).toBeNull();
    expect(testNetworkNotice([account({ state: 'needs_reconnecting' }), account({ id: 'sa-2', state: 'disconnected' })], 3)).toBeNull();
  });

  it('answer how many were changed', () => {
    expect(testPostsMovedWords(3, account())).toBe('3 posts will post on Bluesky at their times.');
    expect(testPostsMovedWords(1, account())).toBe('1 post will post on Bluesky at its time.');
    expect(testPostsMovedWords(0, account())).toBe('No scheduled post needed this. Nothing was changed.');
  });

  it('are explained under Change time', () => {
    expect(testNetworkNote('bluesky', 1)).toBeNull();
    expect(testNetworkNote('test', 0)).toBe('No social account is connected yet. Builtiz posts to a test network, so nothing appears on X, LinkedIn or Bluesky.');
    expect(testNetworkNote('test', 1)).toBe('This post goes to the test network, so it will not appear on Bluesky. Open it to choose a social account.');
  });
});

describe('Disconnect', () => {
  it('asks first, naming the account and how many posts will be on hold', () => {
    expect(disconnectQuestion(account(), 3)).toEqual({
      title: 'Disconnect @demo.bsky.social on Bluesky?',
      body: 'Its 3 scheduled posts will be on hold, not deleted. Connect it again to schedule them.',
      tip: 'If you only need a new app password, use Reconnect.',
      confirm: 'Disconnect',
      keep: 'Keep connected',
    });
    expect(disconnectQuestion(account(), 1).body).toBe('Its 1 scheduled post will be on hold, not deleted. Connect it again to schedule it.');
    expect(disconnectQuestion(account(), 0).body).toBe('Builtiz will no longer post to it. Posts already posted stay on Bluesky.');
  });

  it('is worded without a number when the number is not known exactly', () => {
    expect(disconnectQuestion(account(), null).body).toBe('Its scheduled posts will be on hold, not deleted. Connect it again to schedule them.');
  });

  it('knows the number only from a Scheduled list read to its end', () => {
    const rows = [post(), post({ id: 'p2' }), post({ id: 'p3', state: 'posting' }), post({ id: 'p4', network: 'test', socialAccount: null }), post({ id: 'p5', socialAccount: { id: 'sa-2', network: 'bluesky', handle: 'second.bsky.social', state: 'connected' } })];
    expect(scheduledFor('sa-1', { complete: true, posts: rows }, NOW)).toBe(2);
    expect(scheduledFor('sa-1', { complete: false, posts: rows }, NOW)).toBeNull();
    expect(scheduledFor('sa-9', { complete: true, posts: rows }, NOW)).toBe(0);
    // A post whose time has come may have posted since the list was read: it is not counted.
    expect(scheduledFor('sa-1', { complete: true, posts: rows }, Date.parse('2026-11-24T00:00:00Z'))).toBe(0);
  });

  it('answers what happened', () => {
    expect(disconnectedWords('demo.bsky.social', 3)).toBe('Disconnected @demo.bsky.social. 3 posts are on hold.');
    expect(disconnectedWords('demo.bsky.social', 1)).toBe('Disconnected @demo.bsky.social. 1 post is on hold.');
    expect(disconnectedWords('demo.bsky.social', 0)).toBe('Disconnected @demo.bsky.social.');
  });
});

describe('the banner on every screen', () => {
  it('is not shown while nothing needs reconnecting', () => {
    expect(bannerFor([])).toBeNull();
    expect(bannerFor([account(), account({ id: 'sa-2', state: 'disconnected', onHold: 2 })])).toBeNull();
  });

  it('names the one account that needs reconnecting and its posts on hold, with Reconnect', () => {
    expect(bannerFor([account({ state: 'needs_reconnecting', onHold: 4 })])).toEqual({ words: 'Bluesky (@demo.bsky.social) needs reconnecting. 4 posts are on hold.', button: 'Reconnect', href: '/social-accounts?reconnect=sa-1' });
    expect(bannerFor([account({ state: 'needs_reconnecting', onHold: 1 })])?.words).toBe('Bluesky (@demo.bsky.social) needs reconnecting. 1 post is on hold.');
    expect(bannerFor([account({ state: 'needs_reconnecting', onHold: 0 })])?.words).toBe('Bluesky (@demo.bsky.social) needs reconnecting.');
  });

  it('counts several, and leads to the list', () => {
    const two = [account({ state: 'needs_reconnecting', onHold: 4 }), account({ id: 'sa-2', state: 'needs_reconnecting', onHold: 1 }), account({ id: 'sa-3' })];
    expect(bannerFor(two)).toEqual({ words: '2 social accounts need reconnecting. 5 posts are on hold.', button: 'See social accounts', href: '/social-accounts' });
    expect(bannerFor(two.map((row) => ({ ...row, onHold: 0 })))?.words).toBe('2 social accounts need reconnecting.');
  });

  it('is at most 2 sentences', () => {
    const words = bannerFor([account({ state: 'needs_reconnecting', onHold: 4 })])!.words;
    expect(words.split('. ').length).toBeLessThanOrEqual(2);
  });
});

describe('where a new post goes', () => {
  const second = account({ id: 'sa-2', handle: 'second.bsky.social' });

  it('is the test network with no connected account', () => {
    expect(chosenAccount([], null)).toBeNull();
    expect(chosenAccount([account({ state: 'needs_reconnecting' }), account({ id: 'sa-2', state: 'disconnected' })], 'sa-1')).toBeNull();
    expect(chipName(null)).toBe('Test network');
  });

  it('is the one connected account, with nothing to choose', () => {
    expect(chosenAccount([account()], null)?.id).toBe('sa-1');
    expect(chipName(account())).toBe('@demo.bsky.social');
  });

  it('is the remembered account while it is connected, else the oldest connected one', () => {
    expect(chosenAccount([account(), second], 'sa-2')?.id).toBe('sa-2');
    expect(chosenAccount([account(), second], null)?.id).toBe('sa-1');
    expect(chosenAccount([account(), { ...second, state: 'needs_reconnecting' }], 'sa-2')?.id).toBe('sa-1');
    expect(chosenAccount([account(), second], 'gone')?.id).toBe('sa-1');
  });

  it('a post scheduled again goes back to its own account while that is connected, unless another was picked', () => {
    const failed = post({ state: 'failed', socialAccount: { id: 'sa-2', network: 'bluesky', handle: 'second.bsky.social', state: 'connected' } });
    expect(placeFor(failed, [account(), second], null)?.id).toBe('sa-2');
    expect(placeFor(failed, [account(), second], null, 'sa-1')?.id).toBe('sa-1');
    expect(placeFor(failed, [account(), { ...second, state: 'disconnected' }], null)?.id).toBe('sa-1');
    expect(placeFor(null, [account(), second], 'sa-2')?.id).toBe('sa-2');
    expect(placeFor(null, [], null)).toBeNull();
  });

  it('a scheduled post can change account with 2 or more connected, or from the test network once one is connected', () => {
    expect(canChangeAccount(post(), 1)).toBe(false);
    expect(canChangeAccount(post(), 2)).toBe(true);
    expect(canChangeAccount(post({ network: 'test', socialAccount: null }), 1)).toBe(true);
    expect(canChangeAccount(post({ network: 'test', socialAccount: null }), 0)).toBe(false);
    expect(canChangeAccount(post({ state: 'posting' }), 2)).toBe(false);
    expect(canChangeAccount(post({ state: 'on_hold' }), 2)).toBe(false);
  });

  it('says where the post will appear under the date and time', () => {
    expect(placeLine(null)).toBe('No social account is connected yet, so this will not appear on X, LinkedIn or Bluesky.');
    expect(placeLine(account())).toBe('This will post on Bluesky as @demo.bsky.social.');
    expect(postPlaceLine(post(), 1)).toBe('This will post on Bluesky as @demo.bsky.social.');
    expect(postPlaceLine(post({ network: 'test', socialAccount: null }), 0)).toBe('No social account is connected yet, so this will not appear on X, LinkedIn or Bluesky.');
    // Social accounts exist, but none is connected now: "yet" would not be true.
    expect(placeLine(null, 2)).toBe('No social account is connected right now, so this will not appear on Bluesky.');
    expect(postPlaceLine(post({ network: 'test', socialAccount: null }), 0, 1)).toBe('No social account is connected right now, so this will not appear on Bluesky.');
    expect(testNetworkNote('test', 0, 1)).toBe('No social account is connected right now, so this will not appear on Bluesky.');
    expect(postPlaceLine(post({ network: 'test', socialAccount: null }), 1)).toBe('This post goes to the test network, so it will not appear on Bluesky. Choose a social account for it.');
  });
});

describe('the count under the text', () => {
  it('uses the rules of the network the post goes to', () => {
    expect(networkOf(null, null)).toBe('test');
    expect(networkOf(null, account())).toBe('bluesky');
    expect(networkOf(post({ network: 'test', socialAccount: null }), account())).toBe('test');
    // Scheduled again, the post goes to the chosen account, so that account's rules count.
    expect(networkOf(post({ state: 'failed', network: 'test', socialAccount: null }), account())).toBe('bluesky');
    expect(networkOf(post({ state: 'failed' }), null)).toBe('test');
    // On hold, waiting for its account: its own network. Past its time, with the account back: the chosen one.
    expect(networkOf(post({ state: 'on_hold', socialAccount: { id: 'sa-1', network: 'bluesky', handle: 'demo.bsky.social', state: 'needs_reconnecting' } }), null)).toBe('bluesky');
    expect(networkOf(post({ state: 'on_hold' }), null)).toBe('test');
  });

  it('counts 300 characters as a person sees them on Bluesky, and 280 on the test network', () => {
    expect(textCount('bluesky', 'a'.repeat(300))).toMatchObject({ used: 300, max: 300, over: 0 });
    expect(textCount('bluesky', 'a'.repeat(301))).toMatchObject({ used: 301, max: 300, over: 1 });
    expect(textCount('bluesky', '👨‍👩‍👧')).toMatchObject({ used: 1, max: 300, over: 0 });
    expect(textCount('test', 'a'.repeat(281))).toMatchObject({ used: 281, max: 280, over: 1 });
    expect(textCount('test', '😀'.repeat(280))).toMatchObject({ used: 280, over: 0 });
  });

  it('says it in words', () => {
    expect(countWords(textCount('bluesky', 'Hello'))).toBe('5 of 300 characters');
    expect(countWords(textCount('bluesky', 'a'.repeat(312)))).toBe('312 of 300 characters, 12 too many');
    expect(countWords(textCount('test', 'Hello'))).toBe('5 of 280 characters');
  });

  it('tells the editor where to start marking, in its own units, so the marked part is exactly what is over', () => {
    // Plain text: from the limit itself.
    expect(textCount('bluesky', 'a'.repeat(310)).markFrom).toBe(300);
    expect(textCount('bluesky', 'Hello').markFrom).toBe(300);
    // An emoji is 2 units in the editor and 1 character here: under the limit, the mark sits past the end.
    const emoji = '😀'.repeat(10);
    expect(textCount('bluesky', emoji).markFrom).toBe(emoji.length + 290);
    // Over the limit with emoji: 300 emoji are allowed, and each is 2 units.
    expect(textCount('bluesky', '😀'.repeat(305)).markFrom).toBe(600);
    expect(textCount('test', '😀'.repeat(285)).markFrom).toBe(560);
    // A joined emoji is never cut in half.
    const family = '👨‍👩‍👧';
    expect(textCount('bluesky', family.repeat(301)).markFrom).toBe(family.length * 300);
  });
});

describe('what a post says about itself', () => {
  const held = (state: 'connected' | 'needs_reconnecting' | 'disconnected', problem: Post['problem']) => post({ state: 'on_hold', problem, socialAccount: { id: 'sa-1', network: 'bluesky', handle: 'demo.bsky.social', state } });

  it('on hold: names the reason, says nothing was posted, and offers the button that settles it', () => {
    expect(postLine(held('needs_reconnecting', 'needs_reconnecting'))).toEqual({
      words: 'On hold: Bluesky needs reconnecting. Nothing was posted.',
      action: { label: 'Reconnect', href: '/social-accounts?reconnect=sa-1' },
      link: null,
    });
    expect(postLine(held('needs_reconnecting', 'account_cannot_post'))).toEqual({
      words: "On hold: Bluesky says this account can't post right now. Nothing was posted.",
      action: { label: 'Reconnect', href: '/social-accounts?reconnect=sa-1' },
      link: null,
    });
    expect(postLine(held('disconnected', 'disconnected'))).toEqual({
      words: 'On hold: @demo.bsky.social is disconnected. Nothing was posted.',
      action: { label: 'Connect again', href: '/social-accounts?reconnect=sa-1' },
      link: null,
    });
  });

  it('on hold with its account connected again: its time passed, and it is scheduled again in the same pane', () => {
    const late = held('connected', 'needs_reconnecting');
    expect(heldPastItsTime(late)).toBe(true);
    expect(postLine(late)).toEqual({ words: 'On hold: its time passed while Bluesky was not connected. Nothing was posted.', action: null, link: null });
    expect(heldPastItsTime(held('needs_reconnecting', 'needs_reconnecting'))).toBe(false);
    expect(heldPastItsTime(post({ state: 'failed' }))).toBe(false);
  });

  it('failed: says why when the reason is known, and the plain line when it is not', () => {
    expect(postLine(post({ state: 'failed', problem: 'refused' })).words).toBe('Bluesky refused this post. Nothing was posted. Edit it, then schedule it again.');
    expect(postLine(post({ state: 'failed', problem: 'too_long' })).words).toBe('This post is too long for Bluesky. Nothing was posted. Cut it, then schedule it again.');
    expect(postLine(post({ state: 'failed', problem: 'not_found_after_check' })).words).toBe('Builtiz checked, and Bluesky does not have this post. Nothing was posted. Pick a time and schedule it again.');
    expect(postLine(post({ state: 'failed', network: 'test', socialAccount: null })).words).toBe(FAILED_LINE);
  });

  it('scheduled: quiet, unless the network asked us to wait', () => {
    expect(postLine(post())).toEqual({ words: null, action: null, link: null });
    expect(postLine(post({ problem: 'limited' })).words).toBe('Bluesky asked us to wait. Builtiz will post this as soon as Bluesky allows.');
  });

  it('posted: the outcome sentence, with a link to the post on its network', () => {
    expect(postLine(post({ state: 'posted', url: 'https://bsky.app/profile/demo.bsky.social/post/3abc' }))).toEqual({
      words: 'Posted on Bluesky.',
      action: null,
      link: { label: 'View on Bluesky', href: 'https://bsky.app/profile/demo.bsky.social/post/3abc' },
    });
    expect(postLine(post({ state: 'posted' })).link).toBeNull();
    expect(postLine(post({ state: 'posted', network: 'test', socialAccount: null }))).toEqual({ words: 'Posted on the test network.', action: null, link: null });
  });

  it('checking: the outcome sentence, with the name of the network', () => {
    expect(postLine(post({ state: 'checking' })).words).toBe("We don't know yet. We are checking with Bluesky.");
    expect(postLine(post({ state: 'checking', network: 'test', socialAccount: null })).words).toBe("We don't know yet. We are checking with the test network.");
    expect(postLine(post({ state: 'posting' }))).toEqual({ words: null, action: null, link: null });
  });

  it('every message about a post that did not post says "Nothing was posted."', () => {
    const cases = [held('needs_reconnecting', 'needs_reconnecting'), held('needs_reconnecting', 'account_cannot_post'), held('disconnected', 'disconnected'), held('connected', null), post({ state: 'failed', problem: 'refused' }), post({ state: 'failed', problem: 'too_long' }), post({ state: 'failed', problem: 'not_found_after_check' })];
    for (const one of cases) expect(postLine(one).words).toContain('Nothing was posted.');
  });

  it('a row or a card says in a few words what a post that needs the person waits for', () => {
    expect(rowNote(post())).toBeNull();
    expect(rowNote(post({ state: 'failed' }))).toBe('Nothing was posted.');
    expect(rowNote(held('needs_reconnecting', 'needs_reconnecting'))).toBe('Bluesky needs reconnecting.');
    expect(rowNote(held('disconnected', 'disconnected'))).toBe('@demo.bsky.social is disconnected.');
    expect(rowNote(held('connected', null))).toBe('Its time passed. Nothing was posted.');
  });
});
