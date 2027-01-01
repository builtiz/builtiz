import { randomUUID } from 'node:crypto';
import { ADDRESS_UNNAMED_HEADER } from './request-limit.js';
import { requireMcpAuth } from '@better-auth/mcp';
import { oauthProviderAuthServerMetadata, oauthProviderOpenIdConfigMetadata } from '@better-auth/oauth-provider';
import type { Database } from '@builtiz/db';
import type { Http } from '@builtiz/connectors';
import { mcpVersionOf, speaksModernMcp } from '@builtiz/contracts';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { toNodeHandler } from 'better-auth/node';
import type { NextFunction, Request as HttpRequest, Response as HttpResponse } from 'express';
import { ASK_FOR_MORE, buildMcpServer, FREE_TOOLS, POSTING_TOOLS, type ToolDeps } from './assistant-tools.js';
import { registerDraftReviewCard } from './assistant-review-card.js';
import { liveAssistant, markConnected, type LiveAssistant } from './assistants.js';
import { addressKey, callLimitsOf, type Counted } from './call-limit.js';
import { outageOver, reportError, reportOutage } from './error-reports.js';
import { CLIENT_ADDRESS_HEADER } from './sign-in/auth.js';
import type { SignIn } from './sign-in/auth.js';
import type { SignInConfig } from './sign-in/config.js';

/**
 * Builtiz's MCP server, and the addresses an assistant reads before it signs in (docs/architecture.md, "AI
 * assistants"). An assistant's own server calls these, never a browser: no cookie is read and none is set.
 *
 * A call with a token speaks for one connected assistant; its row is read on every call, so Disconnect refuses the
 * next one. A call without a token may use only the tools that need no sign-in (`FREE_TOOLS`); any other tool asks
 * the host to sign in (401). A token that is there but not good is always 401, never read as no token, so the host
 * renews it instead of losing the account tools.
 */

/** The largest MCP request read, as every other route. */
const BODY_LIMIT_BYTES = 100_000;

/** Calls a connected assistant may make in a minute. */
const ASSISTANT_CALLS_PER_MINUTE = 120;
/**
 * Calls without sign-in from one address in a minute. High on purpose: every Claude user's calls come from one
 * address block (docs/research/2026-12-02-ai-assistant/study.md).
 */
const FREE_CALLS_PER_MINUTE = 600;

/**
 * Calls from one address in a minute whose token Builtiz refused (made up, ended, or of a disconnected assistant).
 * Past it nothing more is written for that address's refused tokens until the minute ends, so they cost the
 * database nothing (15 Dec: such calls were never counted). The count changes no answer: a token is always read,
 * which costs no database query, and gets its own answer, since a good token must never be turned away for what
 * others sent from an address it shares, and a 401 is what tells a host to renew a token that ended. Only refused
 * tokens are counted, never good ones: each assistant has its own count.
 */
const REFUSED_TOKENS_PER_ADDRESS_PER_MINUTE = 600;
/**
 * Times a minute Builtiz looks up the assistant of a token whose signature holds and whose assistant is no longer
 * connected, for one sign-in (the app, the person, when it was given). Past it that token is refused without a read: the lookup is the one database query a
 * refused token can cause, and the count by address no longer stops a token from being read.
 */
const GONE_ASSISTANT_LOOKUPS_PER_MINUTE = 60;

/** Names one call between `mcpRoutes` and the token check, inside this process only. */
const CALL_ID_HEADER = 'x-builtiz-call-id';

/** The answer when a caller made too many calls: in words, never a bare status. */
export const TOO_MANY_CALLS = 'Builtiz is getting too many requests from this AI assistant. Nothing was changed. Try again in 1 minute.';
/** The same, for calls without sign-in: one address may be shared by every user of a host. */
export const TOO_MANY_FREE_CALLS = 'Builtiz is getting too many requests right now. Nothing was changed. Try again in 1 minute.';
/** A key whose assistant Builtiz could not mark as connected: refused until it can, so its row shows in Settings. */
/** The count of calls could not be made (the database did not answer): the call is refused, since nothing limits it. */
export const NOT_COUNTED = "Builtiz couldn't answer this right now. Nothing was changed. Try again in 1 minute.";
export const NOT_MARKED = "Builtiz couldn't finish connecting this AI assistant. Nothing was changed. Try again in 1 minute.";

/** The scopes a challenge to sign in asks for: what an assistant can be allowed on the MCP server. */
const CHALLENGE_SCOPES = ['drafts', 'posts'];

