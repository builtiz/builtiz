import { describe, expect, it } from 'vitest';
import { assistantOrder, matchesAssistant } from './assistant-search';
import { matchesNetwork, menuChoices } from './guide-discovery';
import type { FooterLink } from './site-map';

const item = (id: string): FooterLink => ({ href: '/assistants/' + id, label: id, mark: { assistant: id } });
const links = [...Array.from({ length: 48 }, (_, i) => item('client-' + i)), item('chatgpt'), item('qwen-code')];

describe('large navigation directories', () => {
  it('includes every eligible guide before typing, without moving the source list', () => {
    const choices = menuChoices(links, '');
    expect(choices).toHaveLength(50);
    expect(new Set(choices)).toEqual(new Set(links));
    expect(choices[0]).toEqual(item('chatgpt'));
    expect(choices.at(-1)).toEqual(item('qwen-code'));
    expect(links[0]?.label).toBe('client-0');
    expect(assistantOrder([{ id: 'zed' }, { id: 'gemini' }, { id: 'chatgpt' }]).map(one => one.id))
      .toEqual(['chatgpt', 'gemini', 'zed']);
  });
  it('matches former names without surfacing hidden clients', () => {
    expect(menuChoices(links, '千问')).toEqual([item('qwen-code')]);
    expect(menuChoices(links, 'Le Chat')).toEqual([]);
    expect(menuChoices([item('mistral-vibe')], 'Le Chat')).toEqual([item('mistral-vibe')]);
    const gemini = { ...item('gemini'), label: 'Gemini' };
    expect(menuChoices(links, 'Google Gemini')).toEqual([]);
    expect(menuChoices([...links, gemini], 'Google Gemini')).toEqual([gemini]);
    expect(matchesAssistant({id: 'antigravity', name: 'Google Antigravity'}, 'Gemini')).toBe(false);
    expect(matchesAssistant({id: 'grok-build', name: 'Grok Build'}, 'CURSOR')).toBe(true);
    expect(matchesNetwork('X', 'Twitter')).toBe(true);
    expect(matchesNetwork('Bluesky', 'bLue sky')).toBe(true);
    expect(matchesNetwork('Discord', 'Twitter')).toBe(false);
  });
});
