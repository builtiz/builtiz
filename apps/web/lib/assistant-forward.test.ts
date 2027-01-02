import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it } from 'vitest';
import { maxDuration } from '../app/api/[[...path]]/route';
import { forwardAssistantCall, READ_NOT_ANSWERED, TOOL_NOT_ANSWERED, unansweredToolCall } from './assistant-forward';
import { SIGN_IN_WAIT_MS } from './proxy-rules';

/**
 * What an assistant is told when the API does not give a usable answer to a call on `/mcp`: too slow, not reachable,
 * or an answer this app cannot read (a host's own error page during a deploy). A real HTTP server stands in for the API.
 */

const envelope = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };
const toolCall = (id: number | string = 1, name = 'post_now', meta: object | null = envelope) =>
  JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: { draftId: 'd', revision: 1 }, ...(meta ? { _meta: meta } : {}) } });
const initialize = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } });

function mcpRequest(body: string, version = '2026-07-28'): NextRequest {
  return new NextRequest('https://app.builtiz.test/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': version },
    body,
  });
}

let api: Server | undefined;
/** Starts a stand-in API that answers every request with `handler`, and points the forwarder at it. */
async function standIn(handler: Parameters<typeof createServer>[1]): Promise<void> {
  api = createServer(handler);
  await new Promise<void>((resolve) => api!.listen(0, '127.0.0.1', resolve));
  process.env.API_URL = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
}
afterEach(async () => {
  api?.closeAllConnections();
  await new Promise((resolve) => (api ? api.close(resolve) : resolve(undefined)));
  api = undefined;
  delete process.env.API_URL;
});

async function toolText(response: Response | null) {
  expect(response?.status).toBe(200);
  return (await response!.json()) as { id: unknown; result: { resultType?: string; isError: boolean; content: Array<{ text: string }> } };
}

describe('a tool call Builtiz did not answer', () => {
  it('is told in words that it may have worked, as a tool answer, when Builtiz is too slow', async () => {
    await standIn(() => undefined);
    const answer = await toolText(await forwardAssistantCall(mcpRequest(toolCall(9)), { timeoutMs: 200 }));
    expect(answer).toMatchObject({ id: 9, result: { resultType: 'complete', isError: true, content: [{ text: TOOL_NOT_ANSWERED }] } });
  });

  it('is told the same when Builtiz cannot be reached, or answers with a page this app cannot read', async () => {
    await standIn((_request, response) => {
      response.writeHead(502, { 'content-type': 'text/html' }).end('<h1>Bad gateway</h1>');
    });
    expect((await toolText(await forwardAssistantCall(mcpRequest(toolCall())))).result.content[0]!.text).toBe(TOOL_NOT_ANSWERED);
    const closedPort = process.env.API_URL!;
    api!.closeAllConnections();
    await new Promise((resolve) => api!.close(resolve));
    api = undefined;
    process.env.API_URL = closedPort;
    expect((await toolText(await forwardAssistantCall(mcpRequest(toolCall())))).result.content[0]!.text).toBe(TOOL_NOT_ANSWERED);
  });

  it('keeps an HTTP error for anything but one tool call, and says which: too slow or not reached', async () => {
    await standIn(() => undefined);
    const late = await forwardAssistantCall(mcpRequest(initialize), { timeoutMs: 200 });
    expect(late?.status).toBe(502);
    expect(await late!.json()).toEqual({ message: 'Builtiz did not answer in time. Try again in 1 minute.' });
    const port = process.env.API_URL!;
    api!.closeAllConnections();
    await new Promise((resolve) => api!.close(resolve));
    api = undefined;
    process.env.API_URL = port;
    const gone = await forwardAssistantCall(mcpRequest(initialize));
    expect(await gone!.json()).toEqual({ message: 'Builtiz is not answering right now. Try again in 1 minute.' });
  });

  it('passes on an answer Builtiz did give, unchanged', async () => {
    await standIn((_request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { resultType: 'complete', content: [{ type: 'text', text: 'Saved the draft.' }] } }));
    });
    const answer = await toolText(await forwardAssistantCall(mcpRequest(toolCall())));
    expect(answer.result.content[0]!.text).toBe('Saved the draft.');
  });
});

