import type { Assistant } from '@builtiz/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AssistantChoices } from '../components/assistant-choices';
import { POSTING_LIMITS, DRAFTS_ONLY_LIMIT, CHOICES, choicesFor, postsTodayLine, scheduledByAlike, scheduledByLine, xAssistantAccountLabel } from './assistants';
import { allowCode, allowDraftsRequest, allowRequest, consentChoice, consentReview, reviewAgainChoice, type ConsentReview, ASSISTANTS_PROMISE, denyCode, describeCode, readCode, shownCode, changeLine, connectedLine, describeRequest, disconnectAssistant, disconnectWords, emailsSavedLine, lastUsedLine, mayPostToName, notAnsweredLine, savedLine, saveEmailsBeforePosts, serverAddress, startingChoice, onThisComputer, rowWords } from './assistants';
import { assistantPostEmailsOf, isAccountSettings, isAssistantRequest, isMe, ON_THIS_COMPUTER, type SocialAccount } from '@builtiz/contracts';

import { saveAssistantAccess, settingsAccessChange } from './settings-assistant-access';

const ASSISTANT: Assistant = { id: 'a1', name: 'Claude', address: 'claude.ai', canPost: false, socialAccountIds: ['s1', 'gone'], connectedAt: '2026-12-01T00:00:00.000Z', lastUsedAt: null, postsToday: 0, disconnectedSocialAccounts: 0 };

afterEach(() => vi.unstubAllGlobals());

