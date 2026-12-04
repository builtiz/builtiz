import { requireMcpAuth } from '@better-auth/mcp';
import { oauthProviderAuthServerMetadata, oauthProviderOpenIdConfigMetadata } from '@better-auth/oauth-provider';
import type { Database } from '@builtiz/db';
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { toNodeHandler } from 'better-auth/node';
import type { NextFunction, Request as HttpRequest, Response as HttpResponse } from 'express';
import { liveAssistant, type LiveAssistant } from './assistants.js';
import type { SignIn } from './sign-in/auth.js';
import type { SignInConfig } from './sign-in/config.js';

/**
 * Builtiz's MCP server, and the addresses an assistant reads before it signs in (docs/architecture.md, "AI
 * assistants"). An assistant's own server calls these, never a browser: no cookie is read and none is set.
 *
 * Pull request 1 of the assistant slice serves the server with no tools yet: an assistant can connect, and its
 * next call after Disconnect is refused. Tools arrive with pull request 2.
 */

/** The largest MCP request read, as every other route. */
const BODY_LIMIT_BYTES = 100_000;

/** The MCP server's name and version, as an assistant shows it. */
const SERVER_INFO = { name: 'Builtiz', version: '1.0.0' };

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
    serverMetadata: ['/.well-known/oauth-authorization-server/api/auth', '/.well-known/oauth-authorization-server', '/api/auth/.well-known/oauth-authorization-server'],
    openIdMetadata: ['/.well-known/openid-configuration/api/auth', '/api/auth/.well-known/openid-configuration'],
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

export function createMcpRoutes(deps: { db: Database; signIn: SignIn; config: SignInConfig }): McpRoutes {
  const { db, signIn, config } = deps;
  const paths = assistantPaths(config);
  const signInRoutes = toNodeHandler(signIn);
  const serverMetadata = toNodeHandler(oauthProviderAuthServerMetadata(signIn as never));
  const openIdMetadata = toNodeHandler(oauthProviderOpenIdConfigMetadata(signIn as never));

  // A fresh server for every request: the protocol keeps no state between requests (`legacy: 'stateless'` also
  // answers hosts still on the 2025 revisions, without sessions).
  const server = createMcpHandler(() => new McpServer(SERVER_INFO, { capabilities: { tools: {} } }), { legacy: 'stateless', maxRequestBodySize: BODY_LIMIT_BYTES });

  const mcp = requireMcpAuth(
    signIn as never,
    async (request, claims) => {
      const assistant = typeof claims.sub === 'string' && typeof claims.azp === 'string' ? await liveAssistant(db, claims.sub, claims.azp) : undefined;
      if (!assistant) return connectAgain(config);
      const scopes = typeof claims.scope === 'string' ? claims.scope.split(' ') : [];
      return server.fetch(request, { authInfo: { token: '', clientId: claims.azp as string, scopes, extra: { assistant } satisfies { assistant: LiveAssistant } } });
    },
    { resource: config.mcpUrl, requiredScopes: ['drafts'] },
  );
  const mcpRoutes = toNodeHandler(async (request: Request) => {
    // The address the token and the description name, whatever host the call reached the API on.
    return mcp(new Request(config.mcpUrl, { method: request.method, headers: request.headers, body: request.body, duplex: 'half' } as RequestInit));
  });

  return {
    handle(request, response, next) {
      const path = request.path;
      const read = request.method === 'GET' || request.method === 'HEAD';
      const answer = (handler: (req: HttpRequest, res: HttpResponse) => Promise<void>) => {
        Promise.resolve()
          .then(() => handler(request, response))
          .catch(() => {
            if (!response.headersSent) response.status(503).json({ message: 'Builtiz could not answer right now, so nothing was changed. Try again in 1 minute.' });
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
  const challenge = `Bearer error="invalid_token", error_description="This AI assistant is not connected to Builtiz", resource_metadata="${resourceMetadataUrl(config)}"`;
  return new Response(JSON.stringify(rpcError(CONNECT_AGAIN)), { status: 401, headers: { 'content-type': 'application/json', 'www-authenticate': challenge } });
}
