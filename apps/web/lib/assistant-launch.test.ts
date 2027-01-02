import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AssistantLaunch, copySetupFeedback } from '../components/assistant-launch';
import { remoteSettings, setupAction, stepWith } from './assistant-step';
import { ASSISTANTS, pickerChoices } from './site-assistants';

const endpoint = 'https://app.builtiz.com/mcp';
const guide = (id: string) => ASSISTANTS.find(one => one.id === id)!;

describe('assistant setup handoff', () => {
  it.each(['claude', 'claude-code'])('opens a prefilled review in %s without providing credentials', (id) => {
    const result = setupAction(guide(id), endpoint)!;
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
      for (const provider of ASSISTANTS) {
        const { setupLink } = provider;
        if (setupLink) expect(setupAction(provider, address)).toEqual({ href: setupLink.href, label: setupLink.label, prefilled: false, copy: false });
      }
    }
    for (const bad of ['', 'file:///mcp', 'https://user@site.test/mcp']) expect(setupAction(guide('claude'), bad)).toBeNull();
  });

  it.each([
    ['chatgpt', 'ChatGPT', 'https://chatgpt.com/plugins', 'Open ChatGPT Plugins', endpoint, 'the custom MCP server field in ChatGPT'],
    ['gemini', 'Gemini', 'https://gemini.google.com/apps', 'Open Gemini', endpoint, 'a custom app in Gemini'],
    ['mistral-vibe', 'Mistral Vibe', 'https://chat.mistral.ai/connections', 'Open Mistral Vibe', endpoint + '?auth=required', 'the Server field in Mistral Vibe'],
  ])('copies the guide address and opens %s only on the canonical hosted endpoint', (id, name, href, label, expected, target) => {
    const provider = pickerChoices(new Date('2027-01-02')).find(choice => choice.id === id)!;
    const action = setupAction(provider, endpoint);
    expect(action).toEqual({
      href, label: `Copy address and open ${name}`, copy: true, prefilled: false,
      copyText: expected,
    });
    expect(action?.copyText).toBe(stepWith(provider.step, endpoint).copy);
    expect(new URL(href).search).toBe('');
    expect(copySetupFeedback(provider, true)).toContain(target);
    expect(copySetupFeedback(provider, false)).toContain(`paste it into ${name}.`);
    const html = renderToStaticMarkup(createElement(AssistantLaunch, { provider, address: endpoint }));
    expect(html).toContain(`href="${href}"`);
    expect(html).toContain(label);
    expect(html).toContain('target="_blank"');
    expect(html).not.toContain('Copy address and open');
    expect(html).not.toContain(endpoint);
    const selfHosted = 'https://private.test/mcp';
    expect(setupAction(provider, selfHosted)).toEqual({ href, label, copy: false, prefilled: false });
    const privateHtml = renderToStaticMarkup(createElement(AssistantLaunch, { provider, address: selfHosted }));
    expect(privateHtml).toContain(label);
    expect(privateHtml).not.toContain(selfHosted);
    expect(privateHtml).not.toContain('Copy address and open');
  });

  it('keeps the CLI guide without an external provider link', () => {
    expect(setupAction(guide('codex'), endpoint)).toBeNull();
  });

  it('uses the documented Cursor protocol for the Grok Build install review', () => {
    const result = setupAction(guide('grok-build'), endpoint)!;
    const parsed = new URL(result.href);
    expect(parsed.protocol).toBe('cursor:');
    expect(parsed.hostname + parsed.pathname).toBe('anysphere.cursor-deeplink/mcp/install');
    expect(parsed.searchParams.get('name')).toBe('builtiz');
    expect(JSON.parse(atob(parsed.searchParams.get('config')!))).toEqual({ url: endpoint });
    expect(result.prefilled).toBe(true);
    expect(result.copy).toBe(false);
  });

  it('builds a data-only VS Code install prompt, withheld until the provider walk passes', () => {
    const result = setupAction(guide('vs-code'), endpoint)!;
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