function answer(status: number, body?: unknown) {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

it('distinguishes an explicit drafts-only request from the regular choice without guessing at malformed values', () => {
  const request = { name: 'Library', address: 'demo.example.test', connected: null };
  expect(isAssistantRequest(request)).toBe(true);
  expect(isAssistantRequest({ ...request, draftsOnlySignIn: true })).toBe(true);
  expect(isAssistantRequest({ ...request, draftsOnlySignIn: 'true' })).toBe(false);
  expect(isAssistantRequest({ ...request, draftsOnlySignIn: null })).toBe(false);
});

describe('the shared daily assistant request count', () => {
  it('only shows the count while an assistant may post', () => {
    expect(postsTodayLine([])).toBeNull();
    expect(postsTodayLine([{ canPost: false, postsToday: 2 }])).toBeNull();
  });

  it('describes zero, one and multiple requests without counting destinations', () => {
    expect(postsTodayLine([{ canPost: true, postsToday: 0 }])).toBe('Your AI assistants used 0 scheduling or posting requests today, out of 10.');
    expect(postsTodayLine([{ canPost: true, postsToday: 1 }, { canPost: true, postsToday: 1 }])).toBe('Your AI assistants used 1 scheduling or posting request today, out of 10.');
    expect(postsTodayLine([{ canPost: false, postsToday: 2 }, { canPost: true, postsToday: 2 }])).toBe('Your AI assistants used 2 scheduling or posting requests today, out of 10.');
  });

  it('clamps the count and gives the existing reset help when the shared limit is reached', () => {
    const line = 'Your AI assistants used 10 scheduling or posting requests today, out of 10. The limit resets tomorrow. You can still schedule posts yourself.';
    expect(postsTodayLine([{ canPost: true, postsToday: 10 }])).toBe(line);
    expect(postsTodayLine([{ canPost: true, postsToday: 11 }])).toBe(line);
  });
});

describe('the permission screen\'s starting choice', () => {
  it('starts a new assistant on "Drafts only" without selecting posting accounts', () => {
    expect(startingChoice(null, ['s1', 's2'])).toEqual({ canPost: false, socialAccountIds: [] });
    expect(startingChoice(null, [])).toEqual({ canPost: false, socialAccountIds: [] });
  });

  it('starts a connected one on what it may do today, without accounts that are gone', () => {
    expect(startingChoice(ASSISTANT, ['s1', 's2'])).toEqual({ canPost: false, socialAccountIds: ['s1'] });
  });

  it('keeps scheduling on for a returning assistant without adding newly connected accounts', () => {
    expect(startingChoice({ ...ASSISTANT, canPost: true }, ['s1', 's2'])).toEqual({ canPost: true, socialAccountIds: ['s1'] });
  });

  it('keeps a connected one\'s accounts when the list could not be read', () => {
    expect(startingChoice(ASSISTANT, null)).toEqual({ canPost: false, socialAccountIds: ['s1', 'gone'] });
    expect(startingChoice(null, null)).toEqual({ canPost: false, socialAccountIds: [] });
  });
});

describe('bulk posting account selection', () => {
  const first: SocialAccount = {
    id: 'first', network: 'bluesky', handle: 'one.example.test', name: '', avatarUrl: null,
    state: 'connected', problem: null, connectedAt: '2026-12-01T00:00:00Z', signInEndsAt: null, textMax: null, onHold: 0,
  };
  const second: SocialAccount = { ...first, id: 'second', handle: 'two.example.test', state: 'needs_reconnecting' };
  const unavailable: SocialAccount[] = [
    { ...first, id: 'gone', state: 'disconnected' },
    { ...first, id: 'video', network: 'tiktok' },
  ];

  it.each(['allow', 'settings'] as const)('counts only the accounts shown on %s and never submits the form', place => {
    const render = (accounts: SocialAccount[] | null, ids: string[], canPost = true, disabled = false) =>
      renderToStaticMarkup(createElement(AssistantChoices, {
        name: 'Test assistant', place, socialAccounts: accounts, onChange: () => {}, disabled,
        value: { canPost, socialAccountIds: ids },
      }));
    const available = [first, second, ...unavailable];
    for (const accounts of [null, [], unavailable, [first, ...unavailable]]) {
      expect(render(accounts, [])).not.toMatch(/Select all|Clear all/);
    }
    expect(render(available, [], false)).not.toMatch(/Select all|Clear all/);
    const partial = render(available, ['second', 'gone']);
    expect(partial).toContain('1 of 2 selected');
    expect(partial).toMatch(/<button[^>]*type="button"[^>]*>Select all<\/button>/);
    const all = render(available, ['first', 'second'], true, true);
    expect(all).toContain('2 of 2 selected');
    expect(all.split('<fieldset').at(-1)).toMatch(/^[^>]*disabled=""[\s\S]*>Clear all<\/button>/);
    expect(render([...available, { ...first, id: 'new' }], ['first', 'second'])).toContain('2 of 3 selected');
  });
});

describe('words', () => {
  it('shows recorded activity in the account\'s time zone', () => {
    const LA = 'America/Los_Angeles';
    // 4 Dec, 3:59 PM in Los Angeles.
    const now = Date.parse('2026-12-04T23:59:00Z');
    expect(lastUsedLine(null, now, LA)).toBe('Not used yet');
    expect(lastUsedLine('2026-12-04T17:00:00Z', now, LA)).toBe('Activity recorded Fri, Dec 4, 9:00 AM (Los Angeles time)');
    // 4 Dec, 4:00 AM UTC is still 3 Dec in Los Angeles.
    expect(lastUsedLine('2026-12-04T04:00:00Z', now, LA)).toBe('Activity recorded Thu, Dec 3, 8:00 PM (Los Angeles time)');
    expect(lastUsedLine('2026-11-24T20:00:00Z', now, LA)).toBe('Activity recorded Tue, Nov 24, 12:00 PM (Los Angeles time)');
    // Just after midnight in Los Angeles, a use at 11 PM the evening before is yesterday.
    expect(lastUsedLine('2026-12-05T07:00:00Z', Date.parse('2026-12-05T08:00:01Z'), LA)).toBe('Activity recorded Fri, Dec 4, 11:00 PM (Los Angeles time)');
  });

  it.each(['allow', 'settings'] as const)('explains chat approval and the alternative on %s', place => {
    const html = renderToStaticMarkup(createElement(AssistantChoices, {
      name: 'Assistant', value: startingChoice(null, []), onChange: () => {}, socialAccounts: [], place,
    }));
    expect(html).toContain('Allow scheduling');
    expect(html).toContain('schedule, post and unschedule');
    expect(html.match(/see connected accounts, read posts and edit drafts/g)).toHaveLength(1);
    expect(html).toContain('You schedule or post them yourself.');
    expect(html).toContain('ask you first');
    expect(html).toContain('cannot check what you agreed to in chat');
    expect(html).toContain('Drafts only');
    expect(ASSISTANTS_PROMISE).toContain('cannot check what you agreed to in chat');
    expect(ASSISTANTS_PROMISE).toContain('Drafts only');
    expect(POSTING_LIMITS.join(' ')).toContain('until posting starts');
    expect(DRAFTS_ONLY_LIMIT).toBe("It can't schedule or post.");
    expect([html, ASSISTANTS_PROMISE, ...POSTING_LIMITS].join(' ')).not.toMatch(/never posts without|only after you confirm/i);
  });

  it.each(['allow', 'settings'] as const)('explains the saved public counts once for either assistant permission on %s', place => {
    const render = (address: string, canPost: boolean) => renderToStaticMarkup(createElement(AssistantChoices, {
      name: 'Studio', value: { canPost, socialAccountIds: [] }, onChange: () => {},
      socialAccounts: [], place, choices: choicesFor({ address }),
    }));
    for (const canPost of [true, false]) {
      const html = render('claude.ai', canPost);
      expect(html.match(/When your assistant checks stats on Bluesky or Mastodon, Builtiz can save the public counts and time\./g)).toHaveLength(1);
      expect(render('builtiz login, in a terminal', canPost)).not.toContain('save the public counts');
    }
  });

  it.each(['allow', 'settings'] as const)('explains the X posting review and private label for both access levels on %s', place => {
    const account: SocialAccount = {
      id: 'b7eea127-47da-4d6f-8c86-d87bf0dee456', network: 'x', handle: 'studio', name: 'Studio',
      avatarUrl: null, state: 'connected', problem: null, connectedAt: '2026-12-01T00:00:00Z',
      signInEndsAt: null, textMax: null, onHold: 0,
    };
    for (const canPost of [true, false]) {
      const html = renderToStaticMarkup(createElement(AssistantChoices, {
        name: 'Claude', value: { canPost, socialAccountIds: canPost ? [account.id] : [] },
        onChange: () => {}, socialAccounts: [account], place,
      }));
      expect(html).toContain('Assistants see a private label for each X account.');
      expect(html).toContain('If you include X, review and confirm all destinations in Builtiz.');
      if (canPost) {
        expect(html).toContain('@studio');
        expect(html).toContain('X account · b7eea127');
        expect(html).toContain('Review in Builtiz');
      }
    }
    expect(ASSISTANTS_PROMISE).toContain('If you include X, review and confirm all destinations in Builtiz.');
    expect(xAssistantAccountLabel(account.id.toUpperCase())).toBe('X account · b7eea127');
  });

  it.each(['allow', 'settings'] as const)('shows the full account name and network together on %s', place => {
    const account: SocialAccount = {
      id: 'long', network: 'bluesky', handle: `${'long'.repeat(24)}.example.test`, name: '',
      avatarUrl: null, state: 'connected', problem: null, connectedAt: '2026-12-01T00:00:00.000Z',
      signInEndsAt: null, textMax: null, onHold: 0,
    };
    const telegram: SocialAccount = {
      ...account, id: 'telegram', network: 'telegram', handle: '',
      name: 'Private book club · 2', state: 'needs_reconnecting',
    };
    const html = renderToStaticMarkup(createElement(AssistantChoices, {
      name: 'Assistant', value: { canPost: true, socialAccountIds: [telegram.id] },
      onChange: () => {}, socialAccounts: [account, telegram], place,
    }));
    const labels = html.match(/<label[^>]*>.*?<\/label>/g) ?? [];
    const sky = labels.find(label => label.includes(account.handle))!;
    const chat = labels.find(label => label.includes(telegram.name))!;
    expect(sky).toContain('type="checkbox"');
    expect(sky).not.toContain('checked=""');
    expect(sky).toContain(`<span>@${account.handle}</span><span class="text-sm text-muted-foreground">Bluesky</span>`);
    expect(chat).toContain('checked=""');
    expect(chat).toContain(`<span>${telegram.name}</span><span class="text-sm text-muted-foreground">Telegram</span>`);
    expect(chat).toContain('Needs reconnecting');
    for (const label of [sky, chat]) {
      expect(label).toContain('[overflow-wrap:anywhere]');
      expect(label).not.toContain('truncate');
    }
  });

  it('tells an app on this computer from a web address, by the words the API sends', () => {
    expect(onThisComputer(ON_THIS_COMPUTER)).toBe(true);
    expect(onThisComputer(`${ON_THIS_COMPUTER} that opens cursor: links`)).toBe(true);
    expect(onThisComputer('claude.ai')).toBe(false);
    // A host that only starts with the same letters is still a host.
    expect(onThisComputer('an-app-on-this-computer.example')).toBe(false);
  });
  it('says that a "Drafts only" assistant let to post may need to connect again, and only then', () => {
    expect(changeLine({ name: 'Claude', canPost: true })).toBe('Changes apply on the next request.');
    expect(changeLine({ name: 'Claude', canPost: false })).toBe("Changes apply on the next request. If you allow scheduling, you may need to reconnect Builtiz from Claude.");
    expect(savedLine({ canPost: false }, { name: 'Claude', canPost: true })).toBe("Saved. If Claude says it can't schedule yet, connect Builtiz again from Claude.");
    expect(savedLine({ canPost: true }, { name: 'Claude', canPost: false })).toBe('Saved. Claude follows this the next time it uses Builtiz.');
    expect(savedLine({ canPost: true }, { name: 'Claude', canPost: true })).toBe('Saved. Claude follows this the next time it uses Builtiz.');
  });

  it('says Disconnect leaves the posts it scheduled, and that pressing again after no answer is safe', () => {
    expect(disconnectWords('Claude')).toContain('The drafts it wrote stay. The posts it scheduled still post at their times. You can unschedule them in Builtiz.');
    expect(notAnsweredLine(true)).toBe('Builtiz did not answer, so this may not have worked. Press Allow again.');
    expect(notAnsweredLine(false)).toBe('Builtiz did not answer. Press Not now again.');
  });

  it('shows the connection date and time, including the year when needed', () => {
    const now = Date.parse('2026-12-04T20:00:00Z');
    expect(connectedLine('2026-12-04T18:00:00Z', now, 'America/Los_Angeles')).toBe('Connected Fri, Dec 4, 10:00 AM (Los Angeles time)');
    expect(connectedLine('2025-12-04T18:00:00Z', now, 'America/Los_Angeles')).toBe('Connected Thu, Dec 4, 2025, 10:00 AM (Los Angeles time)');
  });

  it('gives the address to paste: the one this copy is given, else its own', () => {
    expect(serverAddress('https://app.builtiz.com', undefined)).toBe('https://app.builtiz.com/mcp');
    expect(serverAddress('https://app.builtiz.com', 'https://mcp.builtiz.com/mcp')).toBe('https://mcp.builtiz.com/mcp');
  });
});

describe("a Settings row's words", () => {
  const now = Date.parse('2026-12-09T19:05:00Z');
  const LA = 'America/Los_Angeles';
  const account = (id: string, state: SocialAccount['state'] = 'connected'): SocialAccount => ({ id, network: 'bluesky', handle: `${id}.example`, name: '', avatarUrl: null, state, problem: null, connectedAt: '2026-12-01T00:00:00.000Z', signInEndsAt: null, textMax: null, onHold: 0 });
  const accounts = [account('s1'), account('s2'), account('s3'), account('gone', 'disconnected')];
  const claude = { name: 'Claude', address: 'claude.ai', canPost: true, socialAccountIds: ['s1', 's3'], lastUsedAt: '2026-12-09T18:00:00Z', disconnectedSocialAccounts: 0 };

  it('shows the social accounts it may post to, in the order of Social accounts, and when it was last used', () => {
    const row = rowWords({ ...claude, socialAccountIds: ['s3', 's1'] }, accounts, now, LA);
    expect(row.mark).toBe('web');
    expect(row.time).toBe('Activity recorded Wed, Dec 9, 10:00 AM (Los Angeles time)');
    expect(row.reach).toEqual({ kind: 'accounts', accounts: [accounts[0], accounts[2]] });
    expect(row.problems).toEqual([]);
  });

  it('says "Drafts only" for one that may not post, with no social accounts and no problem', () => {
    const row = rowWords({ ...claude, canPost: false, lastUsedAt: null, disconnectedSocialAccounts: 1 }, accounts, now, LA);
    expect(row.reach).toEqual({ kind: 'drafts' });
    expect(row.time).toBe('Not used yet');
    expect(row.problems).toEqual([]);
  });

  it('says a row that may post but has no social account chosen needs the person, and nothing healthy beside it', () => {
    const row = rowWords({ ...claude, socialAccountIds: [] }, accounts, now, LA);
    expect(row.reach).toBeNull();
    expect(row.problems).toEqual(["It can't post until you choose a social account for it."]);
  });

  it('says which chosen social accounts were disconnected, and only that when none chosen is left', () => {
    const some = rowWords({ ...claude, disconnectedSocialAccounts: 1 }, accounts, now, LA);
    expect(some.reach).toEqual({ kind: 'accounts', accounts: [accounts[0], accounts[2]] });
    expect(some.problems).toEqual(["Claude can't post to 1 social account you chose, because it is disconnected. Connect it again in Social accounts, and Claude may post there again."]);
    // Its only chosen account is disconnected: reconnecting it is the step, not choosing another.
    const none = rowWords({ ...claude, socialAccountIds: ['gone'], disconnectedSocialAccounts: 1 }, accounts, now, LA);
    expect(none.reach).toBeNull();
    expect(none.problems).toEqual(["Claude can't post to 1 social account you chose, because it is disconnected. Connect it again in Social accounts, and Claude may post there again."]);
  });

  it('says how many chosen social accounts need reconnecting, keeps their pictures, and where to reconnect them', () => {
    const one = rowWords(claude, [account('s1', 'needs_reconnecting'), account('s2'), account('s3')], now, LA);
    // Its posts there wait on hold, and post after a reconnect: it may still post there, so the picture stays.
    expect(one.reach).toEqual({ kind: 'accounts', accounts: [account('s1', 'needs_reconnecting'), account('s3')] });
    expect(one.problems).toEqual(['1 social account you chose for Claude needs reconnecting in Social accounts. Posts from Claude there wait on hold, and post at their time only if you reconnect first.']);
    // Every chosen one needs it: still the pictures, never "choose a social account".
    const all = rowWords(claude, [account('s1', 'needs_reconnecting'), account('s2'), account('s3', 'needs_reconnecting')], now, LA);
    expect(all.reach).toEqual({ kind: 'accounts', accounts: [account('s1', 'needs_reconnecting'), account('s3', 'needs_reconnecting')] });
    expect(all.problems).toEqual(['2 social accounts you chose for Claude need reconnecting in Social accounts. Posts from Claude there wait on hold, and post at their time only if you reconnect first.']);
  });

  it('says needs reconnecting the same way when the network says the account cannot post, as Social accounts labels it', () => {
    const blocked: SocialAccount = { ...account('s1', 'needs_reconnecting'), problem: 'account_cannot_post' };
    expect(rowWords(claude, [blocked, account('s3')], now, LA).problems).toEqual(['1 social account you chose for Claude needs reconnecting in Social accounts. Posts from Claude there wait on hold, and post at their time only if you reconnect first.']);
  });

  it('says nothing of an account to reconnect that it may not post to, or when it may not post, or when the accounts could not be read', () => {
    expect(rowWords(claude, [account('s1'), account('s2', 'needs_reconnecting'), account('s3')], now, LA).problems).toEqual([]);
    expect(rowWords({ ...claude, canPost: false }, [account('s1', 'needs_reconnecting')], now, LA).problems).toEqual([]);
    expect(rowWords(claude, null, now, LA).problems).toEqual([]);
  });

  it('says disconnected ones first, then the ones to reconnect, each on its own line', () => {
    const row = rowWords({ ...claude, disconnectedSocialAccounts: 2 }, [account('s1', 'needs_reconnecting'), account('s3'), account('gone', 'disconnected')], now, LA);
    expect(row.problems).toEqual([
      "Claude can't post to 2 social accounts you chose, because they are disconnected. Connect them again in Social accounts, and Claude may post there again.",
      '1 social account you chose for Claude needs reconnecting in Social accounts. Posts from Claude there wait on hold, and post at their time only if you reconnect first.',
    ]);
  });

  it('names each destination by network and account, and says when it needs reconnecting', () => {
    expect(mayPostToName(account('s1'))).toBe('Bluesky, @s1.example');
    expect(mayPostToName(account('s1', 'needs_reconnecting'))).toBe('Bluesky, @s1.example (needs reconnecting)');
  });

  it('says plainly when there is no social account at all, or when they could not be read', () => {
    expect(rowWords(claude, [], now, LA).reach).toEqual({ kind: 'line', words: 'No social accounts connected yet' });
    expect(rowWords(claude, [account('gone', 'disconnected')], now, LA).reach).toEqual({ kind: 'line', words: 'No social accounts connected yet' });
    // It had one, now disconnected: the amber line says so, and "none connected yet" would contradict it.
    const lost = rowWords({ ...claude, socialAccountIds: ['gone'], disconnectedSocialAccounts: 1 }, [account('gone', 'disconnected')], now, LA);
    expect(lost.reach).toBeNull();
    expect(lost.problems).toEqual(["Claude can't post to 1 social account you chose, because it is disconnected. Connect it again in Social accounts, and Claude may post there again."]);
    // Never a wrong list, and never silence.
    const unread = rowWords(claude, null, now, LA);
    expect(unread.reach).toEqual({ kind: 'line', words: "Builtiz couldn't load its social accounts" });
    expect(unread.problems).toEqual([]);
  });

  it('does not list a legacy TikTok grant as working posting access', () => {
    const tiktok = { ...account('video'), network: 'tiktok' } as const;
    const saved = { ...claude, socialAccountIds: ['s1', 'video'] };
    expect(rowWords(saved, [tiktok, account('s1')], now, LA).reach).toEqual({
      kind: 'accounts', accounts: [account('s1')],
    });
    expect(rowWords(saved, [tiktok], now, LA).reach).toEqual({
      kind: 'line', words: 'No connected accounts available for assistant posting',
    });
  });

  it('marks an app on this computer with a laptop', () => {
    expect(rowWords({ ...claude, name: 'Codex', address: ON_THIS_COMPUTER }, accounts, now, LA).mark).toBe('computer');
    // An API a few minutes older than the web app may still send a row whose app has not collected its sign-in: it reads
    // as any other row, and goes once that API is replaced.
    expect(rowWords({ ...claude, signInFinished: false } as typeof claude, accounts, now, LA).mark).toBe('web');
  });
});

const REVIEW: ConsentReview = {
  expectedAccountId: 'account-1', expectedVersion: '1', expectedClient: { name: 'Example assistant', address: 'example.test' }, expectedAccess: null,
};

describe('calls', () => {
  it('only submits posting destinations shown in the current list and strips IDs from Drafts only', () => {
    const selected = { canPost: true, socialAccountIds: ['retained', 'gone', 'absent', 'video'] };
    expect(consentChoice(selected, null)).toBeNull();
    expect(consentChoice(selected, [
      { id: 'retained', network: 'bluesky', state: 'needs_reconnecting' },
      { id: 'gone', network: 'bluesky', state: 'disconnected' },
      { id: 'other', network: 'bluesky', state: 'connected' },
      { id: 'video', network: 'tiktok', state: 'connected' },
    ])).toEqual({ canPost: true, socialAccountIds: ['retained'] });
    expect(consentChoice({ ...selected, canPost: false }, null)).toEqual({ canPost: false, socialAccountIds: [] });
  });

  it('binds consent to the reviewed workspace and access version', () => {
    const request = { name: 'Example assistant', address: 'example.test', connected: null, accountId: 'account-1', accessVersion: '1' };
    expect(consentReview(request, 'account-1')).toEqual(REVIEW);
    expect(consentReview(request, 'another-account')).toBeNull();
    expect(consentReview({ ...request, accessVersion: undefined }, 'account-1')).toBeNull();
    expect(reviewAgainChoice(null, ['previously-allowed'])).toEqual({ canPost: false, socialAccountIds: [] });
  });

  it('records whether a connected assistant had access to saved content when it was reviewed', () => {
    const request = { name: 'Example assistant', address: 'example.test', accountId: 'account-1', accessVersion: '1' };
    for (const canReadSavedContent of [true, false]) {
      expect(consentReview({ ...request, connected: { ...ASSISTANT, canReadSavedContent } }, 'account-1')?.expectedAccess)
        .toMatchObject({ id: ASSISTANT.id, canReadSavedContent });
    }
    expect(consentReview({ ...request, connected: ASSISTANT }, 'account-1')?.expectedAccess)
      .not.toHaveProperty('canReadSavedContent');
  });

  it('sends the signed request as one value, and reads the answer', async () => {
    const fetch = answer(200, { name: 'Claude', address: 'claude.ai', connected: null });
    expect(await describeRequest('a=1&sig=x')).toEqual({ kind: 'ok', value: { name: 'Claude', address: 'claude.ai', connected: null } });
    expect(fetch.mock.calls[0]![0]).toBe('/api/assistants/allow?request=a%3D1%26sig%3Dx');
  });

  it('says "signed out" on 401, so the screen can send the person to sign in', async () => {
    answer(401, { message: 'Sign in to use Builtiz. Nothing was changed.' });
    expect(await describeRequest('a=1')).toEqual({ kind: 'signed_out' });
  });

  it('keeps the API\'s own sentence for a refusal', async () => {
    answer(400, { message: 'This request to connect has expired, so nothing was changed. Start again from your AI assistant.' });
    expect(await allowRequest('a=1', { canPost: true, socialAccountIds: [] }, { read: true, ticked: true }, REVIEW)).toEqual({ kind: 'refused', status: 400, message: 'This request to connect has expired, so nothing was changed. Start again from your AI assistant.' });
  });

  it('requires the dedicated drafts-only review route and does not retry an older API', async () => {
    const fetch = answer(404, { message: 'Review is unavailable.' });
    const choice = { canPost: true, socialAccountIds: ['s1'] };
    expect(await allowDraftsRequest('a=1', choice, REVIEW)).toEqual({ kind: 'refused', status: 404, message: 'Review is unavailable.' });
    expect(fetch.mock.calls.map(call => call[0])).toEqual(['/api/assistants/allow/drafts-reviewed']);
    expect(JSON.parse(String((fetch.mock.calls[0]![1] as RequestInit).body))).toEqual({ request: 'a=1', ...choice, ...REVIEW });
  });

  it('sends the email box with Allow only when posting is chosen and the person changed it', async () => {
    const fetch = answer(200, { url: 'https://claude.ai/back' });
    await allowRequest('a=1', { canPost: true, socialAccountIds: ['s1'] }, { read: true, ticked: false }, REVIEW);
    // "Drafts only" leaves the setting as it is.
    await allowRequest('a=1', { canPost: false, socialAccountIds: [] }, { read: true, ticked: false }, REVIEW);
    // A setting the screen couldn't read is never sent, so Allow can't turn emails back on by mistake.
    await allowRequest('a=1', { canPost: true, socialAccountIds: [] }, { read: null, ticked: null }, REVIEW);
    // Left as it was read: never sent, so a change made in another tab or in Settings since stands.
    await allowRequest('a=1', { canPost: true, socialAccountIds: [] }, { read: true, ticked: true }, REVIEW);
    await allowRequest('a=1', { canPost: true, socialAccountIds: [] }, { read: false, ticked: false }, REVIEW);
    expect(fetch.mock.calls.map((call) => call[0])).toEqual(Array(5).fill('/api/assistants/allow/reviewed'));
    const bodies = fetch.mock.calls.map((call) => JSON.parse(String((call[1] as RequestInit).body)));
    expect(bodies[0]).toEqual({ ...REVIEW, request: 'a=1', canPost: true, socialAccountIds: ['s1'], assistantPostEmails: false });
    expect(bodies[1]).toEqual({ ...REVIEW, request: 'a=1', canPost: false, socialAccountIds: [] });
    expect(bodies[2]).toEqual({ ...REVIEW, request: 'a=1', canPost: true, socialAccountIds: [] });
    expect(bodies[3]).toEqual({ ...REVIEW, request: 'a=1', canPost: true, socialAccountIds: [] });
    expect(bodies[4]).toEqual({ ...REVIEW, request: 'a=1', canPost: true, socialAccountIds: [] });
  });

  it('saves the switch as the account\'s setting, and reads its answer', async () => {
    const fetch = answer(200, { timeZone: null, assistantPostEmails: false });
    expect(await saveEmailsBeforePosts(false)).toEqual({ kind: 'ok', value: { timeZone: null, assistantPostEmails: false } });
    expect(fetch.mock.calls[0]![0]).toBe('/api/account');
    const init = fetch.mock.calls[0]![1] as RequestInit;
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(String(init.body))).toEqual({ assistantPostEmails: false });
  });

  it('keeps posting access untouched when only saved-content permission changes', () => {
    const assistant = { ...ASSISTANT, canPost: true, socialAccountIds: ['s1'], canReadSavedContent: false };
    expect(settingsAccessChange(assistant, { canPost: true, socialAccountIds: ['s1'] }, null, true))
      .toEqual({ canReadSavedContent: true });
    expect(settingsAccessChange({ ...assistant, canReadSavedContent: true }, { canPost: true, socialAccountIds: ['s1'] }, null, false))
      .toEqual({ canReadSavedContent: false });
    expect(settingsAccessChange(assistant, { canPost: true, socialAccountIds: ['s2'] }, null, true)).toBeNull();
    expect(settingsAccessChange(assistant, { canPost: false, socialAccountIds: [] }, null, true))
      .toEqual({ canPost: false, canReadSavedContent: true });
  });

  it('avoids resaving the same access after reopening, undoing an edit or reordering accounts', () => {
    expect(settingsAccessChange(ASSISTANT, { canPost: false, socialAccountIds: [] }, null, true)).toBeNull();
    const posting = { ...ASSISTANT, canPost: true, socialAccountIds: ['s1', 's2'], canReadSavedContent: true };
    const accounts = ['s1', 's2'].map(id => ({ id, network: 'bluesky', state: 'connected' } as const));
    expect(settingsAccessChange(posting, { canPost: true, socialAccountIds: ['s2', 's1'] }, accounts, true)).toBeNull();
    expect(settingsAccessChange(posting, { canPost: true, socialAccountIds: ['s2'] }, accounts, true))
      .toEqual({ canPost: true, socialAccountIds: ['s2'] });
  });

  it('sends saved-content permission alone with its reviewed access snapshot', async () => {
    const expectedAccess = {
      canPost: ASSISTANT.canPost, socialAccountIds: ASSISTANT.socialAccountIds,
      name: ASSISTANT.name, address: ASSISTANT.address, canReadSavedContent: false,
    };
    const saved = { ...ASSISTANT, canReadSavedContent: true };
    const fetch = answer(200, saved);
    expect(await saveAssistantAccess(ASSISTANT.id, { canReadSavedContent: true, expectedAccess }))
      .toEqual({ kind: 'ok', value: saved });
    expect(fetch.mock.calls[0]![0]).toBe('/api/assistants/a1/access');
    const init = fetch.mock.calls[0]![1] as RequestInit;
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(String(init.body))).toEqual({ canReadSavedContent: true, expectedAccess });
  });

  it('sends a change with the page header, and reads an empty answer', async () => {
    const fetch = answer(204);
    expect(await disconnectAssistant('a1')).toEqual({ kind: 'ok', value: null });
    const init = fetch.mock.calls[0]![1] as RequestInit;
    expect(init.method).toBe('DELETE');
    expect(new Headers(init.headers).get('x-builtiz-client')).toBe('web');
  });

  it('treats an answer it cannot read, or no answer, as Builtiz not answering', async () => {
    answer(200, { nope: true });
    expect(await describeRequest('a=1')).toEqual({ kind: 'unreachable' });
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))));
    expect(await describeRequest('a=1')).toEqual({ kind: 'unreachable' });
  });
});

