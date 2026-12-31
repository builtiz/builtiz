import { describe, expect, it } from 'vitest';
import { assistantOrder, matchesAssistant } from './assistant-search';
import { featuredAssistants, matchesNetwork, menuChoices } from './guide-discovery';
import type { FooterLink } from './site-map';

const item = (id: string): FooterLink => ({ href: '/assistants/' + id, label: id, mark: { assistant: id } });
const links = [...Array.from({ length: 48 }, (_, i) => item('client-' + i)), item('chatgpt'), item('qwen-code')];

describe('large navigation directories', () => {
  it('keeps quick links bounded, prioritizes chat and preserves the active guide', () => {
    expect(menuChoices(links, '/site/assistants/client-47', '', 4).map(link => link.label))
      .toEqual(['chatgpt', 'client-0', 'client-1', 'client-47']);
    expect(assistantOrder([{ id: 'zed' }, { id: 'gemini' }, { id: 'chatgpt' }]).map(one => one.id))
      .toEqual(['chatgpt', 'gemini', 'zed']);
    expect(links[0]?.label).toBe('client-0');
    expect(menuChoices(links, '/', '', 6)).toHaveLength(6);
    expect(featuredAssistants(links.map(link => ({ id: link.label })), 4)).toHaveLength(4);
  });
  it('searches beyond the shortcuts, including former names, without surfacing hidden clients', () => {
    expect(menuChoices(links, '/', '千问', 4)).toEqual([item('qwen-code')]);
    expect(menuChoices(links, '/', 'Le Chat', 4)).toEqual([]);
    expect(menuChoices([item('mistral-vibe')], '/', 'Le Chat', 4)).toEqual([item('mistral-vibe')]);
    expect(matchesAssistant({id: 'antigravity', name: 'Google Antigravity'}, 'Gemini')).toBe(false);
    expect(matchesAssistant({id: 'grok-build', name: 'Grok Build'}, 'CURSOR')).toBe(true);
    expect(matchesNetwork('X', 'Twitter')).toBe(true);
    expect(matchesNetwork('Bluesky', 'bLue sky')).toBe(true);
    expect(matchesNetwork('Discord', 'Twitter')).toBe(false);
  });
});
