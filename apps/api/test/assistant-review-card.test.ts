import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import { DRAFT_REVIEW_RESOURCE_URI, draftReviewParts, registerDraftReviewCard } from '../src/assistant-review-card.js';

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
      _meta: {
        ui: {
          prefersBorder: false,
          csp: { connectDomains: [], resourceDomains: [] },
        },
        'openai/widgetDomain': 'https://app.builtiz.test',
      },
    }]);
    const metadata = resource.result.contents[0]._meta;
    // ChatGPT reads its compatibility alias. Claude and other MCP Apps hosts
    // see no host-specific standard domain and choose their own sandbox origin.
    expect(metadata['openai/widgetDomain']).toBe('https://app.builtiz.test');
    expect(metadata.ui).not.toHaveProperty('domain');
    expect(resource.result.contents[0].text).not.toContain('tools/call');
    expect(resource.result.contents[0].text).toContain('Audience · ');
  });
});

it('prepares display segments only for versions whose network reads the marks', () => {
  const words = '🌿 **Bold *and italic*** then <b>plain</b>';
  const formatted = [
    { text: '🌿 ', bold: false, italic: false },
    { text: 'Bold ', bold: true, italic: false },
    { text: 'and italic', bold: true, italic: true },
    { text: ' then <b>plain</b>', bold: false, italic: false },
  ];
  expect(draftReviewParts('telegram', words, true)).toEqual(formatted);
  expect(draftReviewParts('telegram', words, false)).toBeUndefined();
  expect(draftReviewParts('discord', words, false)).toEqual(formatted);
  expect(draftReviewParts('bluesky', words, true)).toBeUndefined();
  expect(draftReviewParts('discord', 'Escaped \\*star', true)).toEqual([
    { text: 'Escaped *star', bold: false, italic: false },
  ]);
});
