import { randomUUID } from 'node:crypto';
import {
  ConnectRefused,
  HttpFailure,
  SignInEnded,
  type Connection,
  type Connector,
  type HttpAnswer,
  type Outcome,
} from '../contract.js';
import { findMarks } from '../bluesky/text.js';
import { buildLinkPreview } from '../link-preview.js';
import { overLimit, RULES } from '../rules.js';
import { toLittleText } from './text.js';

/**
 * LinkedIn, posting to a person's own profile through LinkedIn's self-serve
 * products "Share on LinkedIn" and "Sign In with LinkedIn using OpenID
 * Connect". Read 23 Nov 2026 from learn.microsoft.com/linkedin (authorization
 * code flow, Posts API, Images API, versioning, rate limits, error handling).
 *
 * What a self-serve app cannot do shapes this connector: it gets no way to
 * renew a sign-in (it lasts 60 days, then the person signs in again), and it
 * cannot read a person's posts, so a lost reply cannot be checked.
 */
export interface LinkedInConfig {
  clientId: string;
  clientSecret: string;
  /** Where LinkedIn's sign-in page and token exchange live. */
  authUrl: string;
  /** Where LinkedIn's API lives. */
  apiUrl: string;
  /** The `LinkedIn-Version` sent with every call: a month, `YYYYMM`. Each is served for at least a year. */
  version: string;
}

export const LINKEDIN_DEFAULTS: Omit<LinkedInConfig, 'clientId' | 'clientSecret'> = {
  authUrl: 'https://www.linkedin.com',
  apiUrl: 'https://api.linkedin.com',
  // Live from Nov 2026 until at least Nov 2027 (LinkedIn's versioning page, read 23 Nov 2026).
  version: '202611',
};

/**
 * Always the same set: LinkedIn ends every earlier sign-in of a person when an app asks for a different set.
 * `openid` and `profile` read the person's id, name and picture; `w_member_social` posts as them.
 */
export const LINKEDIN_SCOPES = ['openid', 'profile', 'w_member_social'] as const;

const CREATE_TIMEOUT_MS = 20_000;
const CALL_TIMEOUT_MS = 10_000;
/** A link preview's picture. LinkedIn documents no byte limit for an image; this keeps one upload quick. */
const PREVIEW_IMAGE_BYTES = 5_000_000;
/** What LinkedIn says a sign-in lasts when its answer does not say: 60 days. */
const SIGN_IN_SECONDS = 60 * 86_400;

function body(answer: HttpAnswer): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(answer.body.toString('utf8'));
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** LinkedIn's own words for an answer, for the log and support only: never shown to a person. */
function detail(answer: HttpAnswer): string {
  const json = body(answer);
  const parts = [answer.status, json.serviceErrorCode, json.code, json.message ?? json.error_description ?? json.error].filter((part) => part !== undefined && part !== '');
  return `answered ${parts.join(' ')}`.slice(0, 500);
}

/** LinkedIn's limits reset at 00:00 UTC and it names no time to come back, so Builtiz waits until 00:01 UTC. */
function nextUtcMidnight(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 1));
}

/** The address of a post on LinkedIn, from the id LinkedIn answered (`urn:li:share:…` or `urn:li:ugcPost:…`). */
export function postAddress(urn: string): string {
  return `https://www.linkedin.com/feed/update/${encodeURIComponent(urn).replace(/%3A/g, ':')}/`;
}

