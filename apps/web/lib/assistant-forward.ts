import { ASSISTANT_TOOLS_THAT_READ, PERFORMANCE_NOT_ANSWERED, mcpVersionOf, speaksModernMcp } from '@builtiz/contracts';
import type { NextRequest } from 'next/server';
import { clientAddress, isAssistantAnswer, notReachedLine, planAssistantCall } from './proxy-rules';

/**
 * Passes an AI assistant's server calls on to the API, as `lib/proxy-rules.ts` `planAssistantCall` says: the MCP
 * server (`/mcp`), the descriptions read before signing in (`/.well-known/…`), and the sign-in's token,
 * registration and hand-back. Server code only; the browser's own calls go through `app/api/[[...path]]/route.ts`.
 */

/**
 * What an assistant is told when a tool call that changes something got no answer it can use: Builtiz was too slow,
 * could not be reached, or gave an answer this app cannot read. The change may have been made before the answer was
 * lost, so the assistant is told to check, never just to try again, which could do it twice. A new draft has no id to
 * look up yet, so the list tools are named.
 */
export const TOOL_NOT_ANSWERED = 'Builtiz did not answer, so this may or may not have worked. Check with list_drafts or list_posts before you try again, or the person can check in Builtiz.';
/** The same for a tool that only reads: nothing can have changed. */
export const READ_NOT_ANSWERED = 'Builtiz did not answer. Nothing was changed. Try again in 1 minute.';
/** The largest body passed on: the API reads no more than this. */
const BODY_MAX_BYTES = 100_000;

function answer(status: number, message: string): Response {
  return Response.json({ message }, { status, headers: { 'cache-control': 'no-store' } });
}

/** Reads a body and stops the moment it passes the limit; the size a caller states is not believed. */
async function readUpTo(stream: ReadableStream<Uint8Array> | null, limit: number): Promise<string | undefined> {
  if (!stream) return '';
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return undefined;
    }
    parts.push(value);
  }
  return Buffer.concat(parts).toString('utf8');
}

/**
 * The answer to one tool call that got no usable answer: a tool answer, which an assistant reads and passes on to the
 * person, where an HTTP error may be shown as a code or not at all. `null` for anything else (another method, a batch,
 * a body that is not JSON-RPC), which keeps its HTTP error. MCP 2026-07-28 refuses an answer without `resultType`.
 */
export function unansweredToolCall(body: string | undefined, protocolVersion: string | null): Response | null {
  if (!body) return null;
  let message: unknown;
  try {
    message = JSON.parse(body);
  } catch {
    return null;
  }
  if (typeof message !== 'object' || message === null || Array.isArray(message)) return null;
  const { method, id, params } = message as { method?: unknown; id?: unknown; params?: { name?: unknown } };
  if (method !== 'tools/call' || (typeof id !== 'string' && typeof id !== 'number')) return null;
  // A name it does not know is taken as a change: telling it to check is never wrong.
  const reads = typeof params?.name === 'string' && ASSISTANT_TOOLS_THAT_READ.includes(params.name);
  const text = params?.name === 'get_post_performance' ? PERFORMANCE_NOT_ANSWERED
    : reads ? READ_NOT_ANSWERED : TOOL_NOT_ANSWERED;
  const result = { ...(speaksModernMcp(mcpVersionOf(protocolVersion, message)) ? { resultType: 'complete' } : {}), content: [{ type: 'text', text }], isError: true };
  return Response.json({ jsonrpc: '2.0', id, result }, { headers: { 'cache-control': 'no-store' } });
}

/** Answers an assistant call, or `null` when the request is not one (the caller then applies the browser's rules). */
export async function forwardAssistantCall(request: NextRequest, { timeoutMs }: { timeoutMs?: number } = {}): Promise<Response | null> {
  const plan = planAssistantCall({ method: request.method, pathname: request.nextUrl.pathname, contentType: request.headers.get('content-type') });
  if (!plan) return null;
  if (plan.kind === 'refuse') return answer(plan.status, plan.message);
  const base = process.env.API_URL ?? (process.env.NODE_ENV === 'development' ? 'http://localhost:3000' : undefined);
  if (!base) return answer(503, 'This copy of Builtiz is not turned on yet. Nothing was changed.');

  const headers = new Headers();
  const secret = process.env.PROXY_SECRET;
  if (secret) headers.set('x-builtiz-proxy-secret', secret);
  for (const name of plan.passOn) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  if (plan.hasBody) headers.set('content-type', request.headers.get('content-type') ?? 'application/json');
  const address = clientAddress(request.headers.get('x-forwarded-for'), Number(process.env.TRUSTED_PROXY_HOPS ?? 0));
  if (address) headers.set('x-builtiz-client-ip', address);

  let body: string | undefined;
  if (plan.hasBody) {
    body = await readUpTo(request.body, BODY_MAX_BYTES);
    if (body === undefined) return answer(413, 'The request is too large, so nothing was changed. Send less than 100 KB.');
  }

  try {
    const url = new URL(plan.path, base);
    // Some assistants only discover OAuth when challenged on their first MCP call.
    // Keep the canonical path and forward only this explicit sign-in option, never arbitrary query parameters.
    const signInQuery = '?auth=required';
    if (plan.path === '/mcp' && request.nextUrl.search === signInQuery) url.search = signInQuery;
    const upstream = await fetch(url, {
      method: request.method,
      headers,
      ...(body !== undefined ? { body } : {}),
      cache: 'no-store',
      redirect: 'manual',
      // A call waits as long as the browser's own calls; only the sign-in's token waits longer (`SIGN_IN_WAIT_MS`).
      signal: AbortSignal.timeout(timeoutMs ?? plan.waitMs),
    });
    const passed = new Headers({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    // The challenge that tells an assistant to sign in, and the MCP server's version.
    for (const name of ['www-authenticate', 'mcp-protocol-version', 'allow', 'retry-after']) {
      const value = upstream.headers.get(name);
      if (value) passed.set(name, value);
    }
    // Descriptions may be read by any site's code: they are public, and the MCP specification expects it.
    if (plan.path.includes('/.well-known/')) passed.set('access-control-allow-origin', '*');
    if (upstream.status === 202 || upstream.status === 204 || request.method === 'HEAD') return new Response(null, { status: upstream.status, headers: passed });
    const type = upstream.headers.get('content-type');
    if (!isAssistantAnswer(type, plan.answers)) {
      return notAnswered(request, body) ?? answer(502, 'Builtiz gave an answer this app cannot read. Try again in 1 minute.');
    }
    passed.set('content-type', type!);
    return new Response(await upstream.text(), { status: upstream.status, headers: passed });
  } catch (error) {
    return notAnswered(request, body) ?? answer(502, notReachedLine(error));
  }
}

/** A tool call to the MCP server that got no usable answer, answered in words; `null` for any other call. */
function notAnswered(request: NextRequest, body: string | undefined): Response | null {
  return request.nextUrl.pathname === '/mcp' ? unansweredToolCall(body, request.headers.get('mcp-protocol-version')) : null;
}

/** The route handler for addresses that hold only assistant calls (`/mcp`, `/.well-known/…`). */
export async function assistantRoute(request: NextRequest): Promise<Response> {
  return (await forwardAssistantCall(request)) ?? answer(404, "Builtiz couldn't find this address, so nothing was changed.");
}
