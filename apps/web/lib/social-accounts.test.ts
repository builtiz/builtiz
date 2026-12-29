import type { Connected, Post, SocialAccount } from '@builtiz/contracts';
import { describe, expect, it } from 'vitest';
import {
  heldAheadForPlan,
  bannerFor,
  cannotPostWords,
  checkBeforeSending,
  connectedWords,
  connectKind,
  disconnectedAction, disconnectedWords,
  disconnectQuestion,
  emptiesPassword,
  FAILED_LINE,
  tooManyImages,
  fieldOf,
  formKind,
  formWords,
  heldPastItsTime,
  needsYou,
  looksLikeAppPassword,
  onHoldCount,
  placeLine,
  postLine,
  postsAtDisconnect,
  problemWords,
  rowNote,
  disconnectTip,
  rowWords,
  scheduledFor,
  shownHandle,
  testNetworkNote,
  testNetworkNotice,
  testPostsMovedWords,
  testPostsUndoneWords,
  TEST_POSTS_UNDO_FAILED,
  textCount,
  waitsForNetwork,
  type FormProblem,
} from './social-accounts';

const NOW = Date.parse('2026-11-22T18:00:00Z');

const account = (more: Partial<SocialAccount> = {}): SocialAccount => ({
  id: 'sa-1',
  network: 'bluesky',
  networkAccountId: 'network-id-1',
  handle: 'demo.bsky.social',
  name: 'Demo Builder',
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

const post = (more: Partial<Post> = {}): Post => ({
  id: 'p1',
  draftId: 'd1',
  title: '',
  text: 'Hello',
  state: 'scheduled',
  publishAt: '2026-11-23T17:00:00Z',
  postedAt: null,
  network: 'bluesky',
  socialAccount: { id: 'sa-1', network: 'bluesky', handle: 'demo.bsky.social', name: '', state: 'connected' },
  url: null,
  problem: null,
  changed: false,
  scheduledBy: null,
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

  it('sends nothing with a password of any other shape: it may be the main password', () => {
    expect(checkBeforeSending({ handle: 'demo.bsky.social', appPassword: 'My-Main-Password-1' })).toEqual({ ok: false, problem: 'password_shape' });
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
    expect(words('password_shape')).toBe('This does not look like an app password. An app password has 4 groups of 4 characters.');
    expect(words('account_cannot_post')).toBe("Bluesky says this account can't post right now. Check your account on Bluesky.");
    expect(words('limited')).toBe('Bluesky asked Builtiz to wait. Try again in 5 minutes.');
    // Builtiz's own limit: Bluesky asked nothing.
    expect(words('too_many_tries')).toBe('That was too many tries. Try again in 5 minutes.');
    expect(fieldOf('too_many_tries')).toBeNull();
    expect(emptiesPassword('too_many_tries')).toBe(false);
    expect(words('network_unreachable')).toBe('Builtiz could not reach Bluesky. Try again in 1 minute.');
    expect(words('turned_off')).toBe('Social accounts are not turned on for this copy of Builtiz.');
    expect(words('other')).toBe('Builtiz could not connect right now. Nothing was connected. Try again in 1 minute.');
  });

  it('never asks to check the spelling of a handle that is fixed text (Reconnect, Connect again)', () => {
    const renamed = "Builtiz couldn't find @demo.bsky.social on Bluesky. It may have been renamed or deleted.";
    expect(problemWords('handle_not_found', 'demo.bsky.social', 'reconnect')).toBe(renamed);
    expect(problemWords('handle_not_found', 'demo.bsky.social', 'connect_again')).toBe(renamed);
    expect(problemWords('handle_not_found', 'demo.bsky.social', 'connect')).toBe("We couldn't find @demo.bsky.social. Check the spelling.");
    // Every other problem says the same in each form.
    expect(problemWords('app_password_refused', 'demo.bsky.social', 'reconnect')).toBe(words('app_password_refused'));
  });

  it('says it does not know, never "Nothing was connected", when nothing answered', () => {
    expect(words('not_known')).toBe('Builtiz could not tell if it connected. Check the list, then try again.');
    expect(fieldOf('not_known')).toBeNull();
    expect(emptiesPassword('not_known')).toBe(false);
  });

  it('puts each problem beside the field it is about, and empties only a password Bluesky will not take', () => {
    expect((['handle_shape', 'handle_not_found', 'no_handle'] as const).map(fieldOf)).toEqual(['handle', 'handle', 'handle']);
    expect((['main_password', 'password_shape', 'app_password_refused', 'no_password'] as const).map(fieldOf)).toEqual(['password', 'password', 'password', 'password']);
    expect((['account_cannot_post', 'limited', 'network_unreachable', 'turned_off', 'other'] as const).map(fieldOf)).toEqual([null, null, null, null, null]);
    expect((['main_password', 'password_shape', 'app_password_refused'] as const).map(emptiesPassword)).toEqual([true, true, true]);
    expect((['handle_not_found', 'limited', 'network_unreachable', 'other', 'no_password'] as const).map(emptiesPassword)).toEqual([false, false, false, false, false]);
  });

  it('never shows a code: every sentence is plain words', () => {
    const all: FormProblem[] = ['handle_not_found', 'handle_shape', 'main_password', 'app_password_refused', 'account_cannot_post', 'limited', 'too_many_tries', 'network_unreachable', 'no_handle', 'no_password', 'password_shape', 'turned_off', 'not_known', 'other'];
    for (const problem of all) expect(problemWords(problem, 'demo')).not.toMatch(/_|\d{3}/);
  });

  it('is titled for what it does', () => {
    expect(formWords(formKind(null), '')).toEqual({ title: 'Connect Bluesky', button: 'Connect' });
    expect(formWords(formKind(account({ state: 'needs_reconnecting' })), '@demo.bsky.social')).toEqual({ title: 'Reconnect @demo.bsky.social', button: 'Reconnect' });
    expect(formWords(formKind(account({ state: 'connected' })), '@demo.bsky.social')).toEqual({ title: 'Reconnect @demo.bsky.social', button: 'Reconnect' });
    expect(formWords(formKind(account({ state: 'disconnected' })), '@demo.bsky.social')).toEqual({ title: 'Connect @demo.bsky.social again', button: 'Connect' });
  });
});

describe('the message after a connect', () => {
  const connected = (more: Partial<Connected> = {}): Connected => ({ account: account(), scheduledAgain: 0, nextAt: null, stillOnHold: 0, ...more });

  it('knows what kind of connect it was from the list before it', () => {
    expect(connectKind([], 'sa-1')).toBe('first');
    expect(connectKind([account({ id: 'sa-2' })], 'sa-1')).toBe('another');
    expect(connectKind([account({ state: 'needs_reconnecting' })], 'sa-1')).toBe('reconnect');
    expect(connectKind([account()], 'sa-1')).toBe('reconnect');
    expect(connectKind([account({ state: 'disconnected' })], 'sa-1')).toBe('connect_again');
  });

  it('the first social account says where new posts will post, a later one only that it is connected', () => {
    expect(connectedWords(connected(), 'first')).toEqual({ words: 'Connected @demo.bsky.social. New posts will post on Bluesky.', newTimes: false });
    expect(connectedWords(connected(), 'another')).toEqual({ words: 'Connected @demo.bsky.social.', newTimes: false });
  });

  it('a reconnect is one short message: how many posts are scheduled again, by the plural rule', () => {
    expect(connectedWords(connected(), 'reconnect')).toEqual({ words: 'Reconnected @demo.bsky.social.', newTimes: false });
    expect(connectedWords(connected({ scheduledAgain: 1, nextAt: '2026-11-24T17:00:00Z' }), 'reconnect').words).toBe('Reconnected @demo.bsky.social. 1 post is scheduled again.');
    expect(connectedWords(connected({ scheduledAgain: 3, nextAt: '2026-11-24T17:00:00Z' }), 'reconnect').words).toBe('Reconnected @demo.bsky.social. 3 posts are scheduled again.');
  });

  it('a disconnected account connected again says so, with the same second sentence', () => {
    expect(connectedWords(connected(), 'connect_again').words).toBe('Connected @demo.bsky.social again.');
    expect(connectedWords(connected({ scheduledAgain: 2 }), 'connect_again').words).toBe('Connected @demo.bsky.social again. 2 posts are scheduled again.');
  });

  it('adds how many posts need a new time because theirs passed, and offers the button that gives them new times', () => {
    expect(connectedWords(connected({ stillOnHold: 1 }), 'reconnect')).toEqual({ words: 'Reconnected @demo.bsky.social. 1 post needs a new time.', newTimes: true });
    expect(connectedWords(connected({ scheduledAgain: 2, stillOnHold: 3 }), 'reconnect')).toEqual({ words: 'Reconnected @demo.bsky.social. 2 posts are scheduled again. 3 posts need a new time.', newTimes: true });
    expect(connectedWords(connected({ stillOnHold: 2 }), 'connect_again').words).toBe('Connected @demo.bsky.social again. 2 posts need a new time.');
  });
});

describe('a row of the list', () => {
  it('says Connected quietly, and offers Disconnect', () => {
    expect(rowWords(account())).toEqual({ state: 'Connected', needsYou: false, line: null, button: null, canDisconnect: true });
  });

  it('needs the person when it needs reconnecting, with Reconnect on the row', () => {
    expect(rowWords(account({ state: 'needs_reconnecting', problem: 'needs_reconnecting', onHold: 4 }))).toEqual({ state: 'Needs reconnecting', needsYou: true, line: '4 posts on hold', button: 'Reconnect', canDisconnect: true });
    expect(rowWords(account({ state: 'needs_reconnecting', problem: 'account_cannot_post', onHold: 4 })).line).toBe("Bluesky says this account can't post right now. Check your account on Bluesky.");
    expect(cannotPostWords('bluesky')).toEqual({ what: "Bluesky says this account can't post right now.", next: 'Check your account on Bluesky.' });
  });

  it('a disconnected one says how many posts are on hold, and offers Connect again', () => {
    expect(rowWords(account({ state: 'disconnected', onHold: 1 }))).toEqual({ state: 'Disconnected', needsYou: false, line: '1 post on hold', button: 'Connect again', canDisconnect: false });
    expect(onHoldCount(0)).toBeNull();
    expect(onHoldCount(12)).toBe('12 posts on hold');
  });
});

describe('scheduled posts with no social account although one is connected', () => {
  it('are named with what it means and one button, by the plural rule', () => {
    expect(testNetworkNotice([account()], 3)).toEqual({ words: '3 scheduled posts have no social account, so they will not appear anywhere.', button: 'Move them to Bluesky', accountId: 'sa-1' });
    expect(testNetworkNotice([account()], 1)).toEqual({ words: '1 scheduled post has no social account, so it will not appear anywhere.', button: 'Move it to Bluesky', accountId: 'sa-1' });
  });

  it('say which account they will post as when several are connected: the oldest', () => {
    const two = [account(), account({ id: 'sa-2', handle: 'second.bsky.social' })];
    expect(testNetworkNotice(two, 3)).toEqual({ words: '3 scheduled posts have no social account, so they will not appear anywhere. They will post as @demo.bsky.social.', button: 'Move them to Bluesky', accountId: 'sa-1' });
    expect(testNetworkNotice(two, 1)?.words).toBe('1 scheduled post has no social account, so it will not appear anywhere. It will post as @demo.bsky.social.');
    // An account that needs reconnecting is not one of the several.
    expect(testNetworkNotice([account(), account({ id: 'sa-2', state: 'needs_reconnecting' })], 1)?.words).toBe('1 scheduled post has no social account, so it will not appear anywhere.');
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

  it('say how many came back after Undo, as whole sentences', () => {
    expect(testPostsUndoneWords(1, 1)).toBe('1 post has no social account again.');
    expect(testPostsUndoneWords(4, 4)).toBe('4 posts have no social account again.');
    expect(testPostsUndoneWords(2, 5)).toBe('2 of 5 posts were moved back. The others had already changed.');
    expect(testPostsUndoneWords(1, 5)).toBe('1 of 5 posts was moved back. The others had already changed.');
    expect(testPostsUndoneWords(4, 5)).toBe('4 of 5 posts were moved back. The other had already changed.');
    expect(testPostsUndoneWords(1, 2)).toBe('1 of 2 posts was moved back. The other had already changed.');
    expect(testPostsUndoneWords(0, 3)).toBe('No post was moved back. They had already changed.');
    expect(testPostsUndoneWords(0, 1)).toBe('The post was not moved back. It had already changed.');
    expect(TEST_POSTS_UNDO_FAILED).toBe('Builtiz could not undo that. Nothing was changed. Try again in 1 minute.');
  });

  it('are explained under Change time', () => {
    expect(testNetworkNote('bluesky', 1)).toBeNull();
    expect(testNetworkNote('test', 0)).toBe('No social account is connected yet. Builtiz posts to a test network, so nothing appears on X, LinkedIn or Bluesky.');
    expect(testNetworkNote('test', 1)).toBe('This post has no social account, so it will not appear anywhere. Open it to choose one.');
  });
});

describe('Disconnect', () => {
  it('asks first, naming the account and how many posts will be on hold', () => {
    expect(disconnectQuestion(account(), 3)).toEqual({
      title: 'Disconnect @demo.bsky.social on Bluesky?',
      body: 'Its 3 scheduled posts will be on hold, not deleted. Connect it again to schedule them.',
      tip: 'If you only need a new app password, use Reconnect.',
      link: null,
      confirm: 'Disconnect',
      keep: 'Keep connected',
    });
    expect(disconnectQuestion(account(), 1).body).toBe('Its 1 scheduled post will be on hold, not deleted. Connect it again to schedule it.');
    expect(disconnectQuestion(account(), 0).body).toBe('Builtiz will stop posting on it. Posts already posted stay on Bluesky.');
  });

  it("for LinkedIn, links to LinkedIn's own page where Builtiz can be removed there too", () => {
    const linkedin = disconnectQuestion({ handle: '', name: 'Sam Lee', network: 'linkedin' }, 0);
    expect(linkedin.link).toEqual({ label: 'Open "Permitted services" on LinkedIn', href: 'https://www.linkedin.com/mypreferences/d/permitted-services' });
    expect(linkedin.tip).toBe('Builtiz deletes its sign-in here. To remove Builtiz on LinkedIn too, open LinkedIn\'s settings, then "Data privacy", then "Permitted services".');
  });

  it('says the posts stay on hold when the account needs reconnecting, since they are on hold already', () => {
    // It is not connected, so the second button never says "Keep connected".
    expect(disconnectQuestion(account({ state: 'needs_reconnecting' }), 'on_hold').keep).toBe('Keep it');
    expect(disconnectQuestion(account({ state: 'needs_reconnecting' }), 0).keep).toBe('Keep it');
    expect(disconnectQuestion(account(), 0).keep).toBe('Keep connected');
    expect(disconnectQuestion(account({ state: 'needs_reconnecting' }), 'on_hold').body).toBe('Its posts stay on hold, not deleted. Connect it again to schedule them.');
  });

  it('chooses what the question says about the posts from the account and the Scheduled list in memory', () => {
    const rows = [post(), post({ id: 'p2' })];
    expect(postsAtDisconnect(account(), { complete: true, posts: rows }, NOW)).toBe(2);
    expect(postsAtDisconnect(account(), { complete: false, posts: rows }, NOW)).toBeNull();
    expect(postsAtDisconnect(account({ state: 'needs_reconnecting', onHold: 2 }), { complete: true, posts: rows }, NOW)).toBe('on_hold');
    expect(postsAtDisconnect(account({ state: 'needs_reconnecting', onHold: 0 }), { complete: false, posts: [] }, NOW)).toBe(0);
  });

  it('is worded without a number when the number is not known exactly', () => {
    expect(disconnectQuestion(account(), null).body).toBe('Its scheduled posts will be on hold, not deleted. Connect it again to schedule them.');
  });

  it('knows the number only from a Scheduled list read to its end', () => {
    const rows = [post(), post({ id: 'p2' }), post({ id: 'p3', state: 'posting' }), post({ id: 'p4', network: 'test', socialAccount: null }), post({ id: 'p5', socialAccount: { id: 'sa-2', network: 'bluesky', handle: 'second.bsky.social', name: '', state: 'connected' } })];
    expect(scheduledFor('sa-1', { complete: true, posts: rows }, NOW)).toBe(2);
    expect(scheduledFor('sa-1', { complete: false, posts: rows }, NOW)).toBeNull();
    expect(scheduledFor('sa-9', { complete: true, posts: rows }, NOW)).toBe(0);
    // A post whose time has come may have posted since the list was read: it is not counted.
    expect(scheduledFor('sa-1', { complete: true, posts: rows }, Date.parse('2026-11-24T00:00:00Z'))).toBe(0);
  });

  it('answers what happened', () => {
    expect(disconnectedWords('@demo.bsky.social', 3)).toBe('Disconnected @demo.bsky.social. 3 posts are on hold.');
    expect(disconnectedWords('@demo.bsky.social', 1)).toBe('Disconnected @demo.bsky.social. 1 post is on hold.');
    expect(disconnectedWords('@demo.bsky.social', 0)).toBe('Disconnected @demo.bsky.social.');
    // The network did not confirm the access ended: one more line, and its own page to remove Builtiz.
    expect(disconnectedWords('Builder ships', 0, 'youtube', false)).toBe("Disconnected Builder ships. Google did not confirm that Builtiz's access ended. Remove Builtiz at Google too.");
    expect(disconnectedAction('youtube', false)).toEqual({ label: 'Remove Builtiz at Google', href: 'https://security.google.com/settings/security/permissions' });
    expect(disconnectedWords('Builder ships', 0, 'youtube', true)).toBe('Disconnected Builder ships.');
    expect(disconnectedAction('youtube', true)).toBeNull();
    // A network that names no page of its own says nothing more.
    expect(disconnectedWords('@demo.bsky.social', 0, 'bluesky', false)).toBe('Disconnected @demo.bsky.social.');
  });
});

describe('the banner on every screen', () => {
  it('has its words in the small module the frame loads, and is at most 2 sentences', () => {
    const words = bannerFor([account({ state: 'needs_reconnecting', onHold: 4 })])!.words;
    expect(words).toBe('Bluesky (@demo.bsky.social) needs reconnecting. 4 posts are on hold.');
    expect(words.split('. ').length).toBeLessThanOrEqual(2);
  });
});

describe('where a post goes', () => {
  const waiting = account({ state: 'needs_reconnecting', problem: 'needs_reconnecting' });

  it('says where the post will appear under the date and time', () => {
    expect(placeLine(null)).toBe('No social account is connected yet, so this will not appear on X, LinkedIn or Bluesky.');
    expect(placeLine(account())).toBe('This will post on Bluesky as @demo.bsky.social.');
    expect(placeLine(waiting)).toBe('This will post on Bluesky as @demo.bsky.social after you reconnect.');
    // Social accounts exist, but none can be chosen now: "yet" would not be true.
    expect(placeLine(null, 2)).toBe('No social account is connected right now, so this will not appear anywhere.');
    expect(testNetworkNote('test', 0, 1)).toBe('No social account is connected right now, so this will not appear anywhere.');
  });
});

describe('the count under the text', () => {
  it('counts 300 characters as a person sees them on Bluesky, and 280 on the test network', () => {
    expect(textCount('bluesky', 'a'.repeat(300))).toMatchObject({ used: 300, max: 300, over: 0 });
    expect(textCount('bluesky', 'a'.repeat(301))).toMatchObject({ used: 301, max: 300, over: 1 });
    expect(textCount('bluesky', '👨‍👩‍👧')).toMatchObject({ used: 1, max: 300, over: 0 });
    expect(textCount('test', 'a'.repeat(281))).toMatchObject({ used: 281, max: 280, over: 1 });
    expect(textCount('test', '😀'.repeat(280))).toMatchObject({ used: 280, over: 0 });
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
  const held = (state: 'connected' | 'needs_reconnecting' | 'disconnected', problem: Post['problem']) => post({ state: 'on_hold', problem, socialAccount: { id: 'sa-1', network: 'bluesky', handle: 'demo.bsky.social', name: '', state } });

  it('on hold: names the reason beside the badge, says nothing was posted, and offers the button that opens the form', () => {
    expect(postLine(held('needs_reconnecting', 'needs_reconnecting'))).toEqual({
      words: 'Bluesky needs reconnecting. Nothing was posted.',
      action: { label: 'Reconnect', accountId: 'sa-1' },
      link: null,
    });
    expect(postLine(held('needs_reconnecting', 'account_cannot_post'))).toEqual({
      words: "Bluesky says this account can't post right now. Nothing was posted. Check your account on Bluesky.",
      action: { label: 'Reconnect', accountId: 'sa-1' },
      link: null,
    });
    expect(postLine(held('disconnected', 'disconnected'))).toEqual({
      words: '@demo.bsky.social is disconnected. Nothing was posted.',
      action: { label: 'Connect again', accountId: 'sa-1' },
      link: null,
    });
    expect(postLine(post({ state: 'on_hold', socialAccount: null })).words).toBe("This post's social account was removed. Nothing was posted.");
  });

  it('on hold for a plan (billing on): names the counted month, offers Move to drafts only, and is never a post past its time to schedule again', () => {
    const x = (state: 'connected' | 'needs_reconnecting' | 'disconnected') => post({ network: 'x', state: 'on_hold', problem: 'needs_plan', publishAt: '2027-01-31T23:30:00.000Z', socialAccount: { id: 'sa-x', network: 'x', handle: 'maya', name: '', state } });
    // Neither Connect again nor a reconnect sends it, and the screen does not know the plan: what is true on every plan.
    for (const state of ['connected', 'needs_reconnecting', 'disconnected'] as const) {
      // Without the month's end (an older API): no month named, never one in universal time.
      expect(postLine(x(state), { zone: 'America/Los_Angeles', now: Date.parse('2027-02-01T12:00:00Z') })).toEqual({ words: "Your plan did not cover this X post at its time. Nothing was posted. Move it to drafts.", action: null, link: null });
      // The same post still ahead of its time (an X post on a plan with no X): its time has not come, so "at its time" is not said.
      expect(postLine(x(state), { zone: 'America/Los_Angeles', now: Date.parse('2027-01-20T12:00:00Z') }).words).toBe('Your plan does not cover this X post. Nothing was posted. Review Plan & billing or move it to drafts.');
      // With it: the person's own month, by its end in their zone.
      expect(postLine({ ...x(state), planUntil: '2027-02-14T17:30:00.000Z' }, { zone: 'America/Los_Angeles', now: Date.parse('2027-02-01T12:00:00Z') }).words).toBe('Your plan did not cover this X post in the month ending Sun, Feb 14, 9:30 AM. Nothing was posted. Move it to drafts.');
      // Still ahead of its time, in a month the plan has posts in: present tense, and what may still send it.
      expect(postLine({ ...x(state), planUntil: '2027-02-14T17:30:00.000Z' }, { zone: 'America/Los_Angeles', now: Date.parse('2027-01-20T12:00:00Z') }).words).toBe('Your plan does not cover this X post in the month ending Sun, Feb 14, 9:30 AM. Builtiz posts it at its time if your plan covers it by then. You can change its time, or move it to drafts.');
      expect(rowNote(x(state))).toBe('Not covered by your plan');
      expect(needsYou(x(state))).toBe(true);
      // No Try again and no "Give them new times": a new time does not help it.
      expect(heldPastItsTime(x(state))).toBe(false);
    }
  });

  it('held ahead of its time on another network after a plan ended (8 Dec, every end 11 Dec): names Free, the network and the month, and offers no new time', () => {
    const now = Date.parse('2026-12-08T12:00:00Z');
    const ahead = (publishAt: string) =>
      post({ network: 'linkedin', state: 'on_hold', problem: 'needs_plan', publishAt, socialAccount: { id: 'sa-li', network: 'linkedin', handle: 'maya', name: 'Maya', state: 'connected' } });
    // The month is the person's own, from the API (`planUntil`), said by its end in their zone.
    const held = { ...ahead('2026-12-31T23:30:00Z'), planUntil: '2027-01-14T17:30:00.000Z' };
    expect(heldAheadForPlan(held, now)).toBe(true);
    expect(postLine(held, { zone: 'America/Los_Angeles', now })).toEqual({
      words: 'Free covers 15 posts a month on networks other than X. It does not cover this LinkedIn post in the month ending Thu, Jan 14, 2027, 9:30 AM. Builtiz posts it at its time if your plan covers it by then. You can change its time, move it to drafts, or choose a plan.',
      action: null,
      link: null,
    });
    expect(rowNote(held)).toBe('Not covered by your plan');
    // No Try again and no "Needs you": a new time would be refused the same way.
    expect(heldPastItsTime(held)).toBe(false);
    // Once its time passed, it says what every hold for a plan says.
    const passed = ahead('2026-12-01T09:00:00Z');
    expect(heldAheadForPlan(passed, now)).toBe(false);
    expect(heldPastItsTime(passed)).toBe(false);
    expect(postLine({ ...passed, planUntil: '2026-12-14T17:30:00.000Z' }, { zone: 'UTC', now }).words).toBe('Your plan did not cover this LinkedIn post in the month ending Mon, Dec 14, 5:30 PM. Nothing was posted. Move it to drafts.');
    // Its account disconnected: still the plan's line (a cancel can find it so, 11 Dec), never "had no posts left".
    const away = post({ network: 'linkedin', state: 'on_hold', problem: 'needs_plan', publishAt: '2026-12-20T09:00:00Z', socialAccount: { id: 'sa-li', network: 'linkedin', handle: 'maya', name: 'Maya', state: 'disconnected' } });
    // With no month's end from the API, no Change time is offered, so the line does not name it.
    expect(postLine(away, { zone: 'UTC', now }).words).toBe('Free covers 15 posts a month on networks other than X. It does not cover this LinkedIn post in its month. Builtiz posts it at its time if your plan covers it by then. You can move it to drafts, or choose a plan.');
  });

  it('on hold with its account connected again: it needs the person, who picks a new time in the same pane', () => {
    const late = held('connected', 'needs_reconnecting');
    expect(heldPastItsTime(late)).toBe(true);
    expect(needsYou(late)).toBe(true);
    expect(postLine(late)).toEqual({ words: "Bluesky was not connected at this post's time. Nothing was posted. Pick a time and schedule it again.", action: null, link: null });
    expect(heldPastItsTime(held('needs_reconnecting', 'needs_reconnecting'))).toBe(false);
    expect(needsYou(held('needs_reconnecting', 'needs_reconnecting'))).toBe(false);
    expect(needsYou(held('disconnected', 'disconnected'))).toBe(false);
    expect(heldPastItsTime(post({ state: 'failed' }))).toBe(false);
  });

  it('failed: says why when the reason is known, and the plain line when it is not', () => {
    expect(postLine(post({ state: 'failed', problem: 'refused' })).words).toBe('Bluesky refused this post. Nothing was posted. Edit it, then schedule it again.');
    expect(postLine(post({ state: 'failed', problem: 'too_long' })).words).toBe('This post is too long for Bluesky. Nothing was posted. Cut it, then schedule it again.');
    expect(postLine(post({ state: 'failed', problem: 'not_found_after_check' })).words).toBe('Builtiz couldn\'t find this post on Bluesky. It may still appear. Check Bluesky before trying again.');
    expect(postLine(post({ state: 'failed', problem: 'duplicate', network: 'x' })).words).toBe('X refused this post because it matches one of your earlier posts there. Nothing was posted. Edit it, then schedule it again.');
    expect(postLine(post({ state: 'failed', network: 'test', socialAccount: null })).words).toBe(FAILED_LINE);
  });

  it('scheduled: quiet, unless the network asked Builtiz to wait', () => {
    expect(postLine(post())).toEqual({ words: null, action: null, link: null });
    expect(postLine(post({ problem: 'limited' })).words).toBe('Bluesky asked Builtiz to wait. Nothing was posted. This post stays scheduled, and Builtiz tries again by itself.');
    expect(waitsForNetwork(post({ problem: 'limited' }))).toBe(true);
    expect(waitsForNetwork(post())).toBe(false);
    expect(waitsForNetwork(post({ state: 'failed', problem: 'limited' }))).toBe(false);
    expect(waitsForNetwork(null)).toBe(false);
  });

  it('posted: the outcome sentence, with a link to the post on its network', () => {
    expect(postLine(post({ state: 'posted', url: 'https://bsky.app/profile/demo.bsky.social/post/3abc' }))).toEqual({
      words: 'Posted on Bluesky.',
      action: null,
      link: { label: 'View on Bluesky', href: 'https://bsky.app/profile/demo.bsky.social/post/3abc' },
    });
    expect(postLine(post({ state: 'posted' })).link).toBeNull();
    // TikTok names a post only once it is public and passed its review: until then the link is the profile, and says so.
    expect(postLine(post({ state: 'posted', network: 'tiktok', url: 'https://www.tiktok.com/@builtiz' })).link).toEqual({ label: 'Your TikTok profile', href: 'https://www.tiktok.com/@builtiz' });
    expect(postLine(post({ state: 'posted', network: 'tiktok', url: 'https://www.tiktok.com/@builtiz/video/7123' })).link).toEqual({ label: 'View on TikTok', href: 'https://www.tiktok.com/@builtiz/video/7123' });
    // A link the network gave that is not a plain https address is not shown: the sentence stays.
    expect(postLine(post({ state: 'posted', url: 'javascript:alert(1)' }))).toEqual({ words: 'Posted on Bluesky.', action: null, link: null });
    expect(postLine(post({ state: 'posted', network: 'test', socialAccount: null }))).toEqual({ words: 'Posted on the test network.', action: null, link: null });
  });

  it('checking: the outcome sentence, with the name of the network', () => {
    expect(postLine(post({ state: 'checking' })).words).toBe("We don't know yet. We are checking with Bluesky.");
    expect(postLine(post({ state: 'checking', network: 'test', socialAccount: null })).words).toBe("We don't know yet. We are checking with the test network.");
    expect(postLine(post({ state: 'posting' }))).toEqual({ words: null, action: null, link: null });
  });

  it.each(['not_on_network', 'not_found_after_check'] as const)('does not rule out delivery for %s', (problem) => {
    const { words } = postLine(post({ state: 'failed', problem }));
    expect(words).toContain('It may still appear.');
    expect(words).not.toContain('Nothing was posted.');
  });

  it('distinguishes the person’s absence answer from Builtiz’s unsuccessful check on list rows and cards', () => {
    expect(rowNote(post({ state: 'failed', problem: 'not_on_network' }))).toBe("You said it isn't on Bluesky. It may still appear.");
    expect(rowNote(post({ state: 'failed', problem: 'not_found_after_check' }))).toBe("Builtiz couldn't find it on Bluesky. It may still appear.");
    expect(rowNote(post({ state: 'failed', problem: 'refused' }))).toBe('Nothing was posted.');
    expect(rowNote(post({ state: 'checking', problem: 'unclear' }))).toBe('Check Bluesky');
    expect(rowNote(post({ state: 'posted', problem: 'not_found_after_check' }))).toBeNull();
  });

  it('names a different post on the destination as the reason for waiting, even when a cached slot is also present', () => {
    const waiting = post({ publishAt: '2026-11-22T17:00:00.000Z', waitingForDelivery: true, rescheduledFor: '2026-11-22T19:00:00.000Z' });
    const when = { zone: 'America/Los_Angeles', now: NOW };
    expect(postLine(waiting, when).words).toBe('Builtiz is waiting for another post on this account to be resolved. This post stays scheduled. Its delivery time is uncertain.');
    expect(rowNote(waiting, when)).toBe('Waiting for another Bluesky post on this account');
    expect(postLine(waiting, when).action).toBeNull();
    expect(waitsForNetwork(waiting)).toBe(false);
  });

  it('shows the earliest new slot in the account time zone without replacing the original time or promising delivery', () => {
    const original = '2026-11-22T17:00:00.000Z';
    const later = post({ publishAt: original, rescheduledFor: '2026-11-22T19:00:00.000Z' });
    const when = { zone: 'America/Los_Angeles', now: NOW };
    expect(rowNote(later, when)).toBe('Earliest new Bluesky posting time Sun, Nov 22, 11:00 AM (Los Angeles time)');
    expect(postLine(later, when).words).toBe('Builtiz assigned a later posting time. The earliest it may post is Sun, Nov 22, 11:00 AM (Los Angeles time). This post stays scheduled. Its delivery time is uncertain.');
    expect(postLine(later, { ...when, now: NOW + 2 * 60 * 60_000 }).words).toBe('The assigned posting time has passed. This post stays scheduled. Its delivery time is uncertain.');
    expect(rowNote(later, { ...when, now: NOW + 2 * 60 * 60_000 })).toBe('Assigned Bluesky posting time has passed');
    expect(later.publishAt).toBe(original);
    expect(rowNote(post({ publishAt: original }), when)).toBeNull();
  });

  it('does not rule out an earlier delivery when Builtiz paused posting and the account is gone', () => {
    const paused = post({ state: 'on_hold', problem: 'posting_paused', socialAccount: null });
    expect(rowNote(paused)).toBe('Builtiz paused posting');
    expect(postLine(paused).words).toContain('may still be on Bluesky');
    expect(postLine(paused).words).not.toContain('Nothing was posted');
  });

  it('a confirmed refusal or missed time says "Nothing was posted."', () => {
    const cases = [held('needs_reconnecting', 'needs_reconnecting'), held('needs_reconnecting', 'account_cannot_post'), held('disconnected', 'disconnected'), held('connected', null), post({ state: 'failed', problem: 'refused' }), post({ state: 'failed', problem: 'too_long' })];
    for (const one of cases) expect(postLine(one).words).toContain('Nothing was posted.');
  });

  it('a row or a card says in a few words what a post that needs the person waits for', () => {
    expect(rowNote(post())).toBeNull();
    expect(rowNote(post({ state: 'failed' }))).toBe('Nothing was posted.');
    expect(rowNote(held('needs_reconnecting', 'needs_reconnecting'))).toBe('Bluesky needs reconnecting.');
    expect(rowNote(held('disconnected', 'disconnected'))).toBe('@demo.bsky.social is disconnected.');
    expect(rowNote(held('connected', null))).toBe('Its time passed. Nothing was posted.');
    // A scheduled post its network asked Builtiz to wait with carries a short note.
    expect(rowNote(post({ problem: 'limited' }))).toBe('Waiting for Bluesky');
  });
});

describe('a post asked about again because an earlier upload may still finish', () => {
  it('says why, that nothing new was sent, and what to do, with the same two answers', async () => {
    const { postLine, needsYou } = await import('./social-accounts');
    const post = { state: 'checking' as const, network: 'youtube' as const, socialAccount: { id: 'y', network: 'youtube' as const, handle: 'mayabuilds', name: 'Maya builds', state: 'connected' as const }, problem: 'unclear' as const, url: null, earlierMayPost: true as const };
    const line = postLine(post);
    expect(line.words).toBe("We don't know if this was posted on YouTube. YouTube may still be making the video from your earlier try, so Builtiz posted nothing new. Look at your videos there. If it still isn't there later, press \"It's not there\" and schedule it again.");
    expect(line.settle).toEqual({ yes: "It's on YouTube", no: "It's not there" });
    expect(needsYou(post)).toBe(true);
    // Without the flag (an older API, or any other post asked about): the words every such post has.
    expect(postLine({ ...post, earlierMayPost: undefined }).words).toMatch(/^We don't know if this was posted on YouTube\. (Look at your recent posts there, then say which|Check your profile there)\.$/);
  });
});

describe('a post LinkedIn cannot be asked about', () => {
  it('asks the person, with the two answers, and says "Needs you"', async () => {
    const { postLine, needsYou, rowNote } = await import('./social-accounts');
    const post = { state: 'checking' as const, network: 'linkedin' as const, socialAccount: { id: 'x', network: 'linkedin' as const, handle: '', name: 'Maya Chen', state: 'connected' as const }, problem: 'unclear' as const, url: null };
    expect(postLine(post)).toMatchObject({
      words: "We don't know if this was posted on LinkedIn. Look at your recent posts there, then say which.",
      link: { label: 'Your posts on LinkedIn', href: 'https://www.linkedin.com/in/me/recent-activity/all/' },
      settle: { yes: "It's on LinkedIn", no: "It's not there" },
    });
    expect(needsYou(post)).toBe(true);
    expect(rowNote(post)).toBe('Check LinkedIn');
    expect(needsYou({ ...post, problem: null })).toBe(false);
    expect(postLine({ ...post, problem: null }).settle).toBeUndefined();
  });

  it('an X post past what Builtiz reads asks the same, with a link to the account on X', async () => {
    const { postLine } = await import('./social-accounts');
    const post = { state: 'checking' as const, network: 'x' as const, socialAccount: { id: 'x1', network: 'x' as const, handle: 'maya_builds', name: 'Maya Chen', state: 'connected' as const }, problem: 'unclear' as const, publishAt: '2026-11-28T17:00:00.000Z' };
    expect(postLine(post as never)).toMatchObject({
      words: "We don't know if this was posted on X. Look at your recent posts there, then say which.",
      link: { label: 'Your posts on X', href: 'https://x.com/maya_builds' },
    });
  });
});

describe('after the person said a post is not on LinkedIn', () => {
  it('does not predict when a delayed attempt is safe to repeat', async () => {
    const { postLine } = await import('./social-accounts');
    const sent = Date.parse('2026-11-24T06:00:00Z');
    const post = { state: 'failed' as const, network: 'linkedin' as const, socialAccount: null, problem: 'not_on_network' as const, url: null, publishAt: new Date(sent).toISOString() };
    expect(postLine(post, { zone: 'America/Los_Angeles', now: sent + 60_000 }).words).toBe("You said this post isn't on LinkedIn. It may still appear. Check LinkedIn before trying again.");
    expect(postLine(post, { zone: 'America/Los_Angeles', now: sent + 16 * 60_000 }).words).toBe("You said this post isn't on LinkedIn. It may still appear. Check LinkedIn before trying again.");
  });
});

describe('a post waiting on Builtiz\'s own account at its network', () => {
  it('says plainly that it waits, that nothing is for the person to do, and posts once it can', () => {
    const post = { state: 'scheduled' as const, network: 'x' as const, problem: 'held_by_builtiz' as const, socialAccount: null };
    expect(waitsForNetwork(post)).toBe(true);
    expect(rowNote(post)).toBe("Builtiz can't post on X");
    expect(postLine({ ...post, publishAt: '2026-11-26T10:00:00Z', url: null } as never).words).toBe("Builtiz can't post on X right now. Nothing was posted. This post stays scheduled, and Builtiz tries again by itself.");
  });
});

describe('where Builtiz can be removed on a network too', () => {
  it('names LinkedIn\'s own page, says Reconnect for an app password, and points to the allowed apps elsewhere', () => {
    expect(disconnectTip('linkedin')).toContain('"Permitted services"');
    expect(disconnectTip('bluesky')).toBe('If you only need a new app password, use Reconnect.');
    expect(disconnectTip('x')).toBe("Builtiz deletes its sign-in here. To remove Builtiz on X too, look for the apps you allowed in X's settings.");
    // The same place the deletion page names, from Meta's help page.
    expect(disconnectTip('threads')).toBe('Builtiz deletes its sign-in here. To remove Builtiz on Threads too, open Threads\' settings, then "Website permissions".');
    expect(disconnectTip('mastodon')).toBe("Builtiz deletes its sign-in here. To remove Builtiz on Mastodon too, look for the apps you allowed in Mastodon's settings.");
  });
});

describe('a post Builtiz paused after it went back to a copy of its data', () => {
  const now = Date.parse('2026-12-13T12:00:00Z');
  const when = { zone: 'UTC', now };
  const ahead = post({ state: 'on_hold', problem: 'posting_paused', publishAt: '2026-12-13T18:00:00Z' });
  const passed = post({ state: 'on_hold', problem: 'posting_paused', publishAt: '2026-12-13T09:00:00Z' });

  it('while its time is ahead, it needs the person, says why, and offers "Post as planned": never a new time', () => {
    expect(needsYou(ahead, now)).toBe(true);
    expect(heldPastItsTime(ahead, now)).toBe(false);
    expect(postLine(ahead, when)).toEqual({
      words: 'Builtiz paused posting after it went back to a copy of its data. You may have changed or posted this post since. If it is still right and not on Bluesky yet, post it as planned.',
      action: null,
      link: null,
      asPlanned: 'Post as planned',
    });
    expect(rowNote(ahead)).toBe('Builtiz paused posting');
  });

  it('once its time has passed, the person checks the network and picks a new time', () => {
    expect(needsYou(passed, now)).toBe(true);
    expect(heldPastItsTime(passed, now)).toBe(true);
    const line = postLine(passed, when);
    expect(line.words).toBe("Builtiz paused posting after it went back to a copy of its data, and this post's time passed. Look for it on Bluesky. If it is not there, pick a time and schedule it again.");
    expect(line.asPlanned).toBeUndefined();
    // Where the network has a page of the person's own posts, the line links to it.
    const onX = post({ ...passed, network: 'x', socialAccount: { id: 'x1', network: 'x', handle: 'maya', name: '', state: 'connected' } });
    expect(postLine(onX, when).link).toEqual({ label: 'Your posts on X', href: 'https://x.com/maya' });
    expect(postLine(post({ ...onX, publishAt: ahead.publishAt }), when).link).toEqual({ label: 'Your posts on X', href: 'https://x.com/maya' });
    expect(rowNote(passed)).toBe('Builtiz paused posting');
  });

  it('once its time has passed on an account that is not connected, the line names the reconnect and offers it', () => {
    const away = post({ ...passed, socialAccount: { ...passed.socialAccount!, state: 'needs_reconnecting' } });
    const line = postLine(away, when);
    expect(line.words).toBe("Builtiz paused posting after it went back to a copy of its data, and this post's time passed. Look for it on Bluesky. If it is not there, reconnect Bluesky, then pick a time and schedule it again.");
    expect(line.action).toEqual({ label: 'Reconnect', accountId: away.socialAccount!.id });
    const gone = post({ ...passed, socialAccount: { ...passed.socialAccount!, state: 'disconnected' } });
    expect(postLine(gone, when).words).toBe("Builtiz paused posting after it went back to a copy of its data, and this post's time passed. Look for it on Bluesky. If it is not there, connect Bluesky again, then pick a time and schedule it again.");
    expect(postLine(gone, when).action).toEqual({ label: 'Connect again', accountId: gone.socialAccount!.id });
  });

  it('says the same whatever its social account needs: the pause comes first', () => {
    const away = post({ ...ahead, socialAccount: { ...ahead.socialAccount!, state: 'needs_reconnecting' } });
    expect(postLine(away, when).asPlanned).toBe('Post as planned');
    expect(postLine(away, when).action).toBeNull();
  });
});

describe('a post Builtiz was more than 24 hours late with', () => {
  it('on hold because its network kept asking Builtiz to wait, it names the network and asks for a new time', () => {
    const limited = post({ state: 'on_hold', problem: 'limited_too_late', publishAt: '2026-12-11T09:00:00Z' });
    expect(needsYou(limited)).toBe(true);
    expect(heldPastItsTime(limited)).toBe(true);
    expect(postLine(limited).words).toMatch(/^Builtiz could not post this for 24 hours\. \S+ was still asking Builtiz to wait, so Builtiz stopped trying\. Nothing was posted\. Pick a time and schedule it again\.$/);
    expect(postLine(limited).words).not.toContain('late');
    // Only the last try is known to have been a wait, so the words do not say the network asked all day.
    expect(postLine(limited).words).not.toContain('kept');
    expect(postLine(limited).action).toBeNull();
    expect(rowNote(limited)).toBe('Its time passed. Nothing was posted.');
  });
  it('on hold, it says so and asks for a new time', () => {
    const late = post({ state: 'on_hold', problem: 'too_late', publishAt: '2026-12-11T09:00:00Z' });
    expect(needsYou(late)).toBe(true);
    expect(heldPastItsTime(late)).toBe(true);
    expect(postLine(late).words).toBe('Builtiz was more than 24 hours late with this post. Nothing was posted. Pick a time and schedule it again.');
    expect(rowNote(late)).toBe('Its time passed. Nothing was posted.');
  });

  it('failed after a day of tries, it names the network', () => {
    const failed = post({ network: 'mastodon', state: 'failed', problem: 'network_unreachable', socialAccount: { id: 'm', network: 'mastodon', handle: 'maya@one.example', name: '', state: 'connected' } });
    expect(postLine(failed).words).toBe('Builtiz could not post this on Mastodon for 24 hours. Nothing was posted. Pick a time and schedule it again.');
  });

  it('failed for an image that changed or is gone, it says so and what to do', () => {
    const failed = post({ network: 'bluesky', state: 'failed', problem: 'image_changed', socialAccount: { id: 'b', network: 'bluesky', handle: 'maya.example', name: '', state: 'connected' } });
    expect(postLine(failed).words).toBe('An image in this post changed or is gone. Nothing was posted. Add the image again, then schedule it again.');
  });

  it('failed for an image that cannot be made small enough, it names the network and asks for a smaller one', () => {
    const failed = post({ network: 'bluesky', state: 'failed', problem: 'image_too_large', socialAccount: { id: 'b', network: 'bluesky', handle: 'maya.example', name: '', state: 'connected' } });
    expect(postLine(failed).words).toBe("Builtiz couldn't make an image small enough for Bluesky. Nothing was posted. Use a smaller image, then schedule it again.");
  });

  it('failed for an image the network did not take, it names the network and asks to change it', () => {
    const failed = post({ network: 'telegram', state: 'failed', problem: 'image_refused', socialAccount: { id: 't', network: 'telegram', handle: 'news', name: '', state: 'connected' } });
    expect(postLine(failed).words).toBe("Telegram can't take an image in this post. Nothing was posted. Change or remove the image, then schedule it again.");
  });

  it('failed for images the network does not take, it says Builtiz\'s rule, never that the network refused', () => {
    const many = post({ network: 'bluesky', state: 'failed', problem: 'images_not_taken', socialAccount: { id: 'b', network: 'bluesky', handle: 'maya.example', name: '', state: 'connected' } });
    expect(postLine(many).words).toBe('Bluesky takes up to 4 images in a post. Nothing was posted. Remove some, then schedule it again.');
    expect(tooManyImages('Bluesky', 1)).toBe('Bluesky takes up to 1 image in a post. Nothing was posted. Remove some, then schedule it again.');
    const none = post({ network: 'youtube', state: 'failed', problem: 'images_not_taken', socialAccount: { id: 'youtube', network: 'youtube', handle: 'maya', name: '', state: 'connected' } });
    expect(postLine(none).words).toBe("Builtiz can't post images on YouTube yet. Nothing was posted. Remove the images, then schedule it again.");
  });
});

describe('a TikTok post', () => {
  const tiktok = (more: Partial<Post>) => post({ network: 'tiktok', socialAccount: { id: 'sa-t', network: 'tiktok', handle: 'maya.builds', name: 'Maya', state: 'connected' }, ...more });

  it('held before anything was sent says what TikTok wants, never that the account was not connected', () => {
    const lines = {
      network_choice_changed: "This post's TikTok choices are missing or don't fit what TikTok allows for this account now. Nothing was posted. Change its TikTok choices, then schedule it again.",
      video_too_long: 'This video is longer than TikTok lets this account post. Nothing was posted. Use a shorter video, then schedule it again.',
      account_not_private: 'Until TikTok approves Builtiz, Builtiz can post only to a private TikTok account. Nothing was posted. Turn on "Private account" in the TikTok app, then schedule it again.',
      cannot_post_now: "TikTok isn't taking more posts from this account right now. Nothing was posted. Pick a later time and schedule it again.",
    } as const;
    const notes = { network_choice_changed: 'Check TikTok choices', video_too_long: 'Video too long for TikTok', account_not_private: 'Your TikTok account must be private', cannot_post_now: "TikTok isn't taking posts now" } as const;
    for (const problem of ['network_choice_changed', 'video_too_long', 'account_not_private', 'cannot_post_now'] as const) {
      const held = tiktok({ state: 'on_hold', problem });
      expect(postLine(held).words).toBe(lines[problem]);
      expect(postLine(held).action).toBeNull();
      expect(rowNote(held)).toBe(notes[problem]);
      // Schedule again sends it once fixed: the person picks a time, as for any hold past its time.
      expect(needsYou(held)).toBe(true);
      // Its account needs reconnecting too: the line still says what TikTok wants, and offers the reconnect.
      const away = tiktok({ state: 'on_hold', problem, socialAccount: { id: 'sa-t', network: 'tiktok', handle: 'maya.builds', name: 'Maya', state: 'needs_reconnecting' } });
      expect(postLine(away).words).toBe(`${lines[problem]} Before that, reconnect TikTok.`);
      expect(postLine(away).action?.label).toBe('Reconnect');
      expect(rowNote(away)).toBe(notes[problem]);
      const gone = tiktok({ state: 'on_hold', problem, socialAccount: { id: 'sa-t', network: 'tiktok', handle: 'maya.builds', name: 'Maya', state: 'disconnected' } });
      expect(postLine(gone).words).toBe(`${lines[problem]} Before that, connect TikTok again.`);
      expect(postLine(gone).action?.label).toBe('Connect again');
    }
  });

  it('that TikTok took and then could not use says which, and that nothing was posted', () => {
    expect(postLine(tiktok({ state: 'failed', problem: 'video_refused' })).words).toBe("TikTok couldn't use a file in this post. Nothing was posted. Change the video or images, then schedule it again.");
    expect(postLine(tiktok({ state: 'failed', problem: 'fetch_failed' })).words).toBe("TikTok couldn't get this post's video or images. Nothing was posted. Pick a time and schedule it again.");
  });

  it('being checked says it is not known yet, and that TikTok can take a few minutes', () => {
    expect(postLine(tiktok({ state: 'checking' })).words).toBe("We don't know yet. We are checking with TikTok. TikTok can take a few minutes to process a post.");
    expect(postLine(post({ state: 'checking' })).words).toBe("We don't know yet. We are checking with Bluesky.");
  });
});
