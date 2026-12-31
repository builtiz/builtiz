import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { AssistantTasks } from '@/components/site/assistant-tasks';
import { assistantSample, generalSample } from './site-assistant-stories';
import { preferred } from './site-story-drafts';

it.each([
  ['chatgpt', /Oak Park/],
  ['claude', /aloud/],
  ['claude-code', /offline|without a signal/i],
  ['codex', /receipt/i],
  ['grok', /poetry|poem/i],
  ['grok-build', /search|find/i],
  ['opencode', /backup|dry run|copied/i],
  ['perplexity', /read|book/i],
  ['zed', /labels/i],
  ['vs-code', /CSV/i],
  ['gemini', /pottery/i],
  ['antigravity', /garden|bed/i],
  ['mistral-vibe', /repair cafe/i],
  ['notion', /reflections/i],
  ['figma', /museum map/i],
  ['replit', /low stock/i],
  ['qwen-code', /time zone/i],
  ['kimi-code', /Unicode/i],
] as const)('matches the %s brief to every network example', (id, topic) => {
  const sample = assistantSample(id)!;
  expect(sample.description.length).toBeLessThan(90);
  expect(sample.idea).toMatch(topic);
  const versions = preferred.map(network => sample.drafts[network]);
  expect(new Set(versions).size).toBe(preferred.length);
  for (const version of versions) {
    expect(version).toMatch(topic);
    expect(version.length).toBeLessThan(280);
  }
});

it('leaves the general example available for unnamed or unknown guides', () => {
  expect(assistantSample()).toBeUndefined();
  expect(assistantSample('other')).toBeUndefined();
  expect(generalSample.drafts.linkedin).toContain('dark mode');
});

it('keeps reusable prompts reachable and distinguishes a lookup from a posting request', () => {
  const html = renderToStaticMarkup(createElement(AssistantTasks));
  for (const id of ['weekly', 'reuse', 'group', 'times', 'delivery']) {
    expect(html.split('id="' + id + '"')).toHaveLength(2);
  }
  expect(html).toContain('saved description if available and a link to review it in Builtiz');
  expect(html).toContain('Don’t schedule anything.');
  expect(html).toContain('submission ID');
  expect(html).toContain('Don’t retry or post again.');
});