/** The sentence a host shows when it must ask the person to connect Builtiz again. */
export const CONNECT_AGAIN = 'This AI assistant is no longer connected to Builtiz. Nothing was changed. Connect Builtiz again in your AI assistant.';

/**
 * The addresses outside `/api` this module answers: the MCP server, and the descriptions of it and of the sign-in
 * server (RFC 9728 and RFC 8414), at the root as the specifications place them. The sign-in server's address is
 * `{app}/api/auth`, so its description lives at the root followed by that path.
 */
export function assistantPaths(config: SignInConfig): { mcp: string; resourceMetadata: string[]; serverMetadata: string[]; openIdMetadata: string[] } {
  const mcpPath = new URL(config.mcpUrl).pathname;
  return {
    mcp: mcpPath,
    resourceMetadata: ['/.well-known/oauth-protected-resource', `/.well-known/oauth-protected-resource${mcpPath}`],
    serverMetadata: ['/.well-known/oauth-authorization-server/api/auth', '/.well-known/oauth-authorization-server'],
    openIdMetadata: ['/.well-known/openid-configuration/api/auth'],
  };
}

/** Where an assistant reads what the MCP server is and who signs it in: given in every refusal that asks it to sign in. */
export function resourceMetadataUrl(config: SignInConfig): string {
  const url = new URL(config.mcpUrl);
  return `${url.origin}/.well-known/oauth-protected-resource${url.pathname}`;
}

export interface McpRoutes {
  /** Answers one of this module's addresses, or calls `next` for anything else. */
  handle(request: HttpRequest, response: HttpResponse, next: NextFunction): void;
}

