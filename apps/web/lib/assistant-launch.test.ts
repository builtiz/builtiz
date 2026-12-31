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

  it('builds a data-only VS Code install prompt, withheld until the provider walk passes', () => {
    const result = setupAction(guide('vs-code').setupLink, endpoint)!;
    expect(result.href).toMatch(/^vscode:mcp\/install\?/);
    expect(JSON.parse(decodeURIComponent(result.href.split('?')[1]!))).toEqual({ name: 'builtiz', type: 'http', url: endpoint });
    expect(pickerChoices(new Date('2026-12-31')).some(row => row.id === 'vs-code')).toBe(false);
  });
});

it('formats remote-only settings without embedded access details', () => {
  const [common, http] = remoteSettings(endpoint);
  expect(JSON.parse(common!.text)).toEqual({ mcpServers: { builtiz: { url: endpoint } } });
  expect(JSON.parse(http!.text)).toEqual({ servers: { builtiz: { type: 'http', url: endpoint } } });
  for (const bad of [endpoint + '?x=1', endpoint + '#x', 'https://user@host.test/mcp', '']) expect(remoteSettings(bad)).toEqual([]);
});
