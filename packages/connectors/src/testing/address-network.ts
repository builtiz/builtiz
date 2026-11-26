import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ConnectRefused, SignInEnded, type BaseContext, type Connector, type HttpAnswer, type Outcome, type ScheduleCheck } from '../contract.js';
import type { Network } from '../rules.js';
import type { NetworkRules } from '../rules-shape.js';

/**
 * A made-up network that signs people in by their address, as Mastodon does: `@name@server` names the server,
 * Builtiz registers itself there once, and the server's own sign-in page sends the person back with a code. It
 * proves the shared connect by address, and the dialog for it, without Mastodon's own connector (that is the
 * Mastodon pull request's). Tests and local demos only; it is never used in production.
 *
 * One process stands in for every server: server `host` lives under `/s/<host>`. A host named `big.example` takes
 * 1,000 characters, every other 500, so an account's own limit is seen. A host named `down.example` never answers.
 */

const MAX_BIG = 1000;
const MAX = 500;

interface Grant {
  host: string;
  name: string;
  clientId: string;
  challenge: string;
  returnTo: string;
}

export interface AddressNetworkStandIn {
  url: string;
  /** Registrations per server: Builtiz registers itself once per server. */
  registrations: Map<string, number>;
  /** Every post stored, in order. */
  posts: Array<{ id: string; account: string; text: string; at: Date }>;
  close(): Promise<void>;
}

const read = (request: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (part: string) => (body += part));
    request.on('end', () => resolve(body));
    request.on('error', reject);
  });