export function linkedinConnector(config: LinkedInConfig): Connector {
  const api = (path: string) => `${config.apiUrl}${path}`;
  const headers = (accessToken: string | undefined) => ({
    authorization: `Bearer ${accessToken ?? ''}`,
    'linkedin-version': config.version,
    'x-restli-protocol-version': '2.0.0',
  });

  return {
    network: 'linkedin',
    rules: RULES.linkedin,
    // LinkedIn takes no key of ours: this one only ties a post's tries together on our side.
    newPostKey: () => randomUUID(),

    signInAddress({ state, returnTo }) {
      const url = new URL('/oauth/v2/authorization', config.authUrl);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('client_id', config.clientId);
      url.searchParams.set('redirect_uri', returnTo);
      url.searchParams.set('state', state);
      url.searchParams.set('scope', LINKEDIN_SCOPES.join(' '));
      return url.toString();
    },

    async finishConnect({ code, returnTo }, ctx): Promise<Connection> {
      const form = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: returnTo, client_id: config.clientId, client_secret: config.clientSecret });
      let token: HttpAnswer;
      try {
        token = await ctx.http.request({
          method: 'POST',
          url: `${config.authUrl}/oauth/v2/accessToken`,
          headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
          bytes: Buffer.from(form.toString()),
          timeoutMs: CALL_TIMEOUT_MS,
          maxBytes: 100_000,
        });
      } catch (error) {
        throw new ConnectRefused('network_unreachable', error instanceof Error ? error.message : String(error));
      }
      // A code is good for a few minutes and once: a refusal means the person must start again.
      if (token.status >= 400 && token.status < 500) throw new ConnectRefused('took_too_long', `token ${detail(token)}`);
      if (token.status !== 200) throw new ConnectRefused('network_unreachable', `token ${detail(token)}`);
      const granted = body(token);
      const accessToken = granted.access_token;
      if (typeof accessToken !== 'string' || accessToken === '') throw new ConnectRefused('network_unreachable', 'the token answer held no sign-in');
      const scopes = typeof granted.scope === 'string' ? granted.scope.split(/[\s,]+/) : [];
      // The person can untick posting on LinkedIn's page. Without it Builtiz could only read their name.
      if (typeof granted.scope === 'string' && !scopes.includes('w_member_social')) throw new ConnectRefused('posting_not_allowed', `granted ${granted.scope}`);
      const seconds = typeof granted.expires_in === 'number' && granted.expires_in > 0 ? granted.expires_in : SIGN_IN_SECONDS;

      let who: HttpAnswer;
      try {
        who = await ctx.http.request({ method: 'GET', url: api('/v2/userinfo'), headers: { authorization: `Bearer ${accessToken}` }, timeoutMs: CALL_TIMEOUT_MS, maxBytes: 100_000 });
      } catch (error) {
        throw new ConnectRefused('network_unreachable', error instanceof Error ? error.message : String(error));
      }
      if (who.status === 401 || who.status === 403) throw new ConnectRefused('posting_not_allowed', `userinfo ${detail(who)}`);
      if (who.status !== 200) throw new ConnectRefused('network_unreachable', `userinfo ${detail(who)}`);
      const person = body(who);
      // `sub` is the person's id; their posts are written as `urn:li:person:{sub}`.
      const id = person.sub;
      if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(id)) throw new ConnectRefused('network_unreachable', 'userinfo named no person');
      const name = typeof person.name === 'string' ? Array.from(person.name.trim()).slice(0, 100).join('') : '';
      const picture = typeof person.picture === 'string' && person.picture.startsWith('https://') && person.picture.length <= 2_000 ? person.picture : null;
      return {
        // LinkedIn gives a self-serve app no @name for a person: their name stands for them.
        account: { networkAccountId: id, handle: '', name, serverUrl: '', avatarUrl: picture },
        secrets: { accessToken, author: `urn:li:person:${id}` },
        signInEndsAt: new Date(ctx.now().getTime() + seconds * 1000),
      };
    },

    // Nothing to renew: a self-serve app gets no renewing sign-in.
    needsRefresh: () => false,

    async refresh() {
      throw new SignInEnded('needs_reconnecting', 'LinkedIn gives no way to renew a sign-in: the person signs in again');
    },

    // LinkedIn offers a self-serve app no call to end a person's sign-in. Disconnect deletes Builtiz's copy;
    // the person can remove Builtiz on LinkedIn too, under Settings, Data privacy, Permitted services.
    async signOut() {},

    async prepare(ctx, content, signal) {
      if (overLimit('linkedin', content.text) > 0) return { kind: 'rejected', problem: 'too_long', detail: 'over the length LinkedIn takes' };
      const post: Record<string, unknown> = {
        author: ctx.secrets.author,
        commentary: toLittleText(content.text),
        visibility: 'PUBLIC',
        distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
        lifecycleState: 'PUBLISHED',
        isReshareDisabledByAuthor: false,
      };
      // LinkedIn reads no link sent through its API, so the first link gets a card Builtiz builds. A page that
      // gives nothing means no card: the link stays in the text.
      const first = findMarks(content.text).find((mark) => mark.kind === 'link');
      if (first?.kind === 'link') {
        const preview = await buildLinkPreview(ctx.http, first.uri, PREVIEW_IMAGE_BYTES, signal);
        if (preview && preview.title) {
          const article: Record<string, unknown> = { source: preview.uri, title: preview.title.slice(0, 400) };
          if (preview.description) article.description = preview.description.slice(0, 4_000);
          if (preview.image) {
            try {
              article.thumbnail = await uploadImage(preview.image, signal);
            } catch {
              // No picture: the card still has its words.
            }
          }
          post.content = { article };
        }
      }
      return { prepared: { post } };

      async function uploadImage(image: { bytes: Buffer; mimeType: string }, abort?: AbortSignal): Promise<string> {
        const start = await ctx.http.request({
          method: 'POST',
          url: api('/rest/images?action=initializeUpload'),
          headers: headers(ctx.secrets.accessToken),
          json: { initializeUploadRequest: { owner: ctx.secrets.author } },
          timeoutMs: CALL_TIMEOUT_MS,
          maxBytes: 100_000,
          ...(abort ? { signal: abort } : {}),
        });
        const value = body(start).value as Record<string, unknown> | undefined;
        const uploadUrl = value?.uploadUrl;
        const urn = value?.image;
        if (start.status !== 200 || typeof uploadUrl !== 'string' || typeof urn !== 'string') throw new Error(`image ${detail(start)}`);
        const put = await ctx.http.request({
          method: 'PUT',
          url: uploadUrl,
          headers: { authorization: `Bearer ${ctx.secrets.accessToken ?? ''}`, 'content-type': image.mimeType },
          bytes: image.bytes,
          timeoutMs: CALL_TIMEOUT_MS,
          maxBytes: 100_000,
          ...(abort ? { signal: abort } : {}),
        });
        if (put.status < 200 || put.status >= 300) throw new Error(`upload ${detail(put)}`);
        return urn;
      }
    },

    async publish(ctx, prepared): Promise<Outcome> {
      let answer: HttpAnswer;
      try {
        answer = await ctx.http.request({
          method: 'POST',
          url: api('/rest/posts'),
          headers: headers(ctx.secrets.accessToken),
          json: prepared.post,
          timeoutMs: CREATE_TIMEOUT_MS,
          maxBytes: 100_000,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return error instanceof HttpFailure && !error.sent ? { kind: 'not_sent', detail: message } : { kind: 'unknown', detail: message };
      }
      return classifyLinkedInCreate(answer, ctx.now());
    },

    async deletePost(ctx, externalId) {
      const answer = await ctx.http.request({
        method: 'DELETE',
        url: api(`/rest/posts/${encodeURIComponent(externalId)}`),
        headers: headers(ctx.secrets.accessToken),
        timeoutMs: CALL_TIMEOUT_MS,
        maxBytes: 100_000,
      });
      if (answer.status !== 204 && answer.status !== 200 && answer.status !== 404) throw new Error(`delete ${detail(answer)}`);
    },

    // A self-serve app cannot read a person's posts (`r_member_social` is closed to it).
    async findPost() {
      return 'cannot_check';
    },
  };
}

