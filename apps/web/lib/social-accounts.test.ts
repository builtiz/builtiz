import type { Connected, Post, SocialAccount } from '@builtiz/contracts';
import { describe, expect, it } from 'vitest';
import type { Choices } from './social-account-choice';
import {
  bannerFor,
  canChangeAccount,
  cannotPostWords,
  checkBeforeSending,
  chipFor,
  chipLabel,
  chipName,
  choiceWords,
  choosableOf,
  chosenAccount,
  connectedWords,
  connectKind,
  countOwner,
  countWords,
  disconnectedWords,
  disconnectQuestion,
  emptiesPassword,
  FAILED_LINE,
  fieldOf,
  formKind,
  formWords,
  heldPastItsTime,
  needsYou,
  looksLikeAppPassword,
  networkOf,
  onHoldCount,
  placeFor,
  placeLine,
  postLine,
  postPlaceLine,
  postsAtDisconnect,
  problemWords,
  rowNote,
  rowWords,
  scheduledAgain,
  scheduledFor,
  sentElsewhere,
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
  handle: 'demo.bsky.social',
  name: 'Demo Builder',
  avatarUrl: null,
  state: 'connected',
  problem: null,
  signInEndsAt: null,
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
  const second = account({ id: 'sa-2', handle: 'second.bsky.social' });
  const waiting = account({ state: 'needs_reconnecting', problem: 'needs_reconnecting' });
  const none: Choices = { last: null, drafts: {} };
  const chose = (last: string | null, drafts: Record<string, string> = {}): Choices => ({ last, drafts });

  it('can be set to every account that is connected or needs reconnecting, never a disconnected one', () => {
    expect(choosableOf([account(), { ...second, state: 'needs_reconnecting' }, account({ id: 'sa-3', state: 'disconnected' })]).map((row) => row.id)).toEqual(['sa-1', 'sa-2']);
  });

  it('is the test network only when no account can be chosen at all', () => {
    expect(chosenAccount([], none, null)).toBeNull();
    expect(chosenAccount([account({ state: 'disconnected' })], chose('sa-1', { d1: 'sa-1' }), 'd1')).toBeNull();
    expect(chipName(null)).toBe('Test network');
    expect(chipLabel(null)).toBe('Posts on the test network');
  });

  it('is the one connected account, with nothing to choose', () => {
    expect(chosenAccount([account()], none, null)?.id).toBe('sa-1');
    expect(chipName(account())).toBe('@demo.bsky.social');
    expect(chipLabel(account())).toBe('Posts on @demo.bsky.social');
  });

  it('a new draft starts on the account chosen last, else the oldest connected one', () => {
    expect(chosenAccount([account(), second], chose('sa-2'), null)?.id).toBe('sa-2');
    expect(chosenAccount([account(), second], none, null)?.id).toBe('sa-1');
    expect(chosenAccount([account(), second], chose('gone'), null)?.id).toBe('sa-1');
  });

  it('a reopened draft shows its own account, not the last one chosen elsewhere', () => {
    // Draft ONE was set to @second, then Draft TWO to @demo, which is now the last choice.
    const choices = chose('sa-1', { 'draft-one': 'sa-2', 'draft-two': 'sa-1' });
    expect(chosenAccount([account(), second], choices, 'draft-one')?.id).toBe('sa-2');
    expect(chosenAccount([account(), second], choices, 'draft-two')?.id).toBe('sa-1');
    expect(placeFor(null, [account(), second], choices, 'draft-one')?.id).toBe('sa-2');
    // A draft with no choice of its own starts where a new post does.
    expect(chosenAccount([account(), second], choices, 'draft-three')?.id).toBe('sa-1');
  });

  it('an account that goes to needs reconnecting keeps the draft on it', () => {
    const choices = chose('sa-1', { d1: 'sa-1' });
    expect(chosenAccount([waiting, second], choices, 'd1')?.id).toBe('sa-1');
    expect(placeFor(null, [waiting, second], choices, 'd1')?.id).toBe('sa-1');
    // The same for a new draft whose last choice now needs reconnecting.
    expect(chosenAccount([waiting, second], chose('sa-1'), null)?.id).toBe('sa-1');
  });

  it('with no connected account but one needing reconnecting it is that one, never the test network', () => {
    expect(chosenAccount([waiting], none, null)?.id).toBe('sa-1');
    expect(chosenAccount([account({ id: 'sa-0', state: 'disconnected' }), waiting, { ...second, state: 'needs_reconnecting' }], none, null)?.id).toBe('sa-1');
    expect(placeFor(null, [waiting], none, null)?.id).toBe('sa-1');
    // A connected one comes before an older one that needs reconnecting, when nothing was chosen.
    expect(chosenAccount([waiting, second], none, null)?.id).toBe('sa-2');
  });

  it('a remembered account that was disconnected falls back', () => {
    const gone = account({ state: 'disconnected', onHold: 1 });
    expect(chosenAccount([gone, second], chose('sa-1', { d1: 'sa-1' }), 'd1')?.id).toBe('sa-2');
    // The draft's own is gone, the last choice still stands.
    expect(chosenAccount([gone, second, account({ id: 'sa-3' })], chose('sa-3', { d1: 'sa-1' }), 'd1')?.id).toBe('sa-3');
    expect(placeFor(null, [gone], chose('sa-1', { d1: 'sa-1' }), 'd1')).toBeNull();
  });

  it('a post scheduled again goes back to its own account while that can be chosen, unless another was picked', () => {
    const failed = post({ state: 'failed', socialAccount: { id: 'sa-2', network: 'bluesky', handle: 'second.bsky.social', name: '', state: 'connected' } });
    expect(placeFor(failed, [account(), second], none, 'd1')?.id).toBe('sa-2');
    expect(placeFor(failed, [account(), second], none, 'd1', 'sa-1')?.id).toBe('sa-1');
    expect(placeFor(failed, [account(), { ...second, state: 'needs_reconnecting' }], none, 'd1')?.id).toBe('sa-2');
    expect(placeFor(failed, [account(), { ...second, state: 'disconnected' }], none, 'd1')?.id).toBe('sa-1');
    expect(placeFor(null, [account(), second], chose('sa-2'), null)?.id).toBe('sa-2');
    expect(placeFor(null, [], none, null)).toBeNull();
    // A pick that cannot be chosen any more is not used.
    expect(placeFor(null, [account(), { ...second, state: 'disconnected' }], none, null, 'sa-2')?.id).toBe('sa-1');
  });

  it('a post on hold stays on its account, unless a connected one was picked for it', () => {
    const held = post({ state: 'on_hold', problem: 'needs_reconnecting', socialAccount: { id: 'sa-1', network: 'bluesky', handle: 'demo.bsky.social', name: '', state: 'needs_reconnecting' } });
    const accounts = [waiting, second];
    expect(sentElsewhere(held, accounts, null)).toBe(false);
    expect(sentElsewhere(held, accounts, 'sa-1')).toBe(false);
    expect(sentElsewhere(held, accounts, 'sa-2')).toBe(true);
    expect(sentElsewhere(held, [waiting, { ...second, state: 'needs_reconnecting' }], 'sa-2')).toBe(false);
    expect(sentElsewhere(post(), accounts, 'sa-2')).toBe(false);
    expect(placeFor(held, accounts, chose('sa-2', { d1: 'sa-2' }), 'd1')?.id).toBe('sa-1');
    expect(placeFor(held, accounts, none, 'd1', 'sa-2')?.id).toBe('sa-2');
    expect(scheduledAgain(held)).toBe(false);
    expect(scheduledAgain(held, true)).toBe(true);
    expect(scheduledAgain(post({ state: 'failed' }))).toBe(true);
    expect(scheduledAgain(post())).toBe(false);
    expect(scheduledAgain(null)).toBe(false);
  });

  it('a scheduled post can change account when a connected one other than its own exists', () => {
    expect(canChangeAccount(post(), [account()])).toBe(false);
    expect(canChangeAccount(post(), [account(), second])).toBe(true);
    expect(canChangeAccount(post(), [account(), { ...second, state: 'needs_reconnecting' }])).toBe(false);
    expect(canChangeAccount(post({ network: 'test', socialAccount: null }), [account()])).toBe(true);
    expect(canChangeAccount(post({ network: 'test', socialAccount: null }), [])).toBe(false);
    expect(canChangeAccount(post({ state: 'posting' }), [account(), second])).toBe(false);
    expect(canChangeAccount(post({ state: 'on_hold' }), [account(), second])).toBe(false);
  });

  it('says where the post will appear under the date and time', () => {
    expect(placeLine(null)).toBe('No social account is connected yet, so this will not appear on X, LinkedIn or Bluesky.');
    expect(placeLine(account())).toBe('This will post on Bluesky as @demo.bsky.social.');
    expect(placeLine(waiting)).toBe('This will post on Bluesky as @demo.bsky.social after you reconnect.');
    expect(postPlaceLine(post(), 1)).toBe('This will post on Bluesky as @demo.bsky.social.');
    expect(postPlaceLine(post({ network: 'test', socialAccount: null }), 0)).toBe('No social account is connected yet, so this will not appear on X, LinkedIn or Bluesky.');
    // Social accounts exist, but none can be chosen now: "yet" would not be true.
    expect(placeLine(null, 2)).toBe('No social account is connected right now, so this will not appear anywhere.');
    expect(postPlaceLine(post({ network: 'test', socialAccount: null }), 0, 1)).toBe('No social account is connected right now, so this will not appear anywhere.');
    expect(testNetworkNote('test', 0, 1)).toBe('No social account is connected right now, so this will not appear anywhere.');
    expect(postPlaceLine(post({ network: 'test', socialAccount: null }), 1)).toBe('This post has no social account, so it will not appear anywhere. Choose one above.');
  });
});