export function createMcpRoutes(deps: {
  db: Database;
  signIn: SignIn;
  config: SignInConfig;
  /** How Builtiz reaches a Mastodon server for `find_mastodon_limit`. */
  http: Http;
  /** What the tools that schedule or post need: the queue, the mailer for the email with Undo (Post now, or a post due within 1 hour, unless the account turned these emails off), the networks' checks. */
  posting: ToolDeps['posting'];
  /** Tests: smaller limits. */
  limits?: { assistantPerMinute?: number; freePerMinute?: number; refusedTokensPerAddressPerMinute?: number; goneAssistantPerMinute?: number };
}): McpRoutes {
  const { db, signIn, config } = deps;
  const paths = assistantPaths(config);
  const signInRoutes = toNodeHandler(signIn);
  const serverMetadata = toNodeHandler(oauthProviderAuthServerMetadata(signIn as never));
  const openIdMetadata = toNodeHandler(oauthProviderOpenIdConfigMetadata(signIn as never));
  // Counted in Postgres (call-limit.ts): a restart forgets nothing, and two copies of the API share one count.
  const limits = callLimitsOf(db);
  const assistantPerMinute = deps.limits?.assistantPerMinute ?? ASSISTANT_CALLS_PER_MINUTE;
  const freePerMinute = deps.limits?.freePerMinute ?? FREE_CALLS_PER_MINUTE;
  const refusedTokensPerMinute = deps.limits?.refusedTokensPerAddressPerMinute ?? REFUSED_TOKENS_PER_ADDRESS_PER_MINUTE;
  const goneAssistantPerMinute = deps.limits?.goneAssistantPerMinute ?? GONE_ASSISTANT_LOOKUPS_PER_MINUTE;
  /** A count that could not be made (the database did not answer) refuses the call in words: nothing ran. */
  const take = (key: string, limit: number, calls: number): Promise<Counted | 'unknown'> =>
    limits.take(key, limit, 60, calls).then(
      (counted) => {
        outageOver('mcp-call-limit');
        return counted;
      },
      (error: unknown) => {
        reportOutage('mcp-call-limit', error, { where: 'api', route: 'POST /mcp' });
        return 'unknown' as const;
      },
    );

  // A fresh server for every request: the protocol keeps no state between requests (`legacy: 'stateless'` also
  // answers hosts still on the 2025 revisions, without sessions). The server answers for the assistant the token
  // speaks for, or for nobody.
  const server = createMcpHandler(
    (context) => {
      const extra = context.authInfo?.extra as { assistant?: LiveAssistant; caller?: string } | undefined;
      const assistant = extra?.assistant;
      const mcp = buildMcpServer({ db, appUrl: config.appUrl, http: deps.http, posting: deps.posting, ...(assistant ? { scopes: context.authInfo?.scopes ?? [] } : {}), caller: assistant ? `assistant:${assistant.id}` : (extra?.caller ?? ''), ...(assistant ? { assistant } : {}) });
      registerDraftReviewCard(mcp, config.appUrl);
      return mcp;
    },
    { legacy: 'stateless', maxRequestBodySize: BODY_LIMIT_BYTES },
  );

  /** Calls in flight whose token was accepted, by the id `mcpRoutes` gave each (never a caller's own value: it is set there). */
  const accepted = new Set<string>();
  const withToken = requireMcpAuth(
    signIn as never,
    async (request, claims) => {
      // Marked once the token speaks for a live assistant: this call is then not counted against its address
      // (`mcpRoutes`). A disconnected assistant's token stays counted. A lookup that fails here is Builtiz's own
      // fault, never the address's: marked too, and the failure goes on.
      const callId = request.headers.get(CALL_ID_HEADER);
      const mark = () => void (callId && accepted.add(callId));
      const named = typeof claims.sub === 'string' && typeof claims.azp === 'string';
      // A token whose signature holds and whose assistant is gone would be looked up at every call, from any address:
      // its own count ends that. It is this one sign-in's alone: the app, the person and the moment it was given, all
      // signed, so nobody can name another's. Never the app alone: a host registers once for everyone who uses it,
      // and one person's ended sign-in must not get another's refused. Decided, 15 Dec, between two reviews that
      // pulled opposite ways: the moment stays in the key. Without it, anyone holding an old token of a person
      // could keep that person's new sign-in refused, a minute at a time. With it, each old token brings a count
      // of its own (60 lookups a minute), which is bounded: such tokens end by themselves at their expiry.
      // Past the count the token is refused from this process's memory, with no read.
      const goneKey = `mcp-gone:${String(claims.azp)}:${String(claims.sub)}:${String(claims.iat)}`;
      if (named && limits.refused(goneKey)) return connectAgain(config);
      const assistant = named
        ? await liveAssistant(db, claims.sub as string, claims.azp as string, claims.iat).catch((error: unknown) => {
            mark();
            throw error;
          })
        : undefined;
      if (!assistant) {
        if (named) await take(goneKey, goneAssistantPerMinute, 1);
        return connectAgain(config);
      }
      mark();
      const body = await request.text();
      // A key Builtiz did not mark when it was given (an older API, or a mark that failed): its first call marks it. If
      // that fails too, the call is refused, so a key that works never belongs to a row Settings hides, where the
      // person could not see or disconnect it (security review, 9 Dec). Marked by another call meanwhile is fine.
      if (!assistant.connected) {
        const marked = await markConnected({ db, mailer: deps.posting.mailer, config, ...(deps.posting.log ? { log: deps.posting.log } : {}) }, assistant.userId, claims.azp as string).then(
          () => true,
          (error: unknown) => {
            reportError(error, { where: 'api', route: 'POST /mcp' });
            return false;
          },
        );
        if (!marked) return refuseInWords(body, request.headers.get(PROTOCOL_HEADER), NOT_MARKED, 503);
      }
      const counted = await take(`assistant:${assistant.id}`, assistantPerMinute, messageCount(body));
      if (counted === 'unknown') return refuseInWords(body, request.headers.get(PROTOCOL_HEADER), NOT_COUNTED, 503);
      if (!counted.allowed) return tooMany(body, request.headers.get(PROTOCOL_HEADER), TOO_MANY_CALLS, counted.retryAfterSeconds);
      const scopes = typeof claims.scope === 'string' ? claims.scope.split(' ') : [];
      // Allowed to post in Settings after connecting with "Drafts only": the token's ceiling is lower than the row, so
      // the host is asked to get the person's yes for more (a step-up). "Drafts only" itself is answered in words.
      if (assistant.canPost && !scopes.includes('posts') && callsAny(body, POSTING_TOOLS)) return askForMore(config);
      return server.fetch(rebuilt(request, body), { authInfo: { token: '', clientId: claims.azp as string, scopes, extra: { assistant } satisfies { assistant: LiveAssistant } } });
    },
    // A key must carry `drafts`. The challenge asks for both, so a host that signs in when a tool needs it (claude.ai)
    // asks for posting too and one Allow covers scheduling (Register, 9 Dec, 21); the permission screen still offers
    // "Drafts only", and the row, not the key, decides. Never `offline_access` here (MCP SEP-2207).
    { resource: config.mcpUrl, requiredScopes: ['drafts'], challengeScopes: CHALLENGE_SCOPES },
  );
  const mcpRoutes = toNodeHandler(async (request: Request) => {
    // The address the token and the description name, whatever host the call reached the API on.
    const body = await request.text();
    const call = rebuilt(new Request(config.mcpUrl, { method: request.method, headers: request.headers }), body);
    // The caller's address (an IPv6 caller by its /64, which one machine can fill). Through the proxy with no caller
    // named, the address is the proxy's own and everyone's: not counted (request-limit.ts).
    const caller = addressKey(request.headers.get(CLIENT_ADDRESS_HEADER) ?? '', config.secret);
    const named = !request.headers.has(ADDRESS_UNNAMED_HEADER);
    if (request.headers.has('authorization')) {
      // Read first, whatever its address sent before: reading a token costs no database query (measured 15 Dec, a
      // made-up one and one naming a signing key Builtiz does not have alike; the only query was this count), so a
      // good token is never turned away for what others sent from the address it shares. The token check marks a
      // call once its token speaks for a live assistant (`accepted`); every other end is a refused token, whatever
      // the answer's status, and is counted against the address, one a call. The count changes no answer: a refused
      // token always gets its own (the 401 and its challenge are what tells a host to renew a token that ended).
      // It bounds what refused tokens write: past it, this process's memory knows and nothing more is written, so
      // a flood of them costs the database nothing. The mark is Builtiz's own: a caller cannot set it (the id is new).
      const refusedKey = `mcp-refused:${caller}`;
      const callId = randomUUID();
      call.headers.set(CALL_ID_HEADER, callId);
      try {
        return await withToken(call);
      } finally {
        if (!accepted.delete(callId) && named && !limits.refused(refusedKey)) await take(refusedKey, refusedTokensPerMinute, 1);
      }
    }
    // No token: counted by the address, then only the free tools.
    const counted = named ? await take(`mcp:${caller}`, freePerMinute, messageCount(body)) : ({ allowed: true } as const);
    if (counted === 'unknown') return refuseInWords(body, request.headers.get(PROTOCOL_HEADER), NOT_COUNTED, 503);
    if (!counted.allowed) return tooMany(body, request.headers.get(PROTOCOL_HEADER), TOO_MANY_FREE_CALLS, counted.retryAfterSeconds);
    // Some hosts decide whether to sign in only during discovery. Opt in on the original request,
    // after counting it. The challenge and the token still name the same query-free MCP resource.
    if (new URL(request.url).search === '?auth=required' || !onlyFreeTools(body)) return withToken(call);
    return server.fetch(call, { authInfo: { token: '', clientId: '', scopes: [], extra: { caller } } });
  });

  return {
    handle(request, response, next) {
      const path = request.path;
      const read = request.method === 'GET' || request.method === 'HEAD';
      const answer = (handler: (req: HttpRequest, res: HttpResponse) => Promise<void>) => {
        Promise.resolve()
          .then(() => handler(request, response))
          .catch((error: unknown) => {
            reportError(error, { where: 'api', route: `${request.method} ${path}` });
            if (!response.headersSent) response.status(503).json({ message: "Builtiz couldn't answer this right now. Nothing was changed. Try again in 1 minute." });
          });
      };
      if (paths.resourceMetadata.includes(path)) return read ? answer(signInRoutes) : refuseMethod(response, 'GET');
      if (paths.serverMetadata.includes(path)) return read ? answer(serverMetadata) : refuseMethod(response, 'GET');
      if (paths.openIdMetadata.includes(path)) return read ? answer(openIdMetadata) : refuseMethod(response, 'GET');
      if (path !== paths.mcp) return next();
      // The 2026 protocol is one POST per call; there is no stream to open with GET.
      if (request.method !== 'POST') return refuseMethod(response, 'POST');
      const size = request.headers['content-length'];
      if (request.headers['transfer-encoding'] !== undefined || Number(size ?? 0) > BODY_LIMIT_BYTES) {
        response.status(413).json(rpcError('The request is too large or does not say its size, so nothing was changed. Send less than 100 KB.'));
        return;
      }
      // An assistant has no cookie with Builtiz, and a browser's must never count here.
      delete request.headers.cookie;
      answer(mcpRoutes);
    },
  };
}

