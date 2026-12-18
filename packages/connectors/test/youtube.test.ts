import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ConnectRefused, SignInEnded, type Http } from '../src/contract.js';
import { startYoutubeStandIn } from '../src/testing/youtube-stand-in.js';
import { nextPacificMidnight, youtubeConnector } from '../src/youtube/connector.js';
import { isShort, YOUTUBE_RULES } from '../src/youtube/rules.js';
import { readYoutubeDetails, youtubeDetailsProblem, youtubeDetailsToSend } from '../src/youtube/details.js';
import { imageProblems } from '../src/rules.js';

/** YouTube's rules that need no network: when the day's uploads come back, the details, and the video checks. */

describe("when Builtiz's YouTube uploads come back (midnight Pacific, a minute after)", () => {
  const at = (iso: string) => nextPacificMidnight(new Date(iso)).toISOString();
  it('a minute before midnight in winter: that midnight', () => expect(at('2026-12-15T07:59:00Z')).toBe('2026-12-15T08:01:00.000Z'));
  it('a minute after midnight in winter: the next one', () => expect(at('2026-12-15T08:01:00Z')).toBe('2026-12-16T08:01:00.000Z'));
  it('in summer: midnight is 07:00 UTC', () => expect(at('2027-07-01T12:00:00Z')).toBe('2027-07-02T07:01:00.000Z'));
  it('the night before clocks go forward: midnight still in winter time', () => expect(at('2027-03-14T07:30:00Z')).toBe('2027-03-14T08:01:00.000Z'));
  it('the day clocks go forward: the next midnight is in summer time', () => expect(at('2027-03-14T09:00:00Z')).toBe('2027-03-15T07:01:00.000Z'));
  it('the day clocks go back: the next midnight is in winter time, never an hour early', () => expect(at('2027-11-07T08:30:00Z')).toBe('2027-11-08T08:01:00.000Z'));
});

describe("YouTube's details", () => {
  it('asks for a title, who can watch and made for kids, in that order', () => {
    expect(youtubeDetailsProblem({})).toBe('title_missing');
    expect(youtubeDetailsProblem({ videoTitle: '   ' })).toBe('title_missing');
    expect(youtubeDetailsProblem({ videoTitle: 'x'.repeat(101) })).toBe('title_too_long');
    expect(youtubeDetailsProblem({ videoTitle: 'a <b>' })).toBe('title_characters');
    expect(youtubeDetailsProblem({ videoTitle: 'Week 12' })).toBe('visibility_missing');
    expect(youtubeDetailsProblem({ videoTitle: 'Week 12', visibility: 'public' })).toBe('made_for_kids_missing');
    expect(youtubeDetailsProblem({ videoTitle: 'Week 12', visibility: 'public', madeForKids: false })).toBeNull();
  });
  it('keeps only what it knows, and sends a trimmed title with made with AI off unless chosen', () => {
    expect(readYoutubeDetails({ videoTitle: 'A', visibility: 'everyone', madeForKids: 'no', extra: 1 })).toEqual({ videoTitle: 'A' });
    expect(youtubeDetailsToSend({ videoTitle: ' A ', visibility: 'private', madeForKids: true })).toEqual({ videoTitle: 'A', visibility: 'private', madeForKids: true, madeWithAi: false });
  });
});

describe("YouTube's video rules", () => {
  const video = (durationMs: number) => ({ id: 'v', kind: 'video' as const, contentType: 'video/mp4', width: 1080, height: 1920, durationMs, description: '' });
  it('needs one video', () => {
    expect(imageProblems('youtube', [], 'words')[0]).toEqual({ kind: 'video_needed' });
    expect(imageProblems('youtube', [video(5_000), video(5_000)], 'words')[0]).toEqual({ kind: 'too_many_videos', max: 1 });
    expect(imageProblems('youtube', [video(5_000)], 'words')).toEqual([]);
  });
  it('refuses a video under a second or over 12 hours', () => {
    expect(imageProblems('youtube', [video(500)], 'words')[0]).toEqual({ kind: 'video_too_short', minMs: 1_000 });
    expect(imageProblems('youtube', [video(12 * 3_600_000 + 1)], 'words')[0]).toEqual({ kind: 'video_too_long', maxMs: 12 * 3_600_000 });
  });
  it('calls an upright video of 3 minutes or less a Short', () => {
    expect(isShort({ width: 1080, height: 1920, durationMs: 180_000 })).toBe(true);
    expect(isShort({ width: 1080, height: 1920, durationMs: 180_001 })).toBe(false);
    expect(isShort({ width: 1920, height: 1080, durationMs: 30_000 })).toBe(false);
  });
  it('takes 5,000 characters of description', () => expect(YOUTUBE_RULES.text.max).toBe(5_000));
});

