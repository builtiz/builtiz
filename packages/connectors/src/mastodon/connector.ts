import { randomUUID } from 'node:crypto';
import {
  capabilitiesFromScopes,
  ConnectRefused,
  HttpFailure,
  PassExpired,
  SignInEnded,
  type BaseContext,
  type CallContext,
  type Connection,
  type ContentMedia,
  type Connector,
  type HttpAnswer,
  type Outcome,
  type SavedUpload,
  type Secrets,
} from '../contract.js';
import { refreshedPicture } from '../picture.js';
import { MASTODON_RULES } from './rules.js';

/**
 * Mastodon, on any server. Read 25 and 27 Nov 2026 from docs.joinmastodon.org (apps, OAuth, statuses, accounts,
 * instance, rate limits, WebFinger) and Mastodon's source code.
 *
 * There is no central Mastodon: each server is its own sign-in. A person types their address (`@name@server`);
 * WebFinger names the server that holds the account; Builtiz registers itself there once (the engine keeps the app
 * in `server_apps`); the server's own page signs the person in (PKCE from 4.3; an older server ignores it). A
 * sign-in never ends with time and has no renewal: "renewing" checks it with `verify_credentials`.
 *
 * Exactly once: every create carries the post's key as `Idempotency-Key`, which the server keeps for an hour per
 * account, so a send repeated inside the hour returns the first post. Mastodon gives no way to look a post up by
 * that key, so a lost reply is settled by reading the account's newest posts and matching the words, from the
 * post's time on (`check: 'words'`). Builtiz never uses Mastodon's own `scheduled_at`.
 */
export interface MastodonConfig {
  /** Tests and local demos: every server's address is replaced by a stand-in on this machine (`/s/<host>`). */
  standInUrl?: string | undefined;
}

export const MASTODON_DEFAULTS: MastodonConfig = {};

/**
 * One set for every server, since the app is registered with the scopes it may ask for. `read:accounts`: the
 * person's name and picture (`verify_credentials`; `profile` would do on 4.3 and later, but an older server refuses
 * it). `write:statuses`: post. `read:statuses`: read the person's own posts back, followers-only ones included, so a
 * lost reply is found whatever the post's visibility. `write:media`: upload the images of a post (13 Dec 2026). A
 * server registered with other scopes is registered again (`appScopes`, `server_apps.scopes`); a sign-in from before
 * `write:media` still posts words, and its first post with images asks the person to connect again.
 */
export const MASTODON_SCOPES = 'read:accounts read:statuses write:statuses write:media';

const CALL_MS = 10_000;
const CREATE_MS = 20_000;
const MAX_BYTES = 1_000_000;
/** How far before a post's time a server's clock may run behind ours: the contract's most, a minute. */
const CLOCK_SLACK_MS = 60_000;
/** The most Builtiz keeps as a server's limit (`social_accounts.text_max`). */
const MOST_TEXT_MAX = 100_000;
/** Pages of 40 of the account's newest posts read back before giving up: never "absent" without having looked. */
const CHECK_PAGES = 5;
/** Posts whose source is read in one check. */
const CHECK_SOURCES = 10;
/** Mastodon names no wait after some refusals; this is the wait then. */
const DEFAULT_WAIT_MS = 5 * 60_000;