describe('Scheduled by', () => {
  it('is said once when every post has the same one, else per account', () => {
    expect(scheduledByLine([{ scheduledBy: null }, { scheduledBy: 'Claude' }])).toBe('Scheduled by Claude');
    expect(scheduledByLine([{ scheduledBy: null }])).toBeNull();
    expect(scheduledByAlike([{ scheduledBy: 'Claude' }, { scheduledBy: 'Claude' }])).toBe(true);
    expect(scheduledByAlike([{ scheduledBy: null }, { scheduledBy: 'Claude' }])).toBe(false);
  });
});

describe('email notices before an assistant posts', () => {
  it('are known only when the API says them: an older API, or no answer, shows no control', () => {
    expect(assistantPostEmailsOf({ assistantPostEmails: false })).toBe(false);
    expect(assistantPostEmailsOf({ assistantPostEmails: true })).toBe(true);
    expect(assistantPostEmailsOf({})).toBeNull();
    expect(assistantPostEmailsOf(null)).toBeNull();
  });

  it('a setting with another type is not an answer the app reads', () => {
    const me = { user: { id: 'u', email: 'a@b.c', name: '' }, accountId: 'a', timeZone: null };
    expect(isMe(me)).toBe(true);
    expect(isMe({ ...me, assistantPostEmails: false })).toBe(true);
    expect(isMe({ ...me, assistantPostEmails: 'no' })).toBe(false);
    expect(isAccountSettings({ timeZone: null, assistantPostEmails: true })).toBe(true);
    expect(isAccountSettings({ timeZone: null })).toBe(false);
    expect(isAccountSettings({ timeZone: null, assistantPostEmails: 1 })).toBe(false);
  });

  it('say what Builtiz does once saved, and how to stop a post without the email', () => {
    expect(emailsSavedLine(true)).toBe('Saved. Builtiz emails you before an AI assistant posts.');
    expect(emailsSavedLine(false)).toBe("Saved. Builtiz won't email you before an AI assistant posts. You can still unschedule its posts in Builtiz.");
  });
});