describe('a refusal Builtiz answered in words', () => {
  it('is passed on as it came, status, words and wait, never turned into "may or may not have worked" (security review, 9 Dec)', async () => {
    const refusal = JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: "Builtiz couldn't finish connecting this AI assistant. Nothing was changed. Try again in 1 minute." }, id: null });
    await standIn((_request, response) => {
      response.writeHead(503, { 'content-type': 'application/json', 'retry-after': '60' }).end(refusal);
    });
    const answer = await forwardAssistantCall(mcpRequest(initialize));
    expect(answer?.status).toBe(503);
    expect(answer?.headers.get('retry-after')).toBe('60');
    expect(await answer!.text()).toBe(refusal);
  });
});

describe('an assistant that needs to sign in before discovering tools', () => {
  it('forwards the explicit option and the OAuth challenge, then passes on the assistant’s token without browser cookies', async () => {
    const challenge = 'Bearer resource_metadata="https://app.builtiz.test/.well-known/oauth-protected-resource/mcp", scope="drafts posts"';
    const refusal = { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Sign in to Builtiz.' } };
    const success = { jsonrpc: '2.0', id: 1, result: {} };
    const requestDetails: Array<{ url?: string; authorization?: string; cookie?: string }> = [];
    await standIn((request, response) => {
      requestDetails.push({ url: request.url, authorization: request.headers.authorization, cookie: request.headers.cookie });
      if (request.headers.authorization) {
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(success));
      } else {
        response.writeHead(401, {
          'content-type': 'application/json',
          'www-authenticate': challenge,
          'set-cookie': 'api_session=fixture',
        }).end(JSON.stringify(refusal));
      }
    });

    const signInRequest = (authorization?: string) => new NextRequest('https://app.builtiz.test/mcp?auth=required', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        cookie: 'browser_session=fixture',
        ...(authorization ? { authorization } : {}),
      },
      body: initialize,
    });
    const first = await forwardAssistantCall(signInRequest());
    expect(first?.status).toBe(401);
    expect(first?.headers.get('www-authenticate')).toBe(challenge);
    expect(first?.headers.get('cache-control')).toBe('no-store');
    expect(first?.headers.get('set-cookie')).toBeNull();
    expect(await first!.json()).toEqual(refusal);

    const second = await forwardAssistantCall(signInRequest('Bearer fixture'));
    expect(second?.status).toBe(200);
    expect(await second!.json()).toEqual(success);
    expect(requestDetails).toEqual([
      { url: '/mcp?auth=required', authorization: undefined, cookie: undefined },
      { url: '/mcp?auth=required', authorization: 'Bearer fixture', cookie: undefined },
    ]);
  });

  it('leaves the default MCP address and other assistant addresses free of query parameters', async () => {
    const paths: Array<string | undefined> = [];
    await standIn((request, response) => {
      paths.push(request.url);
      response.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    });

    for (const search of ['', '?other=value', '?auth=optional', '?auth=required&other=value', '?auth=required&auth=required', '?auth=required&auth=optional', '?%61uth=required', '?auth=re%71uired']) {
      const request = new NextRequest(`https://app.builtiz.test/mcp${search}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: initialize,
      });
      expect((await forwardAssistantCall(request))?.status).toBe(200);
      expect(paths.at(-1)).toBe('/mcp');
    }

    const metadata = new NextRequest('https://app.builtiz.test/.well-known/oauth-protected-resource/mcp?auth=required');
    expect((await forwardAssistantCall(metadata))?.status).toBe(200);
    expect(paths.at(-1)).toBe('/.well-known/oauth-protected-resource/mcp');

    const token = new NextRequest('https://app.builtiz.test/api/auth/oauth2/token?auth=required', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=authorization_code&code=c',
    });
    expect((await forwardAssistantCall(token))?.status).toBe(200);
    expect(paths.at(-1)).toBe('/api/auth/oauth2/token');

    const count = paths.length;
    const get = new NextRequest('https://app.builtiz.test/mcp?auth=required');
    expect((await forwardAssistantCall(get))?.status).toBe(405);
    expect(paths).toHaveLength(count);
  });
});

describe("the sign-in's token call", () => {
  it('may run as long as the forwarder waits for it: the host would otherwise cut it first', () => {
    expect(maxDuration * 1000).toBeGreaterThan(SIGN_IN_WAIT_MS);
  });

  it('is passed on to the API with its form, and its answer passed back', async () => {
    let seen = '';
    await standIn((request, response) => {
      request.on('data', (part: Buffer) => (seen += part.toString()));
      request.on('end', () => response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ access_token: 'a', token_type: 'Bearer' })));
    });
    const request = new NextRequest('https://app.builtiz.test/api/auth/oauth2/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=authorization_code&code=c',
    });
    const answer = await forwardAssistantCall(request);
    expect(answer?.status).toBe(200);
    expect(await answer!.json()).toEqual({ access_token: 'a', token_type: 'Bearer' });
    expect(seen).toBe('grant_type=authorization_code&code=c');
  });
});

describe('the words for a tool call with no answer', () => {
  it('say `resultType` only to an assistant on MCP 2026-07-28 or later, named in the header or else in the call', async () => {
    const older = toolCall('a', 'post_now', null);
    expect((await toolText(unansweredToolCall(older, '2026-07-28'))).result).toHaveProperty('resultType', 'complete');
    expect((await toolText(unansweredToolCall(older, '2025-06-18'))).result).not.toHaveProperty('resultType');
    expect((await toolText(unansweredToolCall(older, null))).result).not.toHaveProperty('resultType');
    expect((await toolText(unansweredToolCall(older, 'nonsense'))).result).not.toHaveProperty('resultType');
    // No header: the version in the call's `_meta` counts.
    expect((await toolText(unansweredToolCall(toolCall('a'), null))).result).toHaveProperty('resultType', 'complete');
  });

  it('explains a possible saved count snapshot without suggesting a post was edited', async () => {
    const reply = await toolText(unansweredToolCall(toolCall(1, 'get_post_performance'), null));
    expect(reply.result.content[0]!.text).toContain('may have saved a snapshot. The post is unchanged.');
  });

  it('distinguishes reads from unconfirmed draft and publishing changes', async () => {
    expect((await toolText(unansweredToolCall(toolCall(1, 'list_posts'), null))).result.content[0]!.text).toBe(READ_NOT_ANSWERED);
    expect((await toolText(unansweredToolCall(toolCall(1, 'get_draft'), null))).result.content[0]!.text).toBe(READ_NOT_ANSWERED);
    for (const name of ['create_draft', 'update_draft', 'schedule_post', 'post_now', 'unschedule_post', 'a_tool_added_later']) {
      expect((await toolText(unansweredToolCall(toolCall(1, name), null))).result.content[0]!.text).toBe(TOOL_NOT_ANSWERED);
    }
  });

  it('are given only to one tool call with an id', () => {
    expect(unansweredToolCall(initialize, '2026-07-28')).toBeNull();
    expect(unansweredToolCall(`[${toolCall()}]`, '2026-07-28')).toBeNull();
    expect(unansweredToolCall('not json', '2026-07-28')).toBeNull();
    expect(unansweredToolCall(JSON.stringify({ jsonrpc: '2.0', method: 'tools/call', params: {} }), '2026-07-28')).toBeNull();
    expect(unansweredToolCall(undefined, '2026-07-28')).toBeNull();
  });
});