/** `@name@server`, `name@server`, or a profile address `https://server/@name`. */
const ADDRESS = /^@?([A-Za-z0-9_]+(?:[.-]+[A-Za-z0-9_]+)*)@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)$/;
const PROFILE = /^https:\/\/([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)\/@([A-Za-z0-9_]+(?:[.-]+[A-Za-z0-9_]+)*)\/?$/;
/** A host name, never an address in numbers: its last part starts with a letter. */
const HOST = /^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/;
/**
 * A username as Mastodon allows it (`Account::USERNAME_RE`), written so a long one is read in one pass: a run of
 * letters, digits and `_`, joined by dots or dashes. Mastodon's own limit is 30; anything past 64 is refused unread.
 */
const USERNAME = /^[a-z0-9_]+(?:[.-]+[a-z0-9_]+)*$/i;
const usableUsername = (value: unknown): value is string => typeof value === 'string' && value.length <= 64 && USERNAME.test(value);
/** An id a server gives for an account or a post: Mastodon's are numbers; never an `@`, a `/` or a long text. */
const ID = /^[A-Za-z0-9_-]{1,64}$/;
/** Characters that change how text around them is shown: controls and the marks that turn writing direction. */
const HIDDEN = /[\p{Cc}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;
/** A person's picture: https, no name or password in it, at most 2048 characters, as the web app shows it. */
function usableAvatar(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048 || value.endsWith('/missing.png')) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function body(answer: HttpAnswer): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(answer.body.toString('utf8'));
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** A list of posts, or a throw: an answer that is no list (a maintenance page, another kind of server) says nothing. */
function list(answer: HttpAnswer): Array<Record<string, unknown>> {
  let value: unknown;
  try {
    value = JSON.parse(answer.body.toString('utf8'));
  } catch {
    value = null;
  }
  if (!Array.isArray(value)) throw new Error(`statuses answered ${answer.status} with something that is not a list`);
  return value.filter((item) => typeof item === 'object' && item !== null) as Array<Record<string, unknown>>;
}

/** A server's words for the log: one line, at most 200 characters, so it never writes lines of its own. */
const oneLine = (text: string) => text.replace(/[\r\n]+/g, ' ').slice(0, 200);

/** The server's own words, short, for the log and support. Never shown to a person. */
const said = (answer: HttpAnswer) => {
  const error = body(answer).error;
  return `answered ${answer.status}${typeof error === 'string' ? `: ${oneLine(error)}` : ''}`;
};

const failure = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Words compared as a person wrote them: Windows line ends and space at either end do not count, nor a mention's
 * server or its case (two mentions alike but for their servers read as one: accepted). Mastodon keeps a mention of someone on its own server as `@name`, as the account spells it.
 */
const same = (a: string, b: string) => {
  const kept = (text: string) => mentionsAlike(text.replace(/\r\n?/g, '\n').trim());
  return kept(a) === kept(b);
};

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/**
 * A post's HTML as plain words, for a server too old to give a post's source: paragraphs and line breaks as line
 * ends, tags dropped (a link's hidden parts are kept), entities read, and a mention by its `@name` only.
 */
export function plainWords(content: string): string {
  return content
    .replace(/<\/p>\s*<p[^>]*>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    // A tag never holds a `<`: read in one pass, however much a server sends.
    .replace(/<[^<>]+>/g, '')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, name: string) => {
      if (name[0] === '#') {
        const point = name[1]?.toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
        // A number that is no character (too big, a lone surrogate) stays as written: a server's HTML never stops a check.
        return Number.isInteger(point) && point <= 0x10ffff && (point < 0xd800 || point > 0xdfff) ? String.fromCodePoint(point) : whole;
      }
      return ENTITIES[name.toLowerCase()] ?? whole;
    });
}
/** Where an account's post links may point: its server's host, and the domain of its address, checked at connect. */
export interface OwnHosts {
  server: string;
  domain?: string;
}
/** The hosts of an account: its server, and the domain after the `@` of its address (`maya@alias.example`). */
function ownHosts(server: string, handle: string | null | undefined): OwnHosts {
  // The last `@`, and only a host name: a username never holds one, and an odd handle names no domain at all.
  const domain = handle ? handle.slice(handle.lastIndexOf('@') + 1).toLowerCase() : '';
  return { server: server.toLowerCase(), ...(handle?.includes('@') && HOST.test(domain) ? { domain } : {}) };
}

/**
 * A link a server named, shown to the person as "View on Mastodon": https only, on the account's own server (that host
 * or a host under it) or exactly the domain of its address, which the server proved at connect, and of a sane length.
 * Anything else is kept as nothing, so a server's answer never sends the person to another site.
 */
function safeLink(value: unknown, own: OwnHosts): string {
  if (typeof value !== 'string' || value.length > 2000) return '';
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const ours = host === own.server || host.endsWith(`.${own.server}`) || (own.domain !== undefined && host === own.domain);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && ours ? url.toString() : '';
  } catch {
    return '';
  }
}
/** Words with every run of space as one. */
const spaced = (text: string) => text.normalize('NFC').replace(/\s+/gu, ' ').trim();
/** Only the letters and digits, in order. */
const letters = (text: string) => text.normalize('NFC').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
const withoutServers = (text: string) => text.replace(/(^|[^\p{L}\p{N}_/])@([a-z0-9_.-]*[a-z0-9_])@[\p{L}\p{N}_.-]+[\p{L}\p{N}_]/giu, '$1@$2');
/** Every mention as `@name` in small letters. */
const mentionsAlike = (text: string) => withoutServers(text).replace(/(^|[^\p{L}\p{N}_/])@([a-z0-9_.-]*[a-z0-9_])/giu, (_whole, before: string, name: string) => `${before}@${name.toLowerCase()}`);

/** The account's id on its server, from Builtiz's id for it (`<id>@<host>`: ids are per server). */
const localId = (networkAccountId: string) => networkAccountId.slice(0, networkAccountId.indexOf('@'));