describe('the chip above the words', () => {
  const second = account({ id: 'sa-2', handle: 'second.bsky.social' });
  const waiting = account({ state: 'needs_reconnecting', problem: 'needs_reconnecting' });
  const view = (input: Partial<Parameters<typeof chipFor>[0]>) => chipFor({ post: null, again: false, place: null, accounts: [], ready: true, ...input });

  it('a draft shows where Schedule will send it, with a menu when 2 or more accounts can be chosen', () => {
    expect(view({ place: account(), accounts: [account()] })).toEqual({ ownPlace: false, account: account(), network: 'bluesky', choices: [], waits: null, placeWords: 'This will post on Bluesky as @demo.bsky.social.' });
    expect(view({ place: second, accounts: [account(), second] }).choices.map((row) => row.id)).toEqual(['sa-1', 'sa-2']);
    expect(view({ place: second, accounts: [account(), second, account({ id: 'sa-3', state: 'disconnected' })] }).choices.map((row) => row.id)).toEqual(['sa-1', 'sa-2']);
  });

  it('shows the test network only when no account can be chosen', () => {
    expect(view({})).toMatchObject({ account: null, network: 'test', choices: [], waits: null, placeWords: 'No social account is connected yet, so this will not appear on X, LinkedIn or Bluesky.' });
    expect(view({ accounts: [account({ state: 'disconnected' })] })).toMatchObject({ account: null, network: 'test', placeWords: 'No social account is connected right now, so this will not appear anywhere.' });
  });

  it('a chosen account that needs reconnecting is shown as such, and the line under the fields agrees', () => {
    const chip = view({ place: waiting, accounts: [waiting, second] });
    expect(chip.account?.id).toBe('sa-1');
    expect(chip.network).toBe('bluesky');
    expect(chip.waits).toEqual({ words: 'Bluesky needs reconnecting. This post will wait on hold until you reconnect.', accountId: 'sa-1' });
    expect(chip.placeWords).toBe('This will post on Bluesky as @demo.bsky.social after you reconnect.');
    expect(chip.placeWords).not.toMatch(/Test network|No social account/);
    // In the menu it is listed with the words after the handle.
    expect(chip.choices.map(choiceWords)).toEqual([
      { name: '@demo.bsky.social', note: 'needs reconnecting' },
      { name: '@second.bsky.social', note: null },
    ]);
    // Alone, with nothing else to choose: still named, never the test network.
    expect(view({ place: waiting, accounts: [waiting] })).toMatchObject({ account: waiting, choices: [], waits: { accountId: 'sa-1' } });
  });

  it('a scheduled post names its own account, and offers the connected ones when another exists', () => {
    expect(view({ post: post(), accounts: [account()] })).toMatchObject({ ownPlace: true, account: { id: 'sa-1' }, choices: [], placeWords: 'This will post on Bluesky as @demo.bsky.social.' });
    expect(view({ post: post(), accounts: [account(), second] }).choices.map((row) => row.id)).toEqual(['sa-1', 'sa-2']);
    const onTest = view({ post: post({ network: 'test', socialAccount: null }), accounts: [account()] });
    expect(onTest).toMatchObject({ ownPlace: true, account: null, network: 'test', placeWords: 'This post has no social account, so it will not appear anywhere. Choose one above.' });
    expect(onTest.choices.map((row) => row.id)).toEqual(['sa-1']);
  });

  it('a scheduled post whose account needs reconnecting says it will wait', () => {
    const chip = view({ post: post(), accounts: [waiting, second] });
    expect(chip.waits?.accountId).toBe('sa-1');
    expect(chip.placeWords).toBe('This will post on Bluesky as @demo.bsky.social after you reconnect.');
    expect(chip.choices.map((row) => row.id)).toEqual(['sa-1', 'sa-2']);
  });

  it('a post on hold opens its chip when another account is connected, so it can be sent there', () => {
    const held = post({ state: 'on_hold', problem: 'needs_reconnecting', socialAccount: { id: 'sa-1', network: 'bluesky', handle: 'demo.bsky.social', name: '', state: 'needs_reconnecting' } });
    const waitingChip = view({ post: held, place: waiting, accounts: [waiting, second] });
    expect(waitingChip).toMatchObject({ ownPlace: true, account: { id: 'sa-1' }, waits: null });
    expect(waitingChip.choices.map((row) => row.id)).toEqual(['sa-1', 'sa-2']);
    // Nothing to send it to: the chip only says.
    expect(view({ post: held, place: waiting, accounts: [waiting] }).choices).toEqual([]);
    expect(view({ post: held, place: waiting, accounts: [waiting, { ...second, state: 'needs_reconnecting' }] }).choices).toEqual([]);
    // Set to the connected one: the chip shows it, and the line under the fields names it.
    const sent = view({ post: held, again: true, place: second, accounts: [waiting, second] });
    expect(sent).toMatchObject({ ownPlace: false, account: { id: 'sa-2' }, waits: null, placeWords: 'This will post on Bluesky as @second.bsky.social.' });
    expect(sent.choices.map((row) => row.id)).toEqual(['sa-1', 'sa-2']);
    // A post whose social account was removed can be sent to a connected one too.
    expect(view({ post: { ...held, socialAccount: null }, accounts: [second] }).choices.map((row) => row.id)).toEqual(['sa-2']);
  });

  it('a post that is posting, checking or posted only says', () => {
    for (const state of ['posting', 'checking', 'posted'] as const) expect(view({ post: post({ state }), accounts: [account(), second] }).choices).toEqual([]);
  });

  it('offers nothing and says nothing under the fields until the social accounts are read, unless the post names its own', () => {
    expect(view({ ready: false })).toMatchObject({ choices: [], placeWords: '' });
    expect(view({ ready: false, post: post() })).toMatchObject({ ownPlace: true, choices: [], placeWords: 'This will post on Bluesky as @demo.bsky.social.' });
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
    expect(networkOf(post({ state: 'on_hold', socialAccount: { id: 'sa-1', network: 'bluesky', handle: 'demo.bsky.social', name: '', state: 'needs_reconnecting' } }), null)).toBe('bluesky');
    expect(networkOf(post({ state: 'on_hold' }), null)).toBe('test');
    // On hold and set to another account: that account's rules.
    expect(networkOf(post({ state: 'on_hold', network: 'test', socialAccount: null }), account(), true)).toBe('bluesky');
  });

  it('says whose limit it is', () => {
    expect(countOwner('bluesky')).toBe("Bluesky's limit");
    expect(countOwner('test')).toBe('Short version, for X and Bluesky');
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
    expect(postLine(post({ state: 'failed', problem: 'not_found_after_check' })).words).toBe('Builtiz checked, and Bluesky does not have this post. Nothing was posted. Pick a time and schedule it again.');
    expect(postLine(post({ state: 'failed', network: 'test', socialAccount: null })).words).toBe(FAILED_LINE);
  });

  it('scheduled: quiet, unless the network asked Builtiz to wait', () => {
    expect(postLine(post())).toEqual({ words: null, action: null, link: null });
    expect(postLine(post({ problem: 'limited' })).words).toBe('Bluesky asked Builtiz to wait. Builtiz will post this as soon as Bluesky allows.');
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
    // A scheduled post its network asked Builtiz to wait with carries a short note.
    expect(rowNote(post({ problem: 'limited' }))).toBe('Waiting for Bluesky');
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
});

describe('after the person said a post is not on LinkedIn', () => {
  it('says when it can be scheduled again, since LinkedIn may still show it late', async () => {
    const { postLine } = await import('./social-accounts');
    const sent = Date.parse('2026-11-24T06:00:00Z');
    const post = { state: 'failed' as const, network: 'linkedin' as const, socialAccount: null, problem: 'not_on_network' as const, url: null, publishAt: new Date(sent).toISOString() };
    expect(postLine(post, { zone: 'America/Los_Angeles', now: sent + 60_000 }).words).toBe("You said this post isn't on LinkedIn. Nothing was posted. You can schedule it again from 10:15 PM.");
    expect(postLine(post, { zone: 'America/Los_Angeles', now: sent + 16 * 60_000 }).words).toBe("You said this post isn't on LinkedIn. Nothing was posted. Pick a time and schedule it again.");
  });
});
