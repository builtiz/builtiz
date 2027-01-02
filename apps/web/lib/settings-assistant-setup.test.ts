import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ConnectLine } from '../components/settings-assistants';
import { MCP_ALLOW, MCP_CHECK, MCP_REQUIREMENTS, MCP_REDISCOVER, MCP_RESULT, MCP_SAVED_ACCESS } from './assistant-step';
import { X_ASSISTANT_ACCESS } from './assistant-account-access';
import { pickerChoices } from './site-assistants';
import { renderedText } from './rendered-text.test-helper';

describe('assistant setup in Settings', () => {
  it('shows the same general setup and read-only check without any current named guides', () => {
    const choices = pickerChoices(new Date('2027-06-01T12:00:00Z'));
    expect(choices).toEqual([]);
    const html = renderToStaticMarkup(createElement(ConnectLine, { first: true, choices }));
    const words = renderedText(html);
    expect(words).toContain('Connect an AI assistant');
    expect(words).toContain(MCP_REQUIREMENTS);
    expect(words).toContain('Add Builtiz to your assistant using this address.');
    expect(words).toContain('Compatibility may vary.');
    expect(words).toContain(MCP_ALLOW);
    expect(words).toContain('New connections start with Drafts only.');
    expect(words).toContain(MCP_CHECK);
    expect(words).toContain(MCP_RESULT);
    expect(words).toContain(MCP_SAVED_ACCESS);
    expect(words).toContain(MCP_REDISCOVER);
    expect(html).not.toContain("<details");
    expect(html).not.toContain('<select');
  });

  it('explains X review once before the account check when an X account is available', () => {
    const render = (showXReview: boolean) => renderedText(renderToStaticMarkup(
      createElement(ConnectLine, { first: true, choices: [], showXReview }),
    ));
    expect(render(false)).not.toContain(X_ASSISTANT_ACCESS);
    const words = render(true);
    expect(words.split(X_ASSISTANT_ACCESS)).toHaveLength(2);
    expect(words.indexOf(X_ASSISTANT_ACCESS)).toBeGreaterThan(words.indexOf(MCP_ALLOW));
    expect(words.indexOf(X_ASSISTANT_ACCESS)).toBeLessThan(words.indexOf(MCP_CHECK));
  });

  it('offers connected accounts optional setup for another assistant in a closed disclosure', () => {
    const choices = pickerChoices(new Date('2026-12-13T12:00:00Z'));
    const html = renderToStaticMarkup(createElement(ConnectLine, { first: false, choices }));
    const words = renderedText(html);
    expect(words).toContain('Connect another AI assistant');
    expect(html).toContain('<details');
    expect(html).not.toMatch(/<details[^>]*\sopen(?:=|\s|>)/);
    expect(html).toMatch(/<summary[^>]*>Connect another AI assistant/);
    expect(html).toContain('role="group"');
    expect(words).toContain('Which assistant do you use?');
    expect(words).toContain('Another assistant');
    expect(html).not.toContain('<select');
    expect(html).not.toContain('type="search"');
    const buttons = html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
    for (const choice of choices) {
      const button = buttons.find(item => renderedText(item) === choice.name);
      expect(button, choice.id).toMatch(/<(svg|img) [^>]*aria-hidden="true"/);
    }
    expect(buttons.find(item => renderedText(item) === 'Another assistant')).toContain('lucide-messages-square');
    expect(words).not.toContain(MCP_CHECK);
    expect(html).not.toContain('Grok Bot');
  });

  it.each([9, 50])('keeps all %i assistant choices searchable with a separate general setup option', (count) => {
    const choices = Array.from({ length: count }, (_, index) => ({
      id: `client-${index + 1}`,
      name: `Assistant ${index + 1}`,
      step: { words: 'Add the address in the client.', copy: null },
      more: [],
    }));
    const html = renderToStaticMarkup(createElement(ConnectLine, { first: true, choices }));
    const words = renderedText(html);
    expect(html).toContain('type="search"');
    expect(html).toContain('aria-label="Search assistants"');
    expect(html).toContain('max-h-64');
    expect(html).toContain('overflow-y-auto');
    expect(html).toContain('role="status"');
    expect(words).toContain(`${count} assistants`);
    const buttons = html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
    expect(buttons.map(renderedText)).toEqual([...choices.map((choice) => choice.name), 'Another assistant']);
    const scrollRegion = html.match(/<div[^>]*overflow-y-auto[^>]*>[\s\S]*?<\/div>/)?.[0];
    expect(scrollRegion).toContain(choices[count - 1]!.name);
    expect(scrollRegion).not.toContain('Another assistant');
    expect(words).not.toContain(MCP_CHECK);
  });
});