export function mastodonConnector(config: MastodonConfig): Connector {
  const standIn = config.standInUrl?.replace(/\/+$/, '');
  /** The address Builtiz calls for a server. */
  const serverOf = (host: string) => (standIn ? `${standIn}/s/${host}` : `https://${host}`);
  /** The server's host, from the address Builtiz calls. */
  const hostOf = (serverUrl: string) => (standIn && serverUrl.startsWith(`${standIn}/s/`) ? serverUrl.slice(standIn.length + 3) : new URL(serverUrl).hostname);

  const call = (ctx: BaseContext, method: 'GET' | 'POST' | 'DELETE', url: string, options: { json?: unknown; token?: string; key?: string; timeoutMs?: number } = {}) =>
    ctx.http.request({
      method,
      url,
      timeoutMs: options.timeoutMs ?? CALL_MS,
      maxBytes: MAX_BYTES,
      headers: {
        accept: 'application/json',
        ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
        ...(options.key ? { 'idempotency-key': options.key } : {}),
      },
      ...(options.json === undefined ? {} : { json: options.json }),
    });

  /** The person as their server knows them. Throws `ConnectRefused` for a connect, or answers the refusal. */
  const whoAmI = async (ctx: BaseContext, serverUrl: string, token: string) => call(ctx, 'GET', `${serverUrl}/api/v1/accounts/verify_credentials`, { token });

  /**
   * The host of the server where `name@domain` lives, from the domain's WebFinger: the host of its ActivityPub actor,
   * which may differ from the address's (an address at example.com whose server is social.example.com).
   */
  const actorHost = async (ctx: BaseContext, name: string, domain: string): Promise<string> => {
    let answer: HttpAnswer;
    let url = `${serverOf(domain)}/.well-known/webfinger?resource=${encodeURIComponent(`acct:${name}@${domain}`)}`;
    try {
      answer = await call(ctx, 'GET', url);
      // A server may send WebFinger elsewhere (its own host); follow it, a few times at most, only over https.
      for (let hops = 0; [301, 302, 303, 307, 308].includes(answer.status) && hops < 3; hops += 1) {
        const next = new URL(answer.headers.location ?? '', url);
        if (!standIn && next.protocol !== 'https:') break;
        url = next.toString();
        answer = await call(ctx, 'GET', url);
      }
    } catch (error) {
      throw new ConnectRefused('network_unreachable', `webfinger: ${failure(error)}`);
    }
    if (answer.status === 404 || answer.status === 410) throw new ConnectRefused('address_not_found', `webfinger ${answer.status}`);
    if (answer.status !== 200) throw new ConnectRefused('network_unreachable', `webfinger ${said(answer)}`);
    const links = Array.isArray(body(answer).links) ? (body(answer).links as Array<Record<string, unknown>>) : [];
    const actor = links.find((link) => link.rel === 'self' && typeof link.href === 'string' && String(link.type ?? '').includes('activity+json'));
    let host = domain;
    if (actor) {
      try {
        const href = new URL(String(actor.href));
        if (href.protocol !== 'https:' || href.port) throw new Error('not https');
        host = href.hostname.toLowerCase();
      } catch {
        throw new ConnectRefused('address_not_found', 'webfinger named an actor that is not a plain https address');
      }
    }
    if (!HOST.test(host)) throw new ConnectRefused('address_not_found', 'not a host name');
    return host;
  };

  async function readConnectedProfile(ctx: CallContext) {
    const { networkAccountId, serverUrl, handle } = ctx.account;
    const id = localId(networkAccountId);
    const host = hostOf(serverUrl);
    const username = ADDRESS.exec(handle)?.[1];
    const token = ctx.secrets.token;
    if (!token?.trim() || !HOST.test(host) || serverOf(host) !== serverUrl ||
      !ID.test(id) || networkAccountId !== `${id}@${host}` || !usableUsername(username)) {
      throw new Error('the sign-in did not confirm the connected Mastodon account');
    }
    const me = await whoAmI(ctx, serverUrl, token);
    if (me.status !== 200) throw new Error(`verify_credentials ${said(me)}`);
    const person = body(me);
    if (Object.hasOwn(person, 'error') || person.id !== id || !usableUsername(person.username)) {
      throw new Error('verify_credentials did not confirm the connected Mastodon account');
    }
    // The server and local ID confirm the photo. A profile link also needs the same local username.
    return { person, usernameMatches: person.username.toLowerCase() === username.toLowerCase() };
  }

  const connector: Connector = {
    network: 'mastodon',
    rules: MASTODON_RULES,
    appScopes: MASTODON_SCOPES,
    newPostKey: () => randomUUID(),

    async findServer(address, ctx) {
      const typed = address.trim();
      const typedAddress = ADDRESS.exec(typed);
      const profile = typedAddress ? null : PROFILE.exec(typed);
      const name = typedAddress?.[1] ?? profile?.[2];
      const domain = (typedAddress?.[2] ?? profile?.[1])?.toLowerCase();
      if (!name || !domain) throw new ConnectRefused('address_shape', 'not an address');
      // A host name only, before anything is asked: never an address in numbers.
      if (!HOST.test(domain)) throw new ConnectRefused('address_not_found', 'not a host name');
      return serverOf(await actorHost(ctx, name, domain));
    },

    async registerApp(serverUrl, returnTo, ctx) {
      let answer: HttpAnswer;
      try {
        answer = await call(ctx, 'POST', `${serverUrl}/api/v1/apps`, { json: { client_name: 'Builtiz', redirect_uris: returnTo, scopes: MASTODON_SCOPES, website: 'https://builtiz.com' } });
      } catch (error) {
        throw new ConnectRefused('network_unreachable', `apps: ${failure(error)}`);
      }
      if (answer.status === 429) throw new ConnectRefused('limited', `apps ${said(answer)}`);
      const values = body(answer);
      const { client_id: clientId, client_secret: clientSecret } = values;
      // Keys of a sane length: a server never stores a megabyte in Builtiz's table, or in the sign-in page's address.
      const usable = typeof clientId === 'string' && typeof clientSecret === 'string' && clientId.length > 0 && clientId.length <= 200 && clientSecret.length > 0 && clientSecret.length <= 500;
      if (answer.status !== 200 || !usable) throw new ConnectRefused('network_unreachable', `apps ${said(answer)}`);
      return { clientId, clientSecret };
    },

    signInAddress({ state, returnTo, codeChallenge, app }) {
      if (!app) throw new Error('Mastodon signs in on the person\'s server: the engine hands its app');
      const url = new URL(`${app.serverUrl}/oauth/authorize`);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('client_id', app.clientId);
      url.searchParams.set('redirect_uri', returnTo);
      url.searchParams.set('scope', MASTODON_SCOPES);
      url.searchParams.set('state', state);
      url.searchParams.set('code_challenge', codeChallenge);
      url.searchParams.set('code_challenge_method', 'S256');
      return url.toString();
    },

    async finishConnect({ code, returnTo, codeVerifier, app }, ctx): Promise<Connection> {
      if (!app) throw new ConnectRefused('network_unreachable', 'no app for this server');
      const reach = async (step: string, run: () => Promise<HttpAnswer>) => {
        try {
          return await run();
        } catch (error) {
          throw new ConnectRefused('network_unreachable', `${step}: ${failure(error)}`);
        }
      };
      const exchange = await reach('token', () =>
        call(ctx, 'POST', `${app.serverUrl}/oauth/token`, {
          json: { grant_type: 'authorization_code', code, client_id: app.clientId, client_secret: app.clientSecret, redirect_uri: returnTo, code_verifier: codeVerifier, scope: MASTODON_SCOPES },
        }),
      );
      // A code that was used, ran out or belongs to another start: the person starts again.
      if (exchange.status === 400 || exchange.status === 401) throw new ConnectRefused('took_too_long', `token ${said(exchange)}`);
      if (exchange.status === 429) throw new ConnectRefused('limited', `token ${said(exchange)}`);
      const token = body(exchange).access_token;
      if (exchange.status !== 200 || typeof token !== 'string' || token.length === 0 || token.length > 2000) throw new ConnectRefused('network_unreachable', `token ${said(exchange)}`);
      const scope = body(exchange).scope;
      const explicitScopes = typeof scope === 'string' ? scope.split(/\s+/) : undefined;
      const granted = String(scope ?? MASTODON_SCOPES).split(/\s+/);
      if (!granted.includes('write:statuses') && !granted.includes('write')) throw new ConnectRefused('posting_not_allowed', `granted ${oneLine(granted.join(' '))}`);

      const me = await reach('verify_credentials', () => whoAmI(ctx, app.serverUrl, token));
      if (me.status === 403) throw new ConnectRefused('account_cannot_post', `verify_credentials ${said(me)}`);
      if (me.status === 429) throw new ConnectRefused('limited', `verify_credentials ${said(me)}`);
      const person = body(me);
      if (me.status !== 200 || typeof person.id !== 'string' || typeof person.username !== 'string') throw new ConnectRefused('network_unreachable', `verify_credentials ${said(me)}`);
      // An id and a username as Mastodon makes them: never an `@` or a `/` that would change the address.
      if (!ID.test(person.id) || !usableUsername(person.username)) throw new ConnectRefused('network_unreachable', 'verify_credentials named an id or a username Mastodon does not make');
      const username = person.username;

      // The server's limit and the domain of its addresses (it may differ from its host). A server too old to say
      // (before 4.0) takes Mastodon's default.
      const host = hostOf(app.serverUrl);
      let domain = host;
      let textMax: number | null = null;
      try {
        const instance = await call(ctx, 'GET', `${app.serverUrl}/api/v2/instance`);
        if (instance.status === 200) {
          const values = body(instance);
          // Only the host itself or a domain it belongs to (accounts @name@example.com on social.example.com), and a
          // domain other than the host only when that domain's own WebFinger sends this person to this server: a
          // server never names its people on someone else's domain, however the names end.
          const named = typeof values.domain === 'string' && values.domain.length <= 253 ? values.domain.toLowerCase() : '';
          if (named === host) domain = named;
          else if (HOST.test(named) && host.endsWith(`.${named}`)) {
            const proved = await actorHost(ctx, username, named).then((at) => at === host, () => false);
            if (proved) domain = named;
          }
          const statuses = (values.configuration as { statuses?: { max_characters?: unknown } } | undefined)?.statuses;
          const max = statuses?.max_characters;
          if (typeof max === 'number' && Number.isInteger(max) && max > 0 && max !== MASTODON_RULES.text.max) textMax = Math.min(max, MOST_TEXT_MAX);
        }
      } catch {
        // The limit is read again at the next connect; until then the network's default counts.
      }
      const avatar = usableAvatar(person.avatar);
      return {
        account: {
          networkAccountId: `${person.id}@${host}`,
          handle: `${username}@${domain}`,
          name: typeof person.display_name === 'string' ? person.display_name.replace(HIDDEN, '').slice(0, 200) : '',
          serverUrl: app.serverUrl,
          avatarUrl: avatar,
        },
        secrets: { token },
        signInEndsAt: null,
        verifiedCapabilities: capabilitiesFromScopes(explicitScopes, { publish: ['write:statuses', 'write'], read_profile: ['read:accounts', 'read'], read_posts: ['read:statuses', 'read'], upload_media: ['write:media', 'write'] }),
        textMax,
      };
    },

    // A Mastodon sign-in never ends with time.
    needsRefresh: () => false,

    /**
     * Checks that the sign-in still works: there is nothing to renew. Asked after a refusal (401) before the
     * account is marked, and by the worker now and then, so a sign-in the person removed is found before a post
     * comes due. A new `checkedAt` tells the engine the sign-in was looked at.
     */
    async refresh(account, secrets, ctx): Promise<Secrets> {
      if (!secrets.token) throw new SignInEnded('needs_reconnecting', 'no token stored');
      const answer = await whoAmI(ctx, account.serverUrl, secrets.token);
      if (answer.status === 401) throw new SignInEnded('needs_reconnecting', `verify_credentials ${said(answer)}`);
      if (answer.status === 403) throw new SignInEnded(/outside the authorized scopes/i.test(said(answer)) ? 'needs_reconnecting' : 'account_cannot_post', `verify_credentials ${said(answer)}`);
      if (answer.status !== 200) throw new Error(`verify_credentials ${said(answer)}`);
      return { ...secrets, checkedAt: ctx.now().toISOString() };
    },

    async readPicture(ctx) {
      const { person } = await readConnectedProfile(ctx);
      if (!Object.hasOwn(person, 'avatar')) return null;
      const picture = refreshedPicture(person.avatar, 2048);
      return picture === null || picture.endsWith('/missing.png') ? null : new URL(picture).href;
    },

    async confirmProfile(ctx) {
      if (!ctx.account.handle) return false;
      return (await readConnectedProfile(ctx)).usernameMatches;
    },

    async signOut(account, secrets, ctx) {
      if (!secrets.token || !ctx.app) return;
      try {
        await call(ctx, 'POST', `${account.serverUrl}/oauth/revoke`, { json: { client_id: ctx.app.clientId, client_secret: ctx.app.clientSecret, token: secrets.token } });
      } catch {
        // The person can remove Builtiz in their server's settings; the sign-in is deleted here either way.
      }
    },

    async prepare(ctx, content, _signal, _postKey, uploadSignal) {
      // The server makes the link card itself, after the post: nothing to build. Each image is uploaded here, before
      // the create (`POST /api/v2/media`, with its description); one that does not go up stops the post, which is
      // never sent without an image the person approved. An upload saved by an earlier try is used again while the
      // server still keeps it (`networkMediaId`).
      const mediaIds: string[] = [];
      const uploads: SavedUpload[] = [];
      for (const [at, image] of (content.media ?? []).entries()) {
        if (image.networkMediaId) {
          mediaIds.push(image.networkMediaId);
          continue;
        }
        if (!image.bytes) return { kind: 'not_sent', detail: `image ${at + 1} came without its bytes` };
        const uploaded = await uploadImage(ctx, image, at + 1, uploadSignal);
        if (typeof uploaded !== 'string') return uploaded;
        mediaIds.push(uploaded);
        uploads.push({ id: image.id, networkMediaId: uploaded });
      }
      const reused = mediaIds.length > uploads.length;
      return { prepared: { text: content.text, ...(mediaIds.length > 0 ? { mediaIds } : {}), ...(reused ? { reused: true } : {}) }, ...(uploads.length > 0 ? { uploads } : {}) };
    },

    async publish(ctx, prepared, postKey, signal): Promise<Outcome> {
      let answer: HttpAnswer;
      try {
        answer = await ctx.http.request({
          method: 'POST',
          url: `${ctx.account.serverUrl}/api/v1/statuses`,
          timeoutMs: CREATE_MS,
          maxBytes: MAX_BYTES,
          headers: { accept: 'application/json', authorization: `Bearer ${ctx.secrets.token ?? ''}`, 'idempotency-key': postKey },
          // No visibility: the server uses the person's own default. The live check alone sends `direct`, so only the
          // person sees its post.
          json: {
            status: String(prepared.text ?? ''),
            ...(Array.isArray(prepared.mediaIds) && prepared.mediaIds.length > 0 ? { media_ids: prepared.mediaIds } : {}),
            ...(prepared.visibility === 'direct' ? { visibility: 'direct' } : {}),
          },
          ...(signal ? { signal } : {}),
        });
      } catch (error) {
        if (error instanceof HttpFailure && !error.sent) return { kind: 'not_sent', detail: error.message };
        return { kind: 'unknown', detail: failure(error) };
      }
      const outcome = mastodonOutcome(answer, ctx.now(), ownHosts(hostOf(ctx.account.serverUrl), ctx.account.handle));
      if (outcome.kind === 'posted') {
        // A different post can have the same words and the same number of images. A text search cannot settle this.
        const status = body(answer);
        const author = (status.account as { id?: unknown } | null)?.id;
        const expected = Array.isArray(prepared.mediaIds) ? prepared.mediaIds : [];
        const files = status.media_attachments;
        if (author !== localId(ctx.account.networkAccountId) || !Array.isArray(files) || files.length !== expected.length ||
          !files.every((file, index) => file?.id === expected[index])) {
          return { kind: 'unknown', detail: 'unverified status author or attachments', needsConfirmation: true };
        }
      }
      // "Not found or already attached" (4.3 and later) for an upload saved by an earlier try: Builtiz reuses one for
      // 50 minutes, inside the key's hour, so this comes only when the server lost the key (a restart), and an earlier
      // create of ours likely holds the upload. That create may be up (the words read before this try can miss a post
      // the person edited): never "not sent", which would upload again and post a second time.
      if (outcome.kind === 'not_sent' && outcome.staleMedia && prepared.reused === true) return { kind: 'unknown', detail: `${outcome.detail} (an upload saved by an earlier try)` };
      return outcome;
    },

    async deletePost(ctx, id) {
      const answer = await call(ctx, 'DELETE', `${ctx.account.serverUrl}/api/v1/statuses/${encodeURIComponent(id)}`, { token: ctx.secrets.token ?? '' });
      if (answer.status !== 200 && answer.status !== 404) throw new Error(`delete ${said(answer)}`);
    },

    async findPost(ctx, { text, sentAfter, imageCount }) {
      const since = sentAfter.getTime() - CLOCK_SLACK_MS;
      const token = ctx.secrets.token ?? '';
      const base = `${ctx.account.serverUrl}/api/v1/accounts/${encodeURIComponent(localId(ctx.account.networkAccountId))}/statuses?limit=40&exclude_reblogs=true`;
      const candidates: Array<Record<string, unknown>> = [];
      let maxId: string | undefined;
      let reachedTime = false;
      for (let page = 0; page < CHECK_PAGES && !reachedTime; page += 1) {
        const answer = await call(ctx, 'GET', maxId ? `${base}&max_id=${encodeURIComponent(maxId)}` : base, { token });
        // A token the server no longer takes: the engine checks the sign-in (and marks it ended) instead of reading every hour.
        if (answer.status === 401) throw new PassExpired(`statuses ${said(answer)}`);
        if (answer.status !== 200) throw new Error(`statuses ${said(answer)}`);
        const statuses = list(answer);
        for (const status of statuses) {
          const at = Date.parse(String(status.created_at ?? ''));
          if (!Number.isFinite(at)) continue;
          if (at < since) reachedTime = true;
          // Only a post with an id Mastodon makes can be ours.
          else if (ID.test(String(status.id ?? ''))) candidates.push(status);
        }
        // Fewer than a full page, and no next page named: there is nothing older to read. Some servers give fewer
        // than asked and name the next page; that page is read.
        if (statuses.length < 40 && !/rel="?next"?/i.test(answer.headers.link ?? '')) reachedTime = true;
        maxId = String(statuses.at(-1)?.id ?? '');
        if (!maxId) {
          // An empty page that names a next one says nothing about what is older.
          if (/rel="?next"?/i.test(answer.headers.link ?? '')) throw new Error('statuses gave an empty page that names a next one');
          reachedTime = true;
        }
      }
      // Never "absent" without having read back to the post's time: a false "absent" fails a post that is up.
      if (!reachedTime) throw new Error(`more than ${CHECK_PAGES * 40} posts since the post's time: could not read back far enough`);
      const own = ownHosts(hostOf(ctx.account.serverUrl), ctx.account.handle);
      const found = (status: Record<string, unknown>) => ({ externalId: String(status.id), url: safeLink(status.url, own) || safeLink(status.uri, own) });
      // First by the letters and digits of the words as the server shows them (HTML: a mention without its server,
      // a link split in parts), loose enough that the server's formatting never hides the post.
      const wanted = letters(withoutServers(text));
      // Only a post holding as many images as ours is compared. The same words with another number of images may be
      // ours with an image removed on Mastodon since, or the person's own post: that one goes to the person.
      const images = (status: Record<string, unknown>) => (Array.isArray(status.media_attachments) ? status.media_attachments.length : 0);
      const sameWords = candidates.filter((status) => letters(withoutServers(plainWords(String(status.content ?? '')))) === wanted);
      const likely = sameWords.filter((status) => images(status) === (imageCount ?? 0));
      const otherImages = sameWords.length > likely.length;
      // A post of images with no words cannot be told from one the person posted by hand, and one with other images
      // or none may be ours with an image removed since: with any post of no words since the post's time, the person
      // is asked; with none, it is clearly not there.
      if (text.trim() === '' && (imageCount ?? 0) > 0) return sameWords.length > 0 ? 'cannot_check' : 'absent';
      if (likely.length > CHECK_SOURCES) throw new Error(`${likely.length} posts with the same words since the post's time: too many to compare`);
      // Then by the post's own words where the server keeps them (`/source`, 3.5 and later).
      const unsure: string[] = [];
      for (const status of likely) {
        const answer = await call(ctx, 'GET', `${ctx.account.serverUrl}/api/v1/statuses/${encodeURIComponent(String(status.id))}/source`, { token });
        if (answer.status === 200) {
          const source = body(answer).text;
          if (typeof source !== 'string') throw new Error(`source answered 200 with no words for post ${String(status.id)}`);
          if (same(source, text)) return found(status);
          continue;
        }
        // A server too old to give the source: the words as shown, space for space, are all there is.
        if (answer.status === 404) {
          if (spaced(mentionsAlike(plainWords(String(status.content ?? '')))) === spaced(mentionsAlike(text))) return found(status);
          // The same letters, shown differently: it cannot be said yet. The others are still compared.
          unsure.push(String(status.id));
          continue;
        }
        throw new Error(`source ${said(answer)}`);
      }
      // Neither "found" nor "absent" can be said: the check is tried again later. Never "absent", which would fail a
      // post that may be up, or send it twice.
      if (unsure.length > 0) throw new Error(`posts ${unsure.join(', ')} have the same letters, but their source cannot be read`);
      return otherImages ? 'cannot_check' : 'absent';
    },
  };
  return connector;
}