const json = (response: ServerResponse, status: number, value: unknown) => {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(value));
};

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Starts the stand-in on this machine. `port` 0 takes any free port. */
export async function startAddressNetwork(port = 0): Promise<AddressNetworkStandIn> {
  const registrations = new Map<string, number>();
  const apps = new Map<string, { host: string; secret: string; returnTo: string }>();
  const grants = new Map<string, Grant>();
  const tokens = new Map<string, { host: string; name: string }>();
  const posts: AddressNetworkStandIn['posts'] = [];
  let next = 0;

  const server: Server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://stand-in');
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] !== 's' || !parts[1]) return json(response, 404, { error: 'not found' });
    const host = parts[1];
    const path = `/${parts.slice(2).join('/')}`;
    if (host === 'down.example') return; // never answers
    try {
      if (request.method === 'GET' && path === '/.well-known/webfinger') {
        const resource = url.searchParams.get('resource') ?? '';
        const name = /^acct:([^@]+)@/.exec(resource)?.[1];
        if (!name || name === 'nobody') return json(response, 404, { error: 'Record not found' });
        return json(response, 200, { subject: resource });
      }
      if (request.method === 'POST' && path === '/apps') {
        const body = JSON.parse(await read(request)) as { redirect_uris?: string };
        registrations.set(host, (registrations.get(host) ?? 0) + 1);
        const clientId = `client-${host}-${(next += 1)}`;
        const secret = randomBytes(12).toString('hex');
        apps.set(clientId, { host, secret, returnTo: body.redirect_uris ?? '' });
        return json(response, 200, { client_id: clientId, client_secret: secret });
      }
      if (request.method === 'GET' && path === '/authorize') {
        const clientId = url.searchParams.get('client_id') ?? '';
        const app = apps.get(clientId);
        const returnTo = url.searchParams.get('redirect_uri') ?? '';
        const state = url.searchParams.get('state') ?? '';
        const challenge = url.searchParams.get('code_challenge') ?? '';
        const name = url.searchParams.get('login_hint') ?? 'someone';
        if (!app || app.host !== host || app.returnTo !== returnTo) return json(response, 400, { error: 'invalid_client' });
        const code = randomBytes(16).toString('hex');
        grants.set(code, { host, name, clientId, challenge, returnTo });
        const allow = new URL(returnTo);
        allow.searchParams.set('code', code);
        allow.searchParams.set('state', state);
        const cancel = new URL(returnTo);
        cancel.searchParams.set('error', 'access_denied');
        cancel.searchParams.set('state', state);
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        response.end(
          `<!doctype html><meta charset="utf-8"><title>Sign in on ${escape(host)}</title><body style="font:16px system-ui;margin:40px">` +
            `<h1>${escape(host)}</h1><p>Builtiz wants to post as @${escape(name)}@${escape(host)}.</p>` +
            `<p><a href="${escape(allow.toString())}">Allow</a> &nbsp; <a href="${escape(cancel.toString())}">Cancel</a></p></body>`,
        );
        return;
      }
      if (request.method === 'POST' && path === '/token') {
        const body = JSON.parse(await read(request)) as Record<string, string>;
        const grant = grants.get(body.code ?? '');
        grants.delete(body.code ?? '');
        const app = apps.get(body.client_id ?? '');
        const verified = grant && createHash('sha256').update(body.code_verifier ?? '').digest('base64url') === grant.challenge;
        if (!grant || !app || app.secret !== body.client_secret || grant.clientId !== body.client_id || !verified) return json(response, 400, { error: 'invalid_grant' });
        const token = randomBytes(16).toString('hex');
        tokens.set(token, { host, name: grant.name });
        return json(response, 200, { access_token: token, account: { id: `${grant.name}-id`, username: grant.name, display_name: grant.name }, max_chars: host === 'big.example' ? MAX_BIG : MAX });
      }
      const who = tokens.get((request.headers.authorization ?? '').replace(/^Bearer /, ''));
      if (request.method === 'POST' && path === '/statuses') {
        if (!who) return json(response, 401, { error: 'The access token is invalid' });
        const body = JSON.parse(await read(request)) as { status: string };
        const id = String((next += 1));
        posts.push({ id, account: `${host}:${who.name}-id`, text: body.status, at: new Date() });
        return json(response, 200, { id, url: `${url.origin}/s/${host}/@${who.name}/${id}` });
      }
      if (request.method === 'GET' && path === '/statuses') {
        if (!who) return json(response, 401, { error: 'The access token is invalid' });
        const mine = posts.filter((post) => post.account === `${host}:${who.name}-id`).slice(-20).reverse();
        return json(response, 200, mine.map((post) => ({ id: post.id, text: post.text, created_at: post.at.toISOString(), url: `${url.origin}/s/${host}/@${who.name}/${post.id}` })));
      }
      return json(response, 404, { error: 'not found' });
    } catch {
      return json(response, 500, { error: 'stand-in failed' });
    }
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  const { port: bound } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${bound}`,
    registrations,
    posts,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

const CALL_MS = 5_000;
const ADDRESS = /^@?([A-Za-z0-9_]{1,30})@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/;
const body = (answer: HttpAnswer) => JSON.parse(answer.body.toString('utf8') || '{}') as Record<string, unknown>;

export interface AddressNetworkConfig {
  /** The stand-in's address. */
  url: string;
  /** Which slot it fills, and that slot's rules (so the screens name it as that network). */
  network: Network;
  rules: NetworkRules;
  /** Posts a day an account may schedule, to show a check before Schedule (`checksBeforeSchedule`). */
  perDay?: number;
}

/**
 * The connector for the made-up network: signs in by address, posts, reads its newest posts back and matches the
 * words (`check: 'words'`), and with `perDay` leaves an account out once its day's posts are used.
 */
export function addressNetworkConnector(config: AddressNetworkConfig): Connector {
  const rules: NetworkRules = { ...config.rules, signIn: 'network-page-by-address', check: 'words', renewal: 'builtiz', checksBeforeSchedule: config.perDay !== undefined };
  const serverOf = (host: string) => `${config.url}/s/${host}`;
  const hostOf = (serverUrl: string) => serverUrl.slice(serverUrl.lastIndexOf('/') + 1);
  const call = async (ctx: BaseContext, method: 'GET' | 'POST', url: string, payload?: unknown, token?: string): Promise<HttpAnswer> =>
    ctx.http.request({ method, url, timeoutMs: CALL_MS, maxBytes: 200_000, ...(payload === undefined ? {} : { json: payload }), ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}) });

  return {
    network: config.network,
    rules,
    newPostKey: () => randomBytes(12).toString('hex'),

    async findServer(address, ctx) {
      const match = ADDRESS.exec(address.trim());
      if (!match) throw new ConnectRefused('address_shape', 'not an address');
      const [, name, host] = match as unknown as [string, string, string];
      let answer: HttpAnswer;
      try {
        const url = new URL(`${serverOf(host)}/.well-known/webfinger`);
        url.searchParams.set('resource', `acct:${name}@${host}`);
        answer = await call(ctx, 'GET', url.toString());
      } catch (error) {
        throw new ConnectRefused('network_unreachable', error instanceof Error ? error.message : String(error));
      }
      if (answer.status === 404) throw new ConnectRefused('address_not_found', 'webfinger 404');
      if (answer.status !== 200) throw new ConnectRefused('network_unreachable', `webfinger ${answer.status}`);
      return serverOf(host);
    },

    async registerApp(serverUrl, returnTo, ctx) {
      const answer = await call(ctx, 'POST', `${serverUrl}/apps`, { client_name: 'Builtiz', redirect_uris: returnTo, scopes: 'write:statuses' });
      if (answer.status !== 200) throw new ConnectRefused('network_unreachable', `apps ${answer.status}`);
      const values = body(answer);
      return { clientId: String(values.client_id), clientSecret: String(values.client_secret) };
    },

    signInAddress({ state, returnTo, codeChallenge, app, address }) {
      if (!app) throw new Error('an address network signs in on its server: the engine hands the app');
      const url = new URL(`${app.serverUrl}/authorize`);
      url.searchParams.set('client_id', app.clientId);
      url.searchParams.set('redirect_uri', returnTo);
      url.searchParams.set('state', state);
      url.searchParams.set('code_challenge', codeChallenge);
      url.searchParams.set('code_challenge_method', 'S256');
      const name = ADDRESS.exec(address?.trim() ?? '')?.[1];
      if (name) url.searchParams.set('login_hint', name);
      return url.toString();
    },

    async finishConnect({ code, returnTo, codeVerifier, app }, ctx) {
      if (!app) throw new ConnectRefused('network_unreachable', 'no app for this server');
      let answer: HttpAnswer;
      try {
        answer = await call(ctx, 'POST', `${app.serverUrl}/token`, { code, client_id: app.clientId, client_secret: app.clientSecret, code_verifier: codeVerifier, redirect_uri: returnTo });
      } catch (error) {
        throw new ConnectRefused('network_unreachable', error instanceof Error ? error.message : String(error));
      }
      if (answer.status !== 200) throw new ConnectRefused('took_too_long', `token ${answer.status}`);
      const values = body(answer) as { access_token: string; account: { id: string; username: string; display_name: string }; max_chars: number };
      const host = hostOf(app.serverUrl);
      return {
        account: { networkAccountId: `${host}:${values.account.id}`, handle: `${values.account.username}@${host}`, name: values.account.display_name, serverUrl: app.serverUrl },
        secrets: { token: values.access_token },
        signInEndsAt: null,
        textMax: values.max_chars === rules.text.max ? null : values.max_chars,
      };
    },

    needsRefresh: () => false,
    async refresh(_account, secrets) {
      if (!secrets.token) throw new SignInEnded('needs_reconnecting', 'no token');
      return secrets;
    },
    async signOut() {},

    async beforeSchedule({ publishAt, postsSince }): Promise<ScheduleCheck> {
      if (config.perDay === undefined) return { kind: 'fits' };
      const day = new Date(Date.UTC(publishAt.getUTCFullYear(), publishAt.getUTCMonth(), publishAt.getUTCDate()));
      const next = new Date(day.getTime() + 86_400_000);
      const that = (await postsSince(day)).filter((post) => post.publishAt < next);
      return that.length >= config.perDay ? { kind: 'left_out', problem: 'daily_cap', until: next } : { kind: 'fits' };
    },

    async prepare(_ctx, content) {
      return { prepared: { text: content.text } };
    },

    async publish(ctx, prepared): Promise<Outcome> {
      let answer: HttpAnswer;
      try {
        answer = await call(ctx, 'POST', `${ctx.account.serverUrl}/statuses`, { status: prepared.text }, ctx.secrets.token);
      } catch (error) {
        return { kind: 'unknown', detail: error instanceof Error ? error.message : String(error) };
      }
      if (answer.status === 200) {
        const values = body(answer);
        return { kind: 'posted', externalId: String(values.id), url: String(values.url) };
      }
      if (answer.status === 401) return { kind: 'auth', expired: false, problem: 'needs_reconnecting', detail: 'answered 401' };
      return { kind: 'unknown', detail: `answered ${answer.status}` };
    },

    async findPost(ctx, { text, sentAfter }) {
      const answer = await call(ctx, 'GET', `${ctx.account.serverUrl}/statuses`, undefined, ctx.secrets.token);
      if (answer.status !== 200) throw new Error(`statuses ${answer.status}`);
      const list = JSON.parse(answer.body.toString('utf8')) as Array<{ id: string; text: string; created_at: string; url: string }>;
      const match = list.find((post) => post.text === text && new Date(post.created_at).getTime() >= sentAfter.getTime());
      return match ? { externalId: match.id, url: match.url } : 'absent';
    },
  };
}
