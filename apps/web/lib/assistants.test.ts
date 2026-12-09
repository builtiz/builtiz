import type { Assistant } from '@builtiz/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { scheduledByAlike, scheduledByLine } from './assistants';
import { accountsLine, allowRequest, changeLine, choiceLine, connectedLine, describeRequest, disconnectAssistant, disconnectWords, emailsSavedLine, lastUsedLine, notAnsweredLine, savedLine, saveEmailsBeforePosts, serverAddress, startingChoice, rowLine, waitingHint, waitingUntil } from './assistants';
import { assistantPostEmailsOf, isAccountSettings, isMe } from '@builtiz/contracts';

const ASSISTANT: Assistant = { id: 'a1', name: 'Claude', address: 'claude.ai', canPost: false, socialAccountIds: ['s1', 'gone'], connectedAt: '2026-12-01T00:00:00.000Z', signInFinished: true, lastUsedAt: null, postsToday: 0, disconnectedSocialAccounts: 0 };

afterEach(() => vi.unstubAllGlobals());

function answer(status: number, body?: unknown) {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

describe('the permission screen\'s starting choice', () => {
  it('starts a new assistant on "Schedule after you confirm" with every social account ticked', () => {
    expect(startingChoice(null, ['s1', 's2'])).toEqual({ canPost: true, socialAccountIds: ['s1', 's2'] });
  });

  it('starts a connected one on what it may do today, without accounts that are gone', () => {
    expect(startingChoice(ASSISTANT, ['s1', 's2'])).toEqual({ canPost: false, socialAccountIds: ['s1'] });
  });

  it('keeps a connected one\'s accounts when the list could not be read', () => {
    expect(startingChoice(ASSISTANT, null)).toEqual({ canPost: false, socialAccountIds: ['s1', 'gone'] });
    expect(startingChoice(null, null)).toEqual({ canPost: true, socialAccountIds: [] });
  });

  it('counts the social accounts it may post to, out of all that are connected, instead of naming them', () => {
    expect(accountsLine(8, 8)).toBe('All 8 social accounts');
    expect(accountsLine(2, 2)).toBe('Both social accounts');
    expect(accountsLine(1, 1)).toBe('1 social account');
    expect(accountsLine(3, 8)).toBe('3 of 8 social accounts');
    expect(accountsLine(1, 8)).toBe('1 of 8 social accounts');
    expect(accountsLine(0, 8)).toBe('No social accounts chosen yet');
    // None connected at all: there is nothing to choose yet.
    expect(accountsLine(0, 0)).toBe('No social accounts connected yet');
  });
});

describe('words', () => {
  it('says what an assistant may do in one line', () => {
    expect(choiceLine(true)).toBe('May schedule after you confirm in the chat');
    expect(choiceLine(false)).toBe('Drafts only');
  });

  it('says when it was last used, by the account\'s days', () => {
    const LA = 'America/Los_Angeles';
    // 4 Dec, 3:59 PM in Los Angeles.
    const now = Date.parse('2026-12-04T23:59:00Z');
    expect(lastUsedLine(null, now, LA)).toBe('Not used yet');
    expect(lastUsedLine('2026-12-04T17:00:00Z', now, LA)).toBe('Last used today');
    // 4 Dec, 4:00 AM UTC is still 3 Dec in Los Angeles.
    expect(lastUsedLine('2026-12-04T04:00:00Z', now, LA)).toBe('Last used yesterday');
    expect(lastUsedLine('2026-11-24T20:00:00Z', now, LA)).toBe('Last used 10 days ago');
    // Just after midnight in Los Angeles, a use at 11 PM the evening before is yesterday.
    expect(lastUsedLine('2026-12-05T07:00:00Z', Date.parse('2026-12-05T08:00:01Z'), LA)).toBe('Last used yesterday');
  });

  it('says a row in one line: what it may do, how many social accounts, and when it was last used', () => {
    const now = Date.parse('2026-12-09T19:05:00Z');
    const LA = 'America/Los_Angeles';
    const posting = { name: 'ChatGPT', canPost: true, lastUsedAt: '2026-12-09T18:00:00Z', signInFinished: true };
    expect(rowLine(posting, { chosen: 8, total: 8 }, now, LA)).toBe('May schedule after you confirm in the chat · All 8 social accounts · Last used today');
    expect(rowLine(posting, { chosen: 0, total: 8 }, now, LA)).toBe('May schedule after you confirm in the chat · No social accounts chosen yet · Last used today');
    // The social accounts could not be read: it says so, rather than a wrong count or none.
    expect(rowLine(posting, null, now, LA)).toBe("May schedule after you confirm in the chat · Builtiz couldn't load its social accounts · Last used today");
    expect(rowLine({ ...posting, canPost: false, lastUsedAt: null }, { chosen: 3, total: 8 }, now, LA)).toBe('Drafts only · Not used yet');
  });

  it('says a row waits for its app until the app collects its sign-in, and what to do if the app stopped', () => {
    const now = Date.parse('2026-12-09T19:05:00Z');
    const LA = 'America/Los_Angeles';
    const codex = { name: 'Codex', canPost: true, lastUsedAt: null };
    expect(rowLine({ ...codex, signInFinished: false }, { chosen: 2, total: 2 }, now, LA)).toBe('May schedule after you confirm in the chat · Both social accounts · Waiting for Codex to finish connecting…');
    // An API a few minutes older than the web app sends no such field: connected, as before.
    expect(rowLine(codex, { chosen: 2, total: 2 }, now, LA)).toBe('May schedule after you confirm in the chat · Both social accounts · Not used yet');
    expect(waitingHint('Codex')).toBe('This usually takes a few seconds. If it takes longer than 1 minute, connect Builtiz again from Codex.');
  });

  it('says that a "Drafts only" assistant let to post may need to connect again, and only then', () => {
    expect(changeLine({ name: 'Claude', canPost: true })).toBe('Your changes apply the next time Claude uses Builtiz.');
    expect(changeLine({ name: 'Claude', canPost: false })).toBe("Your changes apply the next time Claude uses Builtiz. If you allow it to schedule and Claude then says it can't schedule, connect Builtiz again from Claude.");
    expect(savedLine({ canPost: false }, { name: 'Claude', canPost: true })).toBe("Saved. If Claude says it can't schedule yet, connect Builtiz again from Claude.");
    expect(savedLine({ canPost: true }, { name: 'Claude', canPost: false })).toBe('Saved. Claude follows this the next time it uses Builtiz.');
    expect(savedLine({ canPost: true }, { name: 'Claude', canPost: true })).toBe('Saved. Claude follows this the next time it uses Builtiz.');
  });

  it('says Disconnect leaves the posts it scheduled, and that pressing again after no answer is safe', () => {
    expect(disconnectWords('Claude')).toContain('The drafts it wrote stay. The posts it scheduled still post at their times. You can unschedule them in Builtiz.');
    expect(notAnsweredLine(true)).toBe('Builtiz did not answer, so this may not have worked. Press Allow again.');
    expect(notAnsweredLine(false)).toBe('Builtiz did not answer. Press Not now again.');
  });

  it('says when it was connected, with the weekday, and the year only when it is not this year', () => {
    const now = Date.parse('2026-12-04T20:00:00Z');
    expect(connectedLine('2026-12-04T18:00:00Z', now, 'America/Los_Angeles')).toBe('Connected Fri, Dec 4');
    expect(connectedLine('2025-12-04T18:00:00Z', now, 'America/Los_Angeles')).toBe('Connected Thu, Dec 4, 2025');
  });

  it('gives the address to paste: the one this copy is given, else its own', () => {
    expect(serverAddress('https://app.builtiz.com', undefined)).toBe('https://app.builtiz.com/mcp');
    expect(serverAddress('https://app.builtiz.com', 'https://mcp.builtiz.com/mcp')).toBe('https://mcp.builtiz.com/mcp');
  });
});

describe('calls', () => {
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
    expect(await allowRequest('a=1', { canPost: true, socialAccountIds: [] }, { read: true, ticked: true })).toEqual({ kind: 'refused', status: 400, message: 'This request to connect has expired, so nothing was changed. Start again from your AI assistant.' });
  });

  it('sends the email box with Allow only when posting is chosen and the person changed it', async () => {
    const fetch = answer(200, { url: 'https://claude.ai/back' });
    await allowRequest('a=1', { canPost: true, socialAccountIds: ['s1'] }, { read: true, ticked: false });
    // "Drafts only" leaves the setting as it is.
    await allowRequest('a=1', { canPost: false, socialAccountIds: [] }, { read: true, ticked: false });
    // A setting the screen couldn't read is never sent, so Allow can't turn emails back on by mistake.
    await allowRequest('a=1', { canPost: true, socialAccountIds: [] }, { read: null, ticked: null });
    // Left as it was read: never sent, so a change made in another tab or in Settings since stands.
    await allowRequest('a=1', { canPost: true, socialAccountIds: [] }, { read: true, ticked: true });
    await allowRequest('a=1', { canPost: true, socialAccountIds: [] }, { read: false, ticked: false });
    const bodies = fetch.mock.calls.map((call) => JSON.parse(String((call[1] as RequestInit).body)));
    expect(bodies[0]).toEqual({ request: 'a=1', canPost: true, socialAccountIds: ['s1'], assistantPostEmails: false });
    expect(bodies[1]).toEqual({ request: 'a=1', canPost: false, socialAccountIds: [] });
    expect(bodies[2]).toEqual({ request: 'a=1', canPost: true, socialAccountIds: [] });
    expect(bodies[3]).toEqual({ request: 'a=1', canPost: true, socialAccountIds: [] });
    expect(bodies[4]).toEqual({ request: 'a=1', canPost: true, socialAccountIds: [] });
  });

  it('saves the switch as the account\'s setting, and reads its answer', async () => {
    const fetch = answer(200, { timeZone: null, assistantPostEmails: false });
    expect(await saveEmailsBeforePosts(false)).toEqual({ kind: 'ok', value: { timeZone: null, assistantPostEmails: false } });
    expect(fetch.mock.calls[0]![0]).toBe('/api/account');
    const init = fetch.mock.calls[0]![1] as RequestInit;
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(String(init.body))).toEqual({ assistantPostEmails: false });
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

describe('until when Settings reads a waiting row again', () => {
  const at = (iso: string) => Date.parse(iso);
  it("is the newest waiting row's Allow plus its 15 minutes and one for the clock, and nothing when none waits", () => {
    expect(waitingUntil(undefined)).toBeNull();
    expect(waitingUntil([])).toBeNull();
    expect(waitingUntil([{ signInFinished: true, connectedAt: '2026-12-09T19:00:00Z' }, { connectedAt: '2026-12-09T19:05:00Z' }])).toBeNull();
    expect(
      waitingUntil([
        { signInFinished: false, connectedAt: '2026-12-09T19:00:00Z' },
        { signInFinished: false, connectedAt: '2026-12-09T19:04:00Z' },
        { signInFinished: true, connectedAt: '2026-12-09T19:09:00Z' },
      ]),
    ).toBe(at('2026-12-09T19:20:00Z'));
    expect(waitingUntil([{ signInFinished: false, connectedAt: 'not a time' }])).toBeNull();
  });
});