/** One image of up to 10 MB, on a slow line. */
const UPLOAD_MS = 60_000;
/** Between two asks whether an upload the server processes later (a GIF) is ready. */
const PROCESSING_POLL_MS = 1_000;
/** The most asks: the job's images clock stops it sooner. */
const PROCESSING_POLLS = 120;

const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' };

/** A form with the image's description and its file, as `POST /api/v2/media` takes it. */
function mediaForm(image: ContentMedia): { body: Uint8Array; contentType: string } {
  const boundary = `builtiz-${randomUUID()}`;
  const field = (name: string, value: string) => `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`;
  const head = `${field('description', image.description)}--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="image.${EXTENSIONS[image.contentType] ?? 'jpg'}"\r\nContent-Type: ${image.contentType}\r\n\r\n`;
  const body = Buffer.concat([Buffer.from(head, 'utf8'), Buffer.from(image.bytes ?? new Uint8Array()), Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8')]);
  return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}

const pause = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('stopped'));
    const stop = () => (clearTimeout(timer), reject(new Error('stopped')));
    const timer = setTimeout(() => (signal?.removeEventListener('abort', stop), resolve()), ms);
    signal?.addEventListener('abort', stop, { once: true });
  });

/**
 * Uploads one image with its description. Answers Mastodon's id for it, or why the post cannot go now. An upload makes
 * no post, so nothing here is ever "maybe sent". An upload the server processes after its answer (202: a moving GIF
 * it makes a video, on some servers) is asked about until it is ready, on the job's own clock.
 */