/** How many messages a call carries: a batch (the 2025 protocol) counts each. */
export function messageCount(body: string): number {
  try {
    const parsed: unknown = JSON.parse(body);
    return Array.isArray(parsed) ? Math.max(1, parsed.length) : 1;
  } catch {
    return 1;
  }
}

/** The same request with its body read into memory, so it can be looked at before it is answered. */
function rebuilt(request: Request, body: string): Request {
  return new Request(request.url, { method: request.method, headers: request.headers, ...(body ? { body } : {}) });
}

/**
 * Whether a call without a token may be answered: everything but a call to a tool outside `FREE_TOOLS` (also inside
 * a batch). A body that cannot be read is left to the server, which answers it as unreadable.
 */
export function onlyFreeTools(body: string): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return true;
  }
  const messages = Array.isArray(parsed) ? parsed : [parsed];
  return messages.every((message) => {
    if (typeof message !== 'object' || message === null) return true;
    const { method, params } = message as { method?: unknown; params?: { name?: unknown } };
    if (method !== 'tools/call') return true;
    return typeof params?.name === 'string' && FREE_TOOLS.has(params.name);
  });
}

/** Whether the body calls one of `tools`, also inside a batch. */
export function callsAny(body: string, tools: ReadonlySet<string>): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return false;
  }
  const messages = Array.isArray(parsed) ? parsed : [parsed];
  return messages.some((message) => {
    if (typeof message !== 'object' || message === null) return false;
    const { method, params } = message as { method?: unknown; params?: { name?: unknown } };
    return method === 'tools/call' && typeof params?.name === 'string' && tools.has(params.name);
  });
}