describe('YouTube sign-in and renewal against the stand-in', () => {
  async function signInOrRenew(
    scenario: 'same channel' | 'another channel' | 'multiple channels' | 'another page' | 'quota' | 'lost read',
    phase: 'connect' | 'renewal' = 'renewal',
  ) {
    const stand = await startYoutubeStandIn();
    try {
      const chosen = stand.addChannel('Chosen channel');
      const other = stand.addChannel('Other channel');
      stand.signInAs(chosen.id);
      const connector = youtubeConnector({
        clientId: stand.clientId, clientSecret: stand.clientSecret, authUrl: stand.url, tokenUrl: stand.url, apiUrl: stand.url,
      });
      let renewing = false;
      const http: Http = {
        async request(input) {
          const url = new URL(input.url);
          if (url.origin !== stand.url) throw new Error('request left the stand-in');
          const channelRead = (renewing || phase === 'connect') && url.pathname === '/youtube/v3/channels';
          if (channelRead) {
            expect(url.searchParams.get('mine')).toBe('true');
            if (scenario === 'lost read') throw new Error('no channel response');
          }
          const response = await fetch(url, {
            method: input.method, headers: input.headers, body: input.bytes ? Buffer.from(input.bytes) : undefined,
            redirect: 'error', signal: AbortSignal.timeout(input.timeoutMs),
          });
          const body = Buffer.from(await response.arrayBuffer());
          const headers: Record<string, string> = {};
          response.headers.forEach((value, key) => { headers[key] = value; });
          if (channelRead && (scenario === 'multiple channels' || scenario === 'another page')) {
            const data = JSON.parse(body.toString()) as { items: unknown[]; nextPageToken?: string };
            if (scenario === 'another page') data.nextPageToken = 'more';
            else data.items.push({ id: other.id });
            return { status: response.status, headers, body: Buffer.from(JSON.stringify(data)) };
          }
          return { status: response.status, headers, body };
        },
      };
      const ctx = { http, resolveTxt: async () => [], now: () => new Date('2026-12-18T10:00:00Z') };
      const returnTo = 'https://app.builtiz.test/api/social-accounts/youtube/return';
      const verifier = 'youtube-verifier-0123456789-0123456789-0123456789';
      const address = connector.signInAddress!({ state: 'state', returnTo, codeChallenge: createHash('sha256').update(verifier).digest('base64url') });
      const page = await fetch(address, { redirect: 'manual' });
      const code = new URL(page.headers.get('location')!).searchParams.get('code')!;
      const connection = await connector.finishConnect!({ code, returnTo, codeVerifier: verifier }, ctx);
      expect(connection.account.networkAccountId).toBe(chosen.id);
      if (phase === 'connect') return { result: connection.secrets, oldAccess: connection.secrets.accessToken };
      chosen.title = 'Updated channel';
      if (scenario === 'another channel') stand.nextChannels({ as: other.id });
      if (scenario === 'quota') stand.nextChannels('quota');
      renewing = true;
      return { result: await connector.refresh(connection.account, connection.secrets, ctx), oldAccess: connection.secrets.accessToken };
    } finally {
      await stand.close();
    }
  }

  it.each(['multiple channels', 'another page'] as const)('refuses a new connection when the channel read names %s', async (scenario) => {
    const error = await signInOrRenew(scenario, 'connect').then(() => undefined, (problem: unknown) => problem);
    expect(error).toBeInstanceOf(ConnectRefused);
    expect(error).toMatchObject({ problem: 'several_accounts' });
  });

  it.each(['another channel', 'multiple channels', 'another page'] as const)('requires reconnecting when renewal names %s', async (scenario) => {
    const error = await signInOrRenew(scenario).then(() => undefined, (problem: unknown) => problem);
    expect(error).toBeInstanceOf(SignInEnded);
    expect(error).toMatchObject({ problem: 'needs_reconnecting' });
  });

  it('renews the access and profile when the channel still matches', async () => {
    const { result, oldAccess } = await signInOrRenew('same channel');
    expect(result).toMatchObject({ secrets: { accessToken: expect.any(String) }, profile: { name: 'Updated channel' } });
    expect(result).not.toMatchObject({ secrets: { accessToken: oldAccess } });
  });

  it.each(['quota', 'lost read'] as const)('renews the access without a new profile after %s', async (scenario) => {
    const { result, oldAccess } = await signInOrRenew(scenario);
    expect(result).toMatchObject({ accessToken: expect.any(String) });
    expect(result).not.toMatchObject({ accessToken: oldAccess });
    expect(result).not.toHaveProperty('profile');
  });
});