async function uploadImage(ctx: CallContext, image: ContentMedia, position: number, signal?: AbortSignal): Promise<string | Exclude<Outcome, { kind: 'posted' }>> {
  const form = mediaForm(image);
  const headers = { accept: 'application/json', authorization: `Bearer ${ctx.secrets.token ?? ''}` };
  let answer: HttpAnswer;
  try {
    answer = await ctx.http.request({ method: 'POST', url: `${ctx.account.serverUrl}/api/v2/media`, headers: { ...headers, 'content-type': form.contentType }, bytes: form.body, timeoutMs: UPLOAD_MS, maxBytes: MAX_BYTES, ...(signal ? { signal } : {}) });
  } catch (error) {
    return { kind: 'not_sent', detail: `upload of image ${position}: ${failure(error)}` };
  }
  const id = body(answer).id;
  if ((answer.status !== 200 && answer.status !== 202) || typeof id !== 'string' || !ID.test(id)) return classifyMastodonUpload(answer, ctx.now(), position);
  if (answer.status === 200) return id;
  for (let ask = 0; ask < PROCESSING_POLLS; ask += 1) {
    try {
      await pause(PROCESSING_POLL_MS, signal);
      answer = await ctx.http.request({ method: 'GET', url: `${ctx.account.serverUrl}/api/v1/media/${encodeURIComponent(id)}`, headers, timeoutMs: CALL_MS, maxBytes: MAX_BYTES, ...(signal ? { signal } : {}) });
    } catch (error) {
      return { kind: 'not_sent', detail: `processing of image ${position}: ${failure(error)}` };
    }
    if (answer.status === 200) return id;
    if (answer.status !== 206) return classifyMastodonUpload(answer, ctx.now(), position);
  }
  return { kind: 'not_sent', detail: `image ${position} was still processing` };
}