/**
 * What each answer to a create means for the post (LinkedIn's Posts API and
 * error handling pages, read 23 Nov 2026). LinkedIn answers a refused sign-in,
 * a refused post and a limit before it writes anything. Anything that may come
 * after the write (a conflict, a timeout, a server error) is unclear, and a post
 * LinkedIn cannot be asked about is never sent again on its own.
 */
export function classifyLinkedInCreate(answer: HttpAnswer, now: Date): Outcome {
  const text = detail(answer);
  if (answer.status >= 200 && answer.status < 300) {
    const urn = answer.headers['x-restli-id'] ?? answer.headers['x-linkedin-id'];
    // Posted, but without its id we cannot name it: the person is asked, as for any lost reply.
    if (!urn || !/^urn:li:(share|ugcPost):[0-9]+$/.test(urn)) return { kind: 'unknown', detail: `posted without an id (${text})` };
    return { kind: 'posted', externalId: urn, url: postAddress(urn) };
  }
  if (answer.status === 429) return { kind: 'limited', retryAt: nextUtcMidnight(now), detail: text };
  if (answer.status === 401) return { kind: 'auth', expired: false, problem: 'needs_reconnecting', detail: text };
  // Posting is no longer allowed for this sign-in (the person removed it, or LinkedIn restricted it): sign in again.
  if (answer.status === 403) return { kind: 'auth', expired: false, problem: 'needs_reconnecting', detail: text };
  // 408 and 409 can come after LinkedIn took the post (LinkedIn itself says to try a 409 again): never unchecked.
  if (answer.status >= 500 || answer.status === 408 || answer.status === 409) return { kind: 'unknown', detail: text };
  // 400, 413, 422, and 426 (the version Builtiz sends has ended): refused, nothing written. Support reads `detail`.
  return { kind: 'rejected', problem: 'refused', detail: text };
}
