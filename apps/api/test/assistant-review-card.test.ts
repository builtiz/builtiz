import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import { DRAFT_REVIEW_RESOURCE_URI, registerDraftReviewCard } from '../src/assistant-review-card.js';

const endpoint = 'https://app.builtiz.test/mcp';
const server = createMcpHandler(() => {
  const mcp = new McpServer({ name: 'Builtiz', version: '1.0.0' });
  registerDraftReviewCard(mcp, 'https://app.builtiz.test');
  return mcp;
}, { legacy: 'stateless' });

async function call(method: string, params: Record<string, unknown>) {
  const answer = await server.fetch(new Request(endpoint, {
    method: 'POST',
    headers: {
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      'mcp-protocol-version': '2025-11-25',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  }));
  expect(answer.status).toBe(200);
  const body = await answer.text();
  const data = body.startsWith('{') ? body : body.split('\n').find(line => line.startsWith('data: '))?.slice(6);
  expect(data).toBeTruthy();
  return JSON.parse(data ?? '');
}

describe('draft review card resource', () => {
  it('advertises the resource and serves static HTML without a sign-in or network permission', async () => {
    const initialized = await call('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'Test', version: '1.0.0' },
    });
    expect(initialized.result.capabilities).toMatchObject({ resources: {}, extensions: { 'io.modelcontextprotocol/ui': {} } });

    const listed = await call('resources/list', {});
    expect(listed.result.resources).toEqual([
      expect.objectContaining({ uri: DRAFT_REVIEW_RESOURCE_URI, mimeType: 'text/html;profile=mcp-app' }),
    ]);

    const resource = await call('resources/read', { uri: DRAFT_REVIEW_RESOURCE_URI });
    expect(resource.result.contents).toEqual([{
      uri: DRAFT_REVIEW_RESOURCE_URI,
      mimeType: 'text/html;profile=mcp-app',
      text: expect.stringContaining('<!doctype html>'),
      _meta: { ui: { prefersBorder: false } },
    }]);
    expect(resource.result.contents[0].text).not.toContain('tools/call');
  });
});