/**
 * What an answer to an upload (or to asking about one) that gave no ready image means for the post. A limit waits, a
 * refused sign-in is the account's (a sign-in from before images, without `write:media`, answers "outside the
 * authorized scopes": the person connects again), a file the server refuses fails the post, and anything else (a
 * server error, an answer that is no upload) is tried again.
 */
export function classifyMastodonUpload(answer: HttpAnswer, now: Date, position: number): Exclude<Outcome, { kind: 'posted' }> {
  const detail = `image ${position}: ${said(answer)}`;
  if (answer.status === 401) return { kind: 'auth', expired: true, problem: 'needs_reconnecting', detail };
  if (answer.status === 403) {
    if (/outside the authorized scopes/i.test(detail)) return { kind: 'auth', expired: false, problem: 'needs_reconnecting', detail };
    return { kind: 'auth', expired: false, problem: 'account_cannot_post', detail };
  }
  if (answer.status === 429) {
    const reset = Date.parse(answer.headers['x-ratelimit-reset'] ?? '');
    return { kind: 'limited', retryAt: new Date(Number.isFinite(reset) ? Math.max(reset, now.getTime() + 60_000) : now.getTime() + DEFAULT_WAIT_MS), detail };
  }
  // The file's type or size, or processing that failed: the same file would fail the same way.
  if (answer.status === 422 || answer.status === 413 || answer.status === 415) return { kind: 'rejected', problem: 'refused', detail };
  return { kind: 'not_sent', detail };
}

