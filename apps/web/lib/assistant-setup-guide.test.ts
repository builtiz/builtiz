import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Setup } from '../app/(site)/site/assistants/setup';
import { StoryQuestions } from '../app/(site)/site/assistants/story-questions';
import { MCP_REDISCOVER, MCP_SAVED_ACCESS } from './assistant-step';
import { renderedText } from './rendered-text.test-helper';
import { ASSISTANTS } from './site-assistants';

const address = 'https://app.builtiz.test/mcp';

describe('shared assistant setup and recovery', () => {
  for (const id of ['chatgpt', 'claude', 'claude-code', 'codex']) {
    it(`uses the setup record for ${id} and distinguishes posting from saved access`, () => {
      const assistant = ASSISTANTS.find((one) => one.id === id)!;
      const html = renderToStaticMarkup(createElement(Setup, { assistant, address }));
      const words = renderedText(html);
      if (assistant.setupLink) {
        expect(html).toContain(`href="${assistant.setupLink.href}"`);
        expect(words).toContain(assistant.setupLink.label);
      }
      expect(html).toContain(`href="${assistant.source.url}"`);
      expect(words).toContain('can’t schedule or post.');
      expect(words).toContain('schedule, post and unschedule only on the accounts you select');
      expect(words).toContain(MCP_SAVED_ACCESS);
    });

    it(`offers fresh-session recovery and a separate saved-access action for ${id}`, () => {
      const assistant = ASSISTANTS.find((one) => one.id === id)!;
      const html = renderToStaticMarkup(createElement(StoryQuestions, { assistant, address, app: 'https://app.builtiz.test' }));
      const words = renderedText(html);
      expect(words).toContain(MCP_REDISCOVER);
      expect(words).not.toMatch(/if you change permissions, sign in|or permissions changed, run/i);
      expect(words).toContain(MCP_SAVED_ACCESS);
      expect(words).toContain('can’t confirm your answer in chat.');
      expect(html).toContain('href="https://app.builtiz.test/settings#ai-assistants"');
      if (id === 'claude-code') expect(words).toContain('Use /mcp in Claude Code to check the connection.');
    });
  }

  it('keeps the same guidance for a generic client without a named provider link', () => {
    const html = renderToStaticMarkup(createElement(Setup, { address }));
    const words = renderedText(html);
    expect(words).toContain(address);
    expect(words).toContain(MCP_SAVED_ACCESS);
    expect(html).not.toContain('https://chatgpt.com/plugins');
    expect(html).not.toContain('https://claude.ai/customize/connectors');
    const help = renderToStaticMarkup(createElement(StoryQuestions, { address }));
    expect(renderedText(help)).toContain(MCP_REDISCOVER);
    expect(renderedText(help)).toContain(MCP_SAVED_ACCESS);
  });
});
