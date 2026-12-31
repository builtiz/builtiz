import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AssistantLaunch } from '../components/assistant-launch';
import { remoteSettings, setupAction } from './assistant-step';
import { ASSISTANTS, pickerChoices } from './site-assistants';

const endpoint = 'https://app.builtiz.com/mcp';
const guide = (id: string) => ASSISTANTS.find(one => one.id === id)!;

describe('assistant setup handoff', () => {
  it.each(['claude', 'claude-code'])('opens a prefilled review in %s without providing credentials', (id) => {
    const result = setupAction(guide(id).setupLink, endpoint)!;
    const link = new URL(result.href);
    expect(link.origin + link.pathname).toBe('https://claude.ai/customize/connectors');
    expect(Object.fromEntries(link.searchParams)).toEqual({
      modal: 'add-custom-connector', connectorName: 'Builtiz', connectorUrl: endpoint,
    });
    expect(result.prefilled).toBe(true);
    expect(renderToStaticMarkup(createElement(AssistantLaunch, { provider: guide(id), address: endpoint })).includes('/mcp for Builtiz')).toBe(id === 'claude-code');
  });

  it('never forwards private, invalid or decorated addresses to a provider', () => {
    for (const address of ['https://private.test/mcp', endpoint + '?query=hidden', endpoint + '#note', 'http://localhost:5000/mcp']) {
      for (const { setupLink } of ASSISTANTS) {
        if (setupLink) expect(setupAction(setupLink, address)).toEqual({ href: setupLink.href, label: setupLink.label, prefilled: false, copy: false });
      }
    }
    for (const bad of ['', 'file:///mcp', 'https://user@site.test/mcp']) expect(setupAction(guide('claude').setupLink, bad)).toBeNull();
  });

  it('offers copy and open only on ChatGPT and keeps a native link before hydration', () => {
    const provider = guide('chatgpt');
    expect(setupAction(provider.setupLink, endpoint)).toMatchObject({ copy: true, href: 'https://chatgpt.com/plugins' });
    const html = renderToStaticMarkup(createElement(AssistantLaunch, { provider, address: endpoint }));
    expect(html).toContain('Open ChatGPT Plugins');
    expect(html).not.toContain('Copy address and open');
    expect(setupAction(guide('codex').setupLink, endpoint)).toBeNull();
  });

  it('uses the documented Cursor protocol for the Grok Build install review', () => {
    const result = setupAction(guide('grok-build').setupLink, endpoint)!;
    const parsed = new URL(result.href);
    expect(parsed.protocol).toBe('cursor:');
    expect(parsed.hostname + parsed.pathname).toBe('anysphere.cursor-deeplink/mcp/install');
    expect(parsed.searchParams.get('name')).toBe('builtiz');
    expect(JSON.parse(atob(parsed.searchParams.get('config')!))).toEqual({ url: endpoint });
    expect(result.prefilled).toBe(true);
    expect(result.copy).toBe(false);
  });

  it('builds a data-only VS Code install prompt, withheld until the provider walk passes', () => {
    const result = setupAction(guide('vs-code').setupLink, endpoint)!;
    expect(result.href).toMatch(/^vscode:mcp\/install\?/);
    expect(JSON.parse(decodeURIComponent(result.href.split('?')[1]!))).toEqual({ name: 'builtiz', type: 'http', url: endpoint });
    expect(pickerChoices(new Date('2026-12-31')).some(row => row.id === 'vs-code')).toBe(false);
  });
});

it('formats remote-only settings without embedded access details', () => {
  const formats = remoteSettings(endpoint);
  const [common, http] = formats;
  expect(new Set(formats.map(format => format.key)).size).toBe(6);
  expect(Object.fromEntries(formats.slice(2).map(({ key, text }) => [key, JSON.parse(text)]))).toEqual({
    context_servers: { context_servers: { builtiz: { url: endpoint } } },
    'mcpServers (httpUrl)': { mcpServers: { builtiz: { httpUrl: endpoint } } },
    mcp: { mcp: { builtiz: { type: 'remote', url: endpoint } } },
    'mcp.servers': { mcp: { servers: { builtiz: { type: 'remote', url: endpoint } } } },
  });
  expect(JSON.parse(common!.text)).toEqual({ mcpServers: { builtiz: { url: endpoint } } });
  expect(JSON.parse(http!.text)).toEqual({ servers: { builtiz: { type: 'http', url: endpoint } } });
  for (const bad of [endpoint + '?x=1', endpoint + '#x', 'https://user@host.test/mcp', '']) expect(remoteSettings(bad)).toEqual([]);
});