/** What one create call's answer means. One row per answer in `docs/connectors.md`, with a test each. */
export function mastodonOutcome(answer: HttpAnswer, now: Date, own: OwnHosts): Outcome {
  const detail = said(answer);
  const values = body(answer);
  if (answer.status === 200) {
    if (typeof values.id !== 'string' || !ID.test(values.id)) return { kind: 'unknown', detail: 'unverified status id', needsConfirmation: true };
    const url = safeLink(values.url, own) || safeLink(values.uri, own);
    return { kind: 'posted', externalId: values.id, url };
  }
  // The sign-in is not accepted. Checked once with `verify_credentials` (the engine's renewal) before the account is
  // marked: a token the person removed answers 401 there too.
  if (answer.status === 401) return { kind: 'auth', expired: true, problem: 'needs_reconnecting', detail };
  if (answer.status === 403) {
    // A sign-in without the right to post: the person connects again and allows it.
    if (/outside the authorized scopes/i.test(detail)) return { kind: 'auth', expired: false, problem: 'needs_reconnecting', detail };
    // The account is disabled, suspended, its email unconfirmed or waiting for approval.
    return { kind: 'auth', expired: false, problem: 'account_cannot_post', detail };
  }
  if (answer.status === 422) {
    // An upload this post names is gone (the server deletes one no post uses after a day) or attached elsewhere.
    // Nothing was written: the next try uploads again. For uploads made in this same try; a create naming one saved
    // by an earlier try is read for instead (`publish`, slice-2-images-gaps.md).
    if (/not found or already attached/i.test(detail)) return { kind: 'not_sent', detail, staleMedia: true };
    // A GIF the server is still making into a video: tried again in a moment, with the same uploads.
    if (/not finished processing/i.test(detail)) return { kind: 'not_sent', detail };
    return { kind: 'rejected', problem: /character limit/i.test(detail) ? 'too_long' : 'refused', detail };
  }
  if (answer.status === 429) {
    const reset = Date.parse(answer.headers['x-ratelimit-reset'] ?? '');
    return { kind: 'limited', retryAt: new Date(Number.isFinite(reset) ? Math.max(reset, now.getTime() + 60_000) : now.getTime() + DEFAULT_WAIT_MS), detail };
  }
  // Not Mastodon's statuses at this address, or a request it will never take: sending it again changes nothing.
  if (answer.status === 400 || answer.status === 404 || answer.status === 410) return { kind: 'rejected', problem: 'refused', detail };
  // A server error or a busy server: it may have been stored. The check reads it back, and a
  // second send inside the hour carries the same key.
  return { kind: 'unknown', detail };
}