/** 403 with the challenge that asks the host to sign in again for the `posts` scope (MCP's step-up). */
function askForMore(config: SignInConfig): Response {
  const challenge = `Bearer error="insufficient_scope", scope="${CHALLENGE_SCOPES.join(' ')}", resource_metadata="${resourceMetadataUrl(config)}"`;
  return new Response(JSON.stringify(rpcError(ASK_FOR_MORE)), { status: 403, headers: { 'content-type': 'application/json', 'www-authenticate': challenge } });
}

/** The header that names the MCP revision a call speaks. */
const PROTOCOL_HEADER = 'mcp-protocol-version';

/**
 * Too many calls: a tool call gets a tool answer that says so (an assistant reads it and tells the person); any
 * other message gets 429 with the same sentence.
 */
function tooMany(body: string, version: string | null, sentence: string, retryAfterSeconds: number): Response {
  return refuseInWords(body, version, sentence, 429, retryAfterSeconds);
}

/** A refusal an assistant reads: one tool call gets a tool answer in words; anything else an HTTP error with them. */
function refuseInWords(body: string, version: string | null, sentence: string, status: number, retryAfterSeconds = 60): Response {
  let id: unknown = null;
  let toolCall = false;
  let parsed: { id?: unknown; method?: unknown } | null = null;
  try {
    parsed = JSON.parse(body) as { id?: unknown; method?: unknown };
    id = parsed.id ?? null;
    toolCall = parsed.method === 'tools/call';
  } catch {
    // Not one message: answered as an error below.
  }
  if (toolCall) {
    const result = { ...(speaksModernMcp(mcpVersionOf(version, parsed)) ? { resultType: 'complete' } : {}), content: [{ type: 'text', text: sentence }], isError: true };
    return Response.json({ jsonrpc: '2.0', id, result }, { headers: { 'retry-after': String(retryAfterSeconds) } });
  }
  return Response.json(rpcError(sentence), { status, headers: { 'retry-after': String(retryAfterSeconds) } });
}

function refuseMethod(response: HttpResponse, allowed: string): void {
  response.status(405).setHeader('allow', allowed).json({ message: `This address takes only ${allowed}. Nothing was changed.` });
}

function rpcError(message: string): { jsonrpc: '2.0'; error: { code: number; message: string }; id: null } {
  return { jsonrpc: '2.0', error: { code: -32000, message }, id: null };
}

/**
 * The answer to a token whose assistant was disconnected (or never allowed on the account): 401 with the challenge
 * that tells the host to sign in again, so it asks the person, as the MCP specification describes.
 */
function connectAgain(config: SignInConfig): Response {
  const challenge = `Bearer error="invalid_token", error_description="This AI assistant is not connected to Builtiz", resource_metadata="${resourceMetadataUrl(config)}", scope="${CHALLENGE_SCOPES.join(' ')}"`;
  return new Response(JSON.stringify(rpcError(CONNECT_AGAIN)), { status: 401, headers: { 'content-type': 'application/json', 'www-authenticate': challenge } });
}