describe("a terminal's code (builtiz login)", () => {
  it('reads a code as the terminal shows it, in any case, with a dash or spaces, and refuses anything else', () => {
    expect(readCode('ABCD-EFGH')).toBe('ABCDEFGH');
    expect(readCode(' abcd efgh ')).toBe('ABCDEFGH');
    expect(readCode('wxyz2345')).toBe('WXYZ2345');
    // The library's codes never hold I, O, 0 or 1: a code with them was mistyped.
    expect(readCode('ABCD-EFG1')).toBeNull();
    expect(readCode('ABCDEFG')).toBeNull();
    expect(readCode('ABCDEFGHJ')).toBeNull();
    expect(readCode('')).toBeNull();
  });

  it('shows a code the way the terminal prints it', () => {
    expect(shownCode('ABCDEFGH')).toBe('ABCD-EFGH');
  });

  it('asks Builtiz about a code, allows it with the choices, and says no, each as a signed-in call', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const body = url.includes('deny') ? { allowed: false } : init.method === 'POST' ? { allowed: true } : { name: 'Command line', address: 'builtiz login, in a terminal', connected: null };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    expect(await describeCode('ABCDEFGH')).toEqual({ kind: 'ok', value: { name: 'Command line', address: 'builtiz login, in a terminal', connected: null } });
    expect(await allowCode('ABCDEFGH', { canPost: false, socialAccountIds: [] }, { read: true, ticked: false }, REVIEW)).toEqual({ kind: 'ok', value: { allowed: true } });
    expect(await denyCode('ABCDEFGH')).toEqual({ kind: 'ok', value: { allowed: false } });
    expect(calls.map((call) => `${call.init.method} ${call.url}`)).toEqual(['GET /api/assistants/code?userCode=ABCDEFGH', 'POST /api/assistants/code/reviewed', 'POST /api/assistants/code/deny']);
    // "Drafts only" leaves the account's email setting as it is.
    expect(JSON.parse(String(calls[1]!.init.body))).toEqual({ ...REVIEW, userCode: 'ABCDEFGH', canPost: false, socialAccountIds: [] });
    vi.unstubAllGlobals();
  });
});

describe('choicesFor', () => {
  it("gives the command line its own words, with no chat, and every other assistant the chat's", () => {
    expect(choicesFor({ address: 'builtiz login, in a terminal' })[0].label).toBe('Schedule when you say so');
    expect(choicesFor({ address: 'claude.ai' })[0].label).toBe('Allow scheduling');
    const drafts = choicesFor({ address: 'builtiz login, in a terminal' })[1];
    expect(drafts.label).toBe(CHOICES[1].label);
    expect(drafts.hint).toContain('see connected accounts, read posts and edit drafts');
  });
});

describe('the command line in Settings', () => {
  const terminal = { name: 'Command line', address: 'builtiz login, in a terminal' };
  it('says to run builtiz login again, never to connect Builtiz again from Command line', () => {
    expect(changeLine({ ...terminal, canPost: false })).toBe("Changes apply on the next command. If you allow scheduling, you may need to run builtiz login again in your terminal.");
    expect(savedLine({ canPost: false }, { ...terminal, canPost: true })).toBe("Saved. If Command line says it can't schedule yet, run builtiz login again in your terminal.");
    expect(disconnectWords(terminal.name, terminal.address)).toMatch(/To use it again, run builtiz login again in your terminal\.$/);
  });
});

